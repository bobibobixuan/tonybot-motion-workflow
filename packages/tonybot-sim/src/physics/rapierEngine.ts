/**
 * Rapier3D WASM rigid-body engine for Tonybot.
 *
 * Joint choice (verified against @dimforge/rapier3d-compat@0.21.0 typings):
 * MultibodyJoint has NO motor / limit API in this package (see
 * dynamics/multibody_joint.d.ts), so it cannot drive 16 position-controlled
 * revolute axes. We therefore use ImpulseJoint (RevoluteImpulseJoint) with
 * `configureMotorPosition`, `setLimits`, `setMotorMaxForce` and a ForceBased
 * motor model, plus 20 solver iterations and 2 internal PGS iterations.
 */
import RAPIER from '@dimforge/rapier3d-compat';
import {
  DEFAULT_PHYSICS_CONFIG,
  poseToJointAngles,
  STAND_POSE,
  VISUAL_SIGN_BY_JOINT,
} from '../config.ts';
import type {
  BodyTransform,
  HeadHazardLevel,
  HeadHazardTelemetry,
  JointDefinition,
  JointName,
  JointTelemetry,
  PhysicsConfig,
  PhysicsConfigPatch,
  PhysicsTelemetry,
  Pose,
  Quat,
  ServoHoldConfig,
  StabilityReport,
  Vec3,
} from '../types.ts';
import { analyzeStability, type StabilityBodyState } from './stability.ts';
import { detectSelfCollisions } from './selfCollision.ts';

const FIXED_DT = 1 / 240;
const MAX_STEP_SECONDS = 0.1; // guard against tab-switch time jumps
const SOLVER_ITERATIONS = 20;
const INTERNAL_PGS_ITERATIONS = 2;
/** Reflected gearbox/rotor armature inertia (kg*m^2) for LX-824HV metal-gear
 *  servos (~N^2 * J_rotor). Keeps small dual-axis transition bodies numerically
 *  well-conditioned in Rapier's PGS ImpulseJoint solver without distorting mass. */
const SERVO_ARMATURE_INERTIA = 1e-4;
/** LX-824HV rated no-load angular speed (~0.2 s / 60 deg ≈ 5.2 rad/s). */
const LEG_SERVO_SPEED_RAD_S = 5.2;
const ARM_SERVO_SPEED_RAD_S = 7.3;
/**
 * Fragile 2-DOF head/neck crown sensor points in torso-local meters
 * (matching `torso` meshLocalAabbMax y = 0.380 m in data/physics.json).
 */
const HEAD_CROWN_SENSOR_POINTS: readonly Vec3[] = [
  [0, 0.38, 0],
  [-0.036, 0.372, -0.034],
  [0.036, 0.372, -0.034],
  [-0.036, 0.372, 0.034],
  [0.036, 0.372, 0.034],
];
const GROUND_MEMBERSHIP = 0x0001;
const TORSO_MEMBERSHIP  = 0x0002;
const MOUNT_MEMBERSHIP  = 0x0004;
const L_ARM_MEMBERSHIP  = 0x0008;
const R_ARM_MEMBERSHIP  = 0x0010;
const L_LEG_MEMBERSHIP  = 0x0020;
const R_LEG_MEMBERSHIP  = 0x0040;
const GROUND_FILTER = 0xffff;
const collisionGroups = (membership: number, filter: number) => ((membership << 16) | filter) >>> 0;

