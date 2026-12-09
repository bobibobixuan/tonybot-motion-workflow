/**
 * Shared, DOM-free data contracts for @avorenq/tonybot-sim.
 *
 * Units are SI throughout: meters, kilograms, seconds, newton-meters, radians.
 * Servo channel values are raw 0..1000 counts as used by the Tonybot .rob format.
 */

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

/** A pose is the locked 16-channel servo value order (see SERVO_LAYOUT). */
export type Pose = readonly number[];

/** One decoded .rob frame. `durationMs` comes from the frame header. */
export interface ActionFrame {
  duration: number;
  durationMs?: number;
  pose: Pose;
  raw?: Uint8Array;
}

export interface RobFile {
  magic: string;
  tag: string;
  frameCount: number;
  frames: ActionFrame[];
}

export type JointName =
  | 'r_ankle_roll'
  | 'r_ankle'
  | 'r_knee'
  | 'r_hip_pitch'
  | 'r_hip_roll'
  | 'l_elbow'
  | 'l_shoulder_roll'
  | 'l_shoulder_pitch'
  | 'l_ankle_roll'
  | 'l_ankle'
  | 'l_knee'
  | 'l_hip_pitch'
  | 'l_hip_roll'
  | 'r_elbow'
  | 'r_shoulder_roll'
  | 'r_shoulder_pitch';

export type AxisType = 'yaw_vertical' | 'pitch_lateral' | 'roll_longitudinal';
export type AxisLetter = 'x' | 'y' | 'z';
export type ServoGroup = 'r_leg' | 'l_leg' | 'r_arm' | 'l_arm' | 'torso';

/** Static, human-readable + mechanical description of one servo channel. */
export interface ServoMeta {
  id: number;
  channel: number;
  joint: JointName;
  labelZh: string;
  labelEn: string;
  axisType: AxisType;
  neutral: number;
  direction: 1 | -1;
  testedChange: 'increase' | 'decrease';
  testedMotionZh: string;
  motionZh: string;
  group: ServoGroup;
  mirrorId: number;
  /** Physical hinge axis in the model frame ( matches AXIS_BY_JOINT ). */
  axis: AxisLetter;
  /** Converts a semantic joint angle to the model's local rotation sign. */
  visualSign: 1 | -1;
  limitsRad: [number, number];
}

/** Renderer modes: forward-kinematics pose vs. Rapier rigid-body simulation. */
export type SimMode = 'fk' | 'physics';

export interface ColliderDefinition {
  shape: 'box';
  halfExtents: Vec3;
  center: Vec3;
  friction: number;
  restitution: number;
  contactsGround: boolean;
}

export interface BodyDefinition {
  id: string;
  massKg: number;
  initialPosition: Vec3;
  glbFrameNode?: string;
  glbVisualMesh?: string;
  meshLocalAabbMin?: Vec3;
  meshLocalAabbMax?: Vec3;
  /**
   * Center of mass in the body's local frame (meters). Optional: when absent
   * it falls back to `collider.center`. This is deliberately independent from
   * the collider AABB so real ballast (e.g. a rear-mounted battery in a hollow
   * torso) can be represented without distorting the visual collision shape.
   */
  comOffset?: Vec3;
  collider: ColliderDefinition;
}

export interface PdParameters {
  stiffness: number;
  damping: number;
  maxForce: number;
}

export interface JointDefinition {
  joint: JointName;
  servoId: number;
  bodyA: string;
  bodyB: string;
  anchorA: Vec3;
  anchorB: Vec3;
  axis: AxisLetter;
  limitsRad: [number, number];
  pd: PdParameters;
  glbFrameNode: string;
  glbServoLocalTranslationModelUnits: Vec3;
}

/** Full configuration, loaded verbatim from `data/physics.json`. */
export interface PhysicsConfig {
  version: number;
  units: string;
  source: {
    glb: string;
    generator: string;
    note: string;
  };
  comments: Record<string, string>;
  modelHeightMeters: number;
  modelToMeters: number;
  gravity: Vec3;
  substepsPerFrame: number;
  fixedDt: number;
  ground: { friction: number; restitution: number };
  fallDetection: {
    maxTiltDeg: number;
    minTorsoHeightMeters: number;
    /** Default true: a detected fall disengages all servo motors. Set false
     *  to keep motors powered for ground-recovery experiments (push-ups, ...). */
    cutMotorsOnFall?: boolean;
  };
  /** Closed-loop servo hold state. Runtime-only; not part of physics.json. */
  servoHold?: ServoHoldConfig;
  bodies: BodyDefinition[];
  joints: JointDefinition[];
}

/**
 * Closed-loop standing balance that emulates a powered servo holding its pose
 * against gravity. A real bus servo continuously reads its own angle and
 * corrects; the plain position motor tracks a target but never reacts to the
 * torso leaving the support polygon. This loop feeds torso pitch and CoM
 * error back into ankle/hip target angles so actions like 大鹏展翅 can stay
 * balanced. Off by default: existing configurations are unchanged.
 */