function bodyCollisionMask(bodyId: string, contactsGround: boolean, enableSelfCollision: boolean): number {
  const groundBit = contactsGround ? GROUND_MEMBERSHIP : 0;
  if (!enableSelfCollision || !contactsGround) {
    return collisionGroups(TORSO_MEMBERSHIP, groundBit);
  }
  // Non-adjacent limb groups physically block each other (hands vs legs, L-arm vs R-arm, L-leg vs R-leg)
  // while parent/child hinge chains remain collision-free.
  if (bodyId === 'l_forearm' || bodyId === 'l_upper_arm') {
    return collisionGroups(L_ARM_MEMBERSHIP, groundBit | R_ARM_MEMBERSHIP | L_LEG_MEMBERSHIP | R_LEG_MEMBERSHIP);
  }
  if (bodyId === 'r_forearm' || bodyId === 'r_upper_arm') {
    return collisionGroups(R_ARM_MEMBERSHIP, groundBit | L_ARM_MEMBERSHIP | L_LEG_MEMBERSHIP | R_LEG_MEMBERSHIP);
  }
  if (bodyId === 'l_thigh' || bodyId === 'l_shin' || bodyId === 'l_foot') {
    return collisionGroups(L_LEG_MEMBERSHIP, groundBit | L_ARM_MEMBERSHIP | R_ARM_MEMBERSHIP | R_LEG_MEMBERSHIP);
  }
  if (bodyId === 'r_thigh' || bodyId === 'r_shin' || bodyId === 'r_foot') {
    return collisionGroups(R_LEG_MEMBERSHIP, groundBit | L_ARM_MEMBERSHIP | R_ARM_MEMBERSHIP | L_LEG_MEMBERSHIP);
  }
  if (bodyId === 'torso') {
    return collisionGroups(TORSO_MEMBERSHIP, groundBit);
  }
  return collisionGroups(MOUNT_MEMBERSHIP, groundBit);
}

const DEFAULT_SERVO_HOLD: ServoHoldConfig = {
  enabled: false,
  targetPitchDeg: 0,
  targetRollDeg: 0,
  targetComZ: -0.011,
  targetComX: 0,
  pitchGain: 0.006,
  comGain: 0.9,
  rollGain: 0,
  comXGain: 0,
  maxCorrectionRad: 0.35,
  maxRollCorrectionRad: 0.35,
  hipShare: 0.4,
};

let rapierInitPromise: Promise<void> | undefined;
function ensureRapier(): Promise<void> {
  rapierInitPromise ??= RAPIER.init();
  return rapierInitPromise;
}

interface BodyRecord {
  def: PhysicsConfig['bodies'][number];
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
}

interface JointRecord {
  def: JointDefinition;
  unit: RAPIER.UnitImpulseJoint;
  targetRad: number;
  appliedTargetRad: number;
  /** Last motor target actually sent, including any servo-hold correction. */
  motorTargetRad: number;
}

interface QuatMath {
  identity(): Quat;
  multiply(a: Quat, b: Quat): Quat;
  conjugate(q: Quat): Quat;
  rotate(q: Quat, v: Vec3): Vec3;
  fromBody(body: RAPIER.RigidBody): Quat;
}

const quat: QuatMath = {
  identity: () => [0, 0, 0, 1],
  multiply(a, b) {
    return [
      a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
      a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
      a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
      a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ];
  },
  conjugate: (q) => [-q[0], -q[1], -q[2], q[3]],
  rotate(q, v) {
    const [x, y, z, w] = q;
    const tx = 2 * (y * v[2] - z * v[1]);
    const ty = 2 * (z * v[0] - x * v[2]);
    const tz = 2 * (x * v[1] - y * v[0]);
    return [
      v[0] + w * tx + (y * tz - z * ty),
      v[1] + w * ty + (z * tx - x * tz),
      v[2] + w * tz + (x * ty - y * tx),
    ];
  },
  fromBody(body) {
    const q = body.rotation();
    return [q.x, q.y, q.z, q.w];
  },
};

const AXIS_VECTOR: Record<'x' | 'y' | 'z', Vec3> = {
  x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1],
};

/** Signed relative rotation of bodyB w.r.t. bodyA around bodyA's local axis. */
function relativeJointAngle(qA: Quat, qB: Quat, axis: Vec3): number {
  // qRel = qA^-1 * qB is a pure rotation about the joint's local axis.
  const qRel = quat.multiply(quat.conjugate(qA), qB);
  const axisComponent = qRel[0] * axis[0] + qRel[1] * axis[1] + qRel[2] * axis[2];
  return 2 * Math.atan2(axisComponent, qRel[3]);
}

function vec3From(value: Vec3): RAPIER.Vector {
  return { x: value[0], y: value[1], z: value[2] };
}

function mergeConfig(config?: Partial<PhysicsConfig>): PhysicsConfig {
  // Never hand out the module-level default: `updateConfig` mutates the
  // instance config in place, and a shared reference would let one engine's
  // hot-tuning silently change every later engine in the process.
  const base = structuredClone(DEFAULT_PHYSICS_CONFIG);
  if (!config) return base;
  return {
    ...base,
    ...config,
    ground: { ...base.ground, ...config.ground },
    fallDetection: { ...base.fallDetection, ...config.fallDetection },
  };
}

export class TonybotPhysicsEngine {
  private config: PhysicsConfig;
  private world!: RAPIER.World;
  private groundCollider!: RAPIER.Collider;
  private readonly records = new Map<string, BodyRecord>();
  private readonly joints: JointRecord[] = [];
  private targetPose: Pose;
  private stiffnessScale = 1;
  private dampingScale = 1;
  private pdOverrides: Partial<Record<JointName, Partial<{ stiffness: number; damping: number; maxForce: number }>>> = {};
  private servoHold: ServoHoldConfig = { ...DEFAULT_SERVO_HOLD };
  private timeSeconds = 0;
  private substeps = 0;
  private fallen = false;
  private lastComVelocity: Vec3 = [0, 0, 0];
  private smoothedComAccel: Vec3 = [0, 0, 0];
  private lastTelemetryTime = 0;
  /** A fallen robot disengages its servo controller and becomes a passive body. */
  private motorsDisabled = false;
  /** Configurable in `fallDetection.cutMotorsOnFall` (default true). */
  private cutMotorsOnFall = true;
  private selfCollisionEnabled = true;
  private telemetry!: PhysicsTelemetry;
  private disposed = false;

  private constructor(config: PhysicsConfig, pose: Pose) {
    this.config = config;
    this.targetPose = pose;
    this.buildWorld();
  }

  static async create(config?: Partial<PhysicsConfig>, pose: Pose = STAND_POSE): Promise<TonybotPhysicsEngine> {
    await ensureRapier();
    return new TonybotPhysicsEngine(mergeConfig(config), pose);
  }