export interface ServoHoldConfig {
  /** Enable the balance loop. */
  enabled: boolean;
  /** Desired torso forward tilt in degrees (0 = vertical). */
  targetPitchDeg: number;
  /** Desired torso sideways tilt in degrees (0 = vertical). */
  targetRollDeg: number;
  /** Desired CoM forward coordinate in metres. */
  targetComZ: number;
  /** Desired CoM sideways coordinate in metres. */
  targetComX: number;
  /** Torso pitch error (deg) to ankle/hip correction (rad per deg). */
  pitchGain: number;
  /** CoM forward error (m) to ankle/hip correction (rad per m). */
  comGain: number;
  /** Torso roll error (deg) to hip-roll correction (rad per deg). */
  rollGain: number;
  /** CoM sideways error (m) to hip-roll correction (rad per m). */
  comXGain: number;
  /** Max pitch correction magnitude applied to a single joint (rad). */
  maxCorrectionRad: number;
  /** Max roll correction magnitude applied to a single joint (rad). */
  maxRollCorrectionRad: number;
  /** Fraction of the pitch correction sent to hip pitch; the rest to ankles. */
  hipShare: number;
}

/** Partial override accepted by `TonybotPhysicsEngine.updateConfig`. */
export interface PhysicsConfigPatch {
  gravity?: Vec3;
  ground?: Partial<PhysicsConfig['ground']>;
  fallDetection?: Partial<PhysicsConfig['fallDetection']>;
  substepsPerFrame?: number;
  /** Per-joint PD overrides keyed by joint name. */
  pd?: Partial<Record<JointName, Partial<PdParameters>>>;
  /** Global multiplier applied to every joint stiffness. */
  stiffnessScale?: number;
  /** Global multiplier applied to every joint damping. */
  dampingScale?: number;
  /** Closed-loop servo hold (off by default). */
  servoHold?: Partial<ServoHoldConfig>;
  /** Enable physical Rapier3D self-collision between non-adjacent limb groups (default true). */
  selfCollision?: boolean;
}

/** Exact 3D OBB self-collision hit between two non-adjacent robot bodies. */
export interface SelfCollisionHit {
  bodyA: string;
  bodyB: string;
  penetrationMeters: number;
  midpoint: Vec3;
}

export type HeadHazardLevel = 'safe' | 'warning' | 'critical';

/**
 * Structural impact monitor for Tonybot's fragile 2-DOF head/neck pan-tilt
 * servo assembly (torso-local y ∈ [0.315, 0.380] m). Added after real-hardware
 * testing of `原创-前滚翻.rob` confirmed inverted rolls damage the neck motor.
 */
export interface HeadHazardTelemetry {
  /** Minimum world-Y height (m) across the head-crown sensor points. */
  crownHeightMeters: number;
  /** Downward vertical velocity (m/s, >= 0) of the lowest head-crown point. */
  downwardSpeedMps: number;
  /** Total linear speed (m/s) of the lowest head-crown point when near ground. */
  impactSpeedMps: number;
  /** True when torso tilt >= 135° (inverted over the head/neck axis). */
  inverted: boolean;
  /** True when head crown is within 2.5 cm of the ground while tilted >= 105°. */
  groundContact: boolean;
  /** Structural risk tier: safe / warning / critical. */
  riskLevel: HeadHazardLevel;
}

/** World-space pose of a single rigid body. */
export interface BodyTransform {
  id: string;
  position: Vec3;
  quaternion: Quat;
}

/** Relative joint angle telemetry (model/semantic convention). */
export interface JointTelemetry {
  joint: JointName;
  targetRad: number;
  currentRad: number;
  errorRad: number;
}

/**
 * Quasi-static stability analysis. `relativeScore` is a normalized 0..1
 * reference value for the simulator UI only — it is NOT a real-machine
 * safety certification.
 */
export interface StabilityReport {
  com: Vec3;
  comGround: [number, number];
  supportPolygon: [number, number][];
  /** Signed distance from CoM projection to the support boundary:
   *  positive inside, negative outside. Meters. */
  stabilityMarginMeters: number;
  /** Simulator-only reference score, NOT a real-machine safety certification. */
  relativeScore: number;
  groundedFeet: ('r_foot' | 'l_foot')[];
  totalMassKg: number;
  isStable: boolean;
}

export interface PhysicsTelemetry {
  timeSeconds: number;
  substeps: number;
  fallen: boolean;
  torsoTiltDeg: number;
  torsoPitchDeg: number;
  torsoRollDeg: number;
  torsoHeightMeters: number;
  feetGrounded: ('r_foot' | 'l_foot')[];
  joints: JointTelemetry[];
  stability: StabilityReport;
  /** Mass-weighted whole-body center-of-mass linear velocity (m/s). */
  comVelocity: Vec3;
  /** Smoothed whole-body center-of-mass linear acceleration (m/s^2). */
  comAcceleration: Vec3;
  /** Active world gravity vector (m/s^2). */
  gravity: Vec3;
  /** Active ground friction coefficient. */
  groundFriction: number;
  /** Joint with the largest current tracking error. */
  maxJointError: { joint: JointName; servoId: number; errorDeg: number };
  /** Active non-adjacent self-collision hits detected via 3D OBB SAT. */
  selfCollisions: SelfCollisionHit[];
  /** Peak penetration depth (meters) across active self-collision pairs (0 if clean). */
  maxSelfPenetrationMeters: number;
  /** Real-time head/neck ground-impact and inverted load-bearing hazard telemetry. */
  headHazard: HeadHazardTelemetry;
}

export interface TimelineOptions {
  loop?: boolean;
  speed?: number;
  /** Treat ActionFrame.duration as milliseconds (true, default) or seconds. */
  durationInMilliseconds?: boolean;
  /** Optional starting pose interpolated into frame 0 over frame 0's duration. */
  initialPose?: Pose;
}