  /** Rebuild all bodies/joints with a clean WASM world. */
  private buildWorld(): void {
    this.records.clear();
    this.joints.length = 0;
    this.timeSeconds = 0;
    this.substeps = 0;
    this.fallen = false;
    this.lastComVelocity = [0, 0, 0];
    this.smoothedComAccel = [0, 0, 0];
    this.lastTelemetryTime = 0;
    this.motorsDisabled = false;
    this.cutMotorsOnFall = this.config.fallDetection.cutMotorsOnFall ?? true;

    this.world = new RAPIER.World(vec3From(this.config.gravity));
    this.world.timestep = FIXED_DT;
    this.world.numSolverIterations = SOLVER_ITERATIONS;
    this.world.numInternalPgsIterations = INTERNAL_PGS_ITERATIONS;

    // Ground: membership 0x0001, filter 0xFFFF.
    const groundBody = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(0, 0, 0),
    );
    this.groundCollider = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(10, 0.05, 10)
        .setTranslation(0, -0.05, 0)
        .setFriction(this.config.ground.friction)
        .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
        .setRestitution(this.config.ground.restitution)
        .setDensity(0)
        .setCollisionGroups(collisionGroups(GROUND_MEMBERSHIP, GROUND_FILTER)),
      groundBody,
    );

    // Robot: membership 0x0002, filter 0x0001 -> never collide with itself.
    // Colliders flagged `contactsGround: false` (the two ankle_carrier
    // transition bodies) use filter 0x0000 so a fall cannot let them disturb
    // the torso/thigh/foot ground contact.
    for (const def of this.config.bodies) {
      const [hx, hy, hz] = def.collider.halfExtents;
      const center = def.collider.center;
      // The real CoM may differ from the visual/collision AABB center.
      const com = def.comOffset ?? center;
      const mass = def.massKg;
      // Box inertia about its own center plus reflected servo armature inertia.
      const inertia: Vec3 = [
        (mass * (hy * hy + hz * hz)) / 3 + SERVO_ARMATURE_INERTIA,
        (mass * (hx * hx + hz * hz)) / 3 + SERVO_ARMATURE_INERTIA,
        (mass * (hx * hx + hy * hy)) / 3 + SERVO_ARMATURE_INERTIA,
      ];
      const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(def.initialPosition[0], def.initialPosition[1], def.initialPosition[2])
        .setAdditionalMassProperties(
          mass,
          vec3From(com),
          vec3From(inertia),
          { x: 0, y: 0, z: 0, w: 1 },
        )
        .setLinearDamping(0.5)
        .setAngularDamping(0.5)
        .setCanSleep(false);
      const body = this.world.createRigidBody(bodyDesc);

      const groups = bodyCollisionMask(def.id, def.collider.contactsGround !== false, this.selfCollisionEnabled);
      const colliderDesc = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
        .setTranslation(center[0], center[1], center[2])
        .setFriction(def.collider.friction)
        .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
        .setRestitution(def.collider.restitution)
        .setDensity(0)
        .setCollisionGroups(groups);
      const collider = this.world.createCollider(colliderDesc, body);
      this.records.set(def.id, { def, body, collider });
    }

    // 16 revolute impulse joints with position motors and mechanical limits.
    for (const def of this.config.joints) {
      const bodyA = this.records.get(def.bodyA);
      const bodyB = this.records.get(def.bodyB);
      if (!bodyA || !bodyB) throw new Error(`Unknown joint bodies: ${def.joint}`);
      const data = RAPIER.JointData.revolute(
        vec3From(def.anchorA),
        vec3From(def.anchorB),
        vec3From(AXIS_VECTOR[def.axis]),
      );
      const joint = this.world.createImpulseJoint(data, bodyA.body, bodyB.body, true);
      const unit = joint as RAPIER.UnitImpulseJoint;
      unit.configureMotorModel(RAPIER.MotorModel.ForceBased);
      unit.setLimits(def.limitsRad[0], def.limitsRad[1]);
      unit.setMotorMaxForce(def.pd.maxForce);
      this.joints.push({ def, unit, targetRad: 0, appliedTargetRad: 0, motorTargetRad: 0 });
    }

    this.setTargetPose(this.targetPose);
    // Bodies always spawn at STAND_POSE (zero joint angles); start ramping from
    // 0 so initializing mid-action does not snap joints instantaneously.
    for (const joint of this.joints) {
      joint.appliedTargetRad = 0;
      joint.motorTargetRad = 0;
    }
    this.refreshTelemetry();
  }

  /** Set the desired pose; motors are driven toward it with rate limiting. */
  setTargetPose(pose: Pose): void {
    this.targetPose = pose;
    const angles = poseToJointAngles(pose);
    for (const record of this.joints) {
      const semantic = angles[record.def.joint];
      record.targetRad = semantic * VISUAL_SIGN_BY_JOINT[record.def.joint];
    }
  }

  /**
   * Closed-loop servo hold. A powered bus servo keeps correcting its angle; a
   * plain position motor only tracks the action target, so a pose that pushes
   * the CoM outside the support polygon topples. Feeding torso pitch and CoM
   * error back into the ankle/hip targets emulates that active hold.
   * Recomputed from telemetry every step (never accumulated) and off by default.
   */
  private servoHoldCorrection(): { pitch: number; roll: number } {
    const hold = this.servoHold;
    if (!hold.enabled || this.motorsDisabled || !this.telemetry) return { pitch: 0, roll: 0 };
    const pitchError = hold.targetPitchDeg - this.telemetry.torsoPitchDeg;
    const comError = hold.targetComZ - this.telemetry.stability.com[2];
    const rollError = hold.targetRollDeg - this.telemetry.torsoRollDeg;
    const comXError = hold.targetComX - this.telemetry.stability.com[0];
    const clamp = (v: number, max: number) => Math.max(-max, Math.min(max, v));
    return {
      pitch: clamp(hold.pitchGain * pitchError + hold.comGain * comError, hold.maxCorrectionRad),
      roll: clamp(hold.rollGain * rollError + hold.comXGain * comXError, hold.maxRollCorrectionRad),
    };
  }

  private applyMotorTargets(dt: number): void {
    if (this.motorsDisabled) return;
    const { pitch, roll } = this.servoHoldCorrection();
    const ankleCorrection = pitch * (1 - this.servoHold.hipShare);
    const hipCorrection = pitch * this.servoHold.hipShare;
    const ankleRollCorrection = -roll * (1 - this.servoHold.hipShare);
    const hipRollCorrection = roll * this.servoHold.hipShare;

    // Synchronized proportional joint-space ramp (matches bus servo
    // SerialServoMove(id, pos, duration) so hip/knee/ankle arrive together
    // instead of desynchronizing during large step transitions).
    let maxTimeNeeded = 0;
    for (const record of this.joints) {
      const jointName = record.def.joint;
      const speedLimit = jointName.includes('shoulder') || jointName.includes('elbow')
        ? ARM_SERVO_SPEED_RAD_S
        : LEG_SERVO_SPEED_RAD_S;
      const timeNeeded = Math.abs(record.targetRad - record.appliedTargetRad) / speedLimit;
      if (timeNeeded > maxTimeNeeded) maxTimeNeeded = timeNeeded;
    }
    const alpha = maxTimeNeeded > dt ? dt / maxTimeNeeded : 1;

    for (const record of this.joints) {
      const jointName = record.def.joint;
      record.appliedTargetRad += (record.targetRad - record.appliedTargetRad) * alpha;

      let motorTarget = record.appliedTargetRad;
      if (this.servoHold.enabled) {
        // r_ankle / l_ankle share one sign; r_hip_pitch / l_hip_pitch another.
        if (jointName === 'r_ankle' || jointName === 'l_ankle') motorTarget += ankleCorrection;
        else if (jointName === 'r_hip_pitch' || jointName === 'l_hip_pitch') motorTarget += hipCorrection;
        else if (jointName === 'r_hip_roll' || jointName === 'l_hip_roll') motorTarget += hipRollCorrection;
        else if (jointName === 'r_ankle_roll' || jointName === 'l_ankle_roll') motorTarget += ankleRollCorrection;
      }

      const override = this.pdOverrides[jointName] ?? {};
      const stiffness = (override.stiffness ?? record.def.pd.stiffness) * this.stiffnessScale;
      const damping = (override.damping ?? record.def.pd.damping) * this.dampingScale;
      const maxForce = override.maxForce ?? record.def.pd.maxForce;
      record.unit.setMotorMaxForce(maxForce);
      record.unit.configureMotorPosition(motorTarget, stiffness, damping);
      record.motorTargetRad = motorTarget;
    }
  }

  /** Advance the world by dtSeconds using fixed 1/240 s substeps. */
  step(dtSeconds: number): PhysicsTelemetry {
    if (this.disposed) throw new Error('TonybotPhysicsEngine has been disposed');
    const dt = Math.max(0, Math.min(MAX_STEP_SECONDS, Number.isFinite(dtSeconds) ? dtSeconds : 0));
    const steps = Math.max(1, Math.ceil(dt / FIXED_DT - 1e-9));
    const subDt = dt > 0 ? dt / steps : FIXED_DT;

    this.world.timestep = subDt;
    for (let i = 0; i < steps; i++) {
      this.applyMotorTargets(subDt);
      this.world.step();
      this.timeSeconds += subDt;
      this.substeps++;
    }
    this.refreshTelemetry();
    return this.telemetry;
  }

  /** Nudge the torso, e.g. to test disturbance rejection and falling. */
  applyTorsoImpulse(impulse: Vec3): void {
    const torso = this.records.get('torso');
    if (!torso) throw new Error('Missing torso body');
    torso.body.applyImpulse(vec3From(impulse), true);
  }

  /** Reset the robot to a clean upright world (velocities and state cleared). */
  reset(pose: Pose = this.targetPose): void {
    if (this.disposed) throw new Error('TonybotPhysicsEngine has been disposed');
    this.targetPose = pose;
    this.world.free();
    this.buildWorld();
  }

  /** Hot-tune gravity, ground friction, PD gains and fall thresholds. */
  updateConfig(patch: PhysicsConfigPatch): void {
    if (this.disposed) throw new Error('TonybotPhysicsEngine has been disposed');
    if (patch.gravity) {
      this.config.gravity = [...patch.gravity];
      this.world.gravity = vec3From(this.config.gravity);
    }
    if (patch.ground?.friction !== undefined) {
      this.config.ground.friction = patch.ground.friction;
      this.groundCollider.setFriction(patch.ground.friction);
      // Keep the foot colliders in sync so a low ground friction really feels
      // like ice; the ground Min combine rule is the primary mechanism.
      for (const footId of ['r_foot', 'l_foot'] as const) {
        this.records.get(footId)?.collider.setFriction(patch.ground.friction);
      }
    }
    if (patch.ground?.restitution !== undefined) {
      this.config.ground.restitution = patch.ground.restitution;
      this.groundCollider.setRestitution(patch.ground.restitution);
    }
    if (patch.fallDetection) {
      this.config.fallDetection = { ...this.config.fallDetection, ...patch.fallDetection };
      this.cutMotorsOnFall = this.config.fallDetection.cutMotorsOnFall ?? true;
      if (this.cutMotorsOnFall && this.fallen && !this.motorsDisabled) {
        this.motorsDisabled = true;
        for (const joint of this.joints) joint.unit.setMotorMaxForce(0);
      } else if (!this.cutMotorsOnFall && this.motorsDisabled) {
        this.motorsDisabled = false;
        // Re-sync ramp origin to actual physical joint angles so re-powering
        // after a fall ramps smoothly instead of exploding.
        for (const record of this.joints) {
          const a = this.records.get(record.def.bodyA);
          const b = this.records.get(record.def.bodyB);
          const currentRad = a && b
            ? relativeJointAngle(quat.fromBody(a.body), quat.fromBody(b.body), AXIS_VECTOR[record.def.axis])
            : record.appliedTargetRad;
          record.appliedTargetRad = currentRad;
          record.motorTargetRad = currentRad;
          const override = this.pdOverrides[record.def.joint] ?? {};
          record.unit.setMotorMaxForce(override.maxForce ?? record.def.pd.maxForce);
        }
      }
    }
    if (patch.substepsPerFrame !== undefined) {
      this.config.substepsPerFrame = patch.substepsPerFrame;
    }
    if (patch.stiffnessScale !== undefined) this.stiffnessScale = patch.stiffnessScale;
    if (patch.dampingScale !== undefined) this.dampingScale = patch.dampingScale;
    if (patch.pd) {
      this.pdOverrides = { ...this.pdOverrides, ...patch.pd };
    }
    if (patch.servoHold) {
      this.servoHold = { ...this.servoHold, ...patch.servoHold };
    }
    if (patch.selfCollision !== undefined && patch.selfCollision !== this.selfCollisionEnabled) {
      this.selfCollisionEnabled = patch.selfCollision;
      for (const rec of this.records.values()) {
        rec.collider.setCollisionGroups(
          bodyCollisionMask(rec.def.id, rec.def.collider.contactsGround !== false, this.selfCollisionEnabled),
        );
      }
    }
  }

  getBodyTransforms(): BodyTransform[] {
    return [...this.records.values()].map(({ def, body }) => {
      const p = body.translation();
      return {
        id: def.id,
        position: [p.x, p.y, p.z],
        quaternion: quat.fromBody(body),
      };
    });
  }

  /** Relative B-from-A quaternion for each of the 16 revolute joints. */
  getJointLocalQuaternions(): Record<JointName, Quat> {
    const result = {} as Record<JointName, Quat>;
    for (const { def } of this.joints) {
      const a = this.records.get(def.bodyA);
      const b = this.records.get(def.bodyB);
      if (!a || !b) continue;
      result[def.joint] = quat.multiply(quat.conjugate(quat.fromBody(a.body)), quat.fromBody(b.body));
    }
    return result;
  }

  getTelemetry(): PhysicsTelemetry {
    return this.telemetry;
  }

  getConfig(): PhysicsConfig {
    return this.config;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.world.free();
  }

  private isFootGrounded(footId: 'r_foot' | 'l_foot'): boolean {
    const record = this.records.get(footId);
    if (!record) return false;
    let hasPair = false;
    this.world.narrowPhase.contactPairsWith(record.collider.handle, (otherHandle) => {
      if (otherHandle === this.groundCollider.handle) hasPair = true;
    });
    if (!hasPair) return false;
    // Rapier retains narrow-phase pairs across speculative/broadphase margin (~8 cm);
    // verify at least one corner of the foot collider actually touches the y = 0 floor.
    const pos = record.body.translation();
    const q = quat.fromBody(record.body);
    const [cx, cy, cz] = record.def.collider.center;
    const [hx, hy, hz] = record.def.collider.halfExtents;
    let minY = Infinity;
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const offset = quat.rotate(q, [cx + sx * hx, cy + sy * hy, cz + sz * hz]);
          const wy = pos.y + offset[1];
          if (wy < minY) minY = wy;
        }
      }
    }
    return minY <= 0.008;
  }

  private refreshTelemetry(): void {
    const transforms = this.getBodyTransforms();
    const byId = new Map(transforms.map((t) => [t.id, t]));
    const states: StabilityBodyState[] = transforms.map((t) => {
      const record = this.records.get(t.id);
      if (!record) throw new Error(`Missing record for ${t.id}`);
      return {
        id: t.id,
        massKg: record.def.massKg,
        position: t.position,
        quaternion: t.quaternion,
        colliderCenter: record.def.collider.center,
        colliderHalfExtents: record.def.collider.halfExtents,
        comOffset: record.def.comOffset,
      };
    });

    const groundedFeet = (['r_foot', 'l_foot'] as const).filter((id) => this.isFootGrounded(id));
    const stability: StabilityReport = analyzeStability(states, groundedFeet);

    const torso = byId.get('torso') ?? transforms[0];
    const torsoRecord = this.records.get('torso');
    const up = quat.rotate(torso.quaternion, [0, 1, 0]);
    const forward = quat.rotate(torso.quaternion, [0, 0, 1]);
    const right = quat.rotate(torso.quaternion, [1, 0, 0]);
    const clamp = (v: number) => Math.max(-1, Math.min(1, v));
    const tiltDeg = (Math.acos(clamp(up[1])) * 180) / Math.PI;
    const pitchDeg = (Math.asin(clamp(-forward[1])) * 180) / Math.PI;
    const rollDeg = (Math.asin(clamp(right[1])) * 180) / Math.PI;
    const localCom = torsoRecord
      ? (torsoRecord.def.comOffset ?? torsoRecord.def.collider.center)
      : [0, 0, 0] as Vec3;
    const worldComOffset = quat.rotate(torso.quaternion, localCom);
    const torsoHeightMeters = torso.position[1] + worldComOffset[1];

    const joints: JointTelemetry[] = this.joints.map((record) => {
      const a = byId.get(record.def.bodyA);
      const b = byId.get(record.def.bodyB);
      if (!a || !b) {
        return { joint: record.def.joint, targetRad: record.motorTargetRad, currentRad: 0, errorRad: 0 };
      }
      const currentRad = relativeJointAngle(a.quaternion, b.quaternion, AXIS_VECTOR[record.def.axis]);
      return {
        joint: record.def.joint,
        targetRad: record.motorTargetRad,
        currentRad,
        errorRad: currentRad - record.motorTargetRad,
      };
    });

    const { maxTiltDeg, minTorsoHeightMeters } = this.config.fallDetection;
    this.fallen = tiltDeg > maxTiltDeg || torsoHeightMeters < minTorsoHeightMeters;
    if (this.cutMotorsOnFall && this.fallen && !this.motorsDisabled) {
      this.motorsDisabled = true;
      for (const joint of this.joints) joint.unit.setMotorMaxForce(0);
    }

    // Exact mass-weighted whole-body CoM velocity: v_com_i = v_origin_i + omega_i × worldComOffset_i
    let totalMass = 0;
    let vxSum = 0;
    let vySum = 0;
    let vzSum = 0;
    for (const record of this.records.values()) {
      const m = record.def.massKg;
      const lv = record.body.linvel();
      const av = record.body.angvel();
      const localCom = record.def.comOffset ?? record.def.collider.center;
      const r = quat.rotate(quat.fromBody(record.body), localCom);
      vxSum += m * (lv.x + (av.y * r[2] - av.z * r[1]));
      vySum += m * (lv.y + (av.z * r[0] - av.x * r[2]));
      vzSum += m * (lv.z + (av.x * r[1] - av.y * r[0]));
      totalMass += m;
    }
    const comVelocity: Vec3 = totalMass > 0
      ? [vxSum / totalMass, vySum / totalMass, vzSum / totalMass]
      : [0, 0, 0];
    const dtTel = this.timeSeconds - this.lastTelemetryTime;
    if (dtTel > 1e-5) {
      const alpha = 0.25;
      for (let k = 0; k < 3; k++) {
        const rawA = (comVelocity[k] - this.lastComVelocity[k]) / dtTel;
        this.smoothedComAccel[k] = this.smoothedComAccel[k] * (1 - alpha) + rawA * alpha;
      }
      this.lastComVelocity = comVelocity;
      this.lastTelemetryTime = this.timeSeconds;
    }

    let maxJointError = {
      joint: (this.joints[0]?.def.joint ?? 'r_ankle_roll') as JointName,
      servoId: this.joints[0]?.def.servoId ?? 1,
      errorDeg: 0,
    };
    for (let i = 0; i < joints.length; i++) {
      const errorDeg = (joints[i].errorRad * 180) / Math.PI;
      if (Math.abs(errorDeg) > Math.abs(maxJointError.errorDeg)) {
        maxJointError = {
          joint: joints[i].joint,
          servoId: this.joints[i].def.servoId,
          errorDeg,
        };
      }
    }

    const selfCollisions = detectSelfCollisions(this.config.bodies, transforms, {
      marginMeters: 0.002,
      minPenetrationMeters: 0.002,
    });
    let maxSelfPenetrationMeters = 0;
    for (const h of selfCollisions) {
      if (h.penetrationMeters > maxSelfPenetrationMeters) {
        maxSelfPenetrationMeters = h.penetrationMeters;
      }
    }

    // Head/neck structural impact monitor (2-DOF pan/tilt neck bracket on top of torso)
    let minCrownY = Infinity;
    let lowestOffset: Vec3 = [0, 0.38, 0];
    for (const localPt of HEAD_CROWN_SENSOR_POINTS) {
      const worldOff = quat.rotate(torso.quaternion, localPt);
      const wy = torso.position[1] + worldOff[1];
      if (wy < minCrownY) {
        minCrownY = wy;
        lowestOffset = worldOff;
      }
    }
    let downwardSpeedMps = 0;
    let impactSpeedMps = 0;
    if (torsoRecord) {
      const lv = torsoRecord.body.linvel();
      const av = torsoRecord.body.angvel();
      const vx = lv.x + (av.y * lowestOffset[2] - av.z * lowestOffset[1]);
      const vy = lv.y + (av.z * lowestOffset[0] - av.x * lowestOffset[2]);
      const vz = lv.z + (av.x * lowestOffset[1] - av.y * lowestOffset[0]);
      downwardSpeedMps = Math.max(0, -vy);
      impactSpeedMps = minCrownY <= 0.045 ? Math.hypot(vx, vy, vz) : 0;
    }
    const headInverted = tiltDeg >= 135;
    const headGroundContact = minCrownY <= 0.025 && tiltDeg >= 105;
    let headRiskLevel: HeadHazardLevel = 'safe';
    if (
      (headInverted && minCrownY <= 0.045) ||
      (headGroundContact && downwardSpeedMps >= 0.85)
    ) {
      headRiskLevel = 'critical';
    } else if (headGroundContact || (minCrownY <= 0.045 && tiltDeg >= 90)) {
      headRiskLevel = 'warning';
    }
    const headHazard: HeadHazardTelemetry = {
      crownHeightMeters: Math.max(0, minCrownY),
      downwardSpeedMps,
      impactSpeedMps,
      inverted: headInverted,
      groundContact: headGroundContact,
      riskLevel: headRiskLevel,
    };

    this.telemetry = {
      timeSeconds: this.timeSeconds,
      substeps: this.substeps,
      fallen: this.fallen,
      torsoTiltDeg: tiltDeg,
      torsoPitchDeg: pitchDeg,
      torsoRollDeg: rollDeg,
      torsoHeightMeters,
      feetGrounded: groundedFeet,
      joints,
      stability,
      comVelocity,
      comAcceleration: [...this.smoothedComAccel] as Vec3,
      gravity: [...this.config.gravity] as Vec3,
      groundFriction: this.config.ground.friction,
      maxJointError,
      selfCollisions,
      maxSelfPenetrationMeters,
      headHazard,
    };
  }
}

export { FIXED_DT, SOLVER_ITERATIONS, INTERNAL_PGS_ITERATIONS };
