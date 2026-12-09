import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { STAND_POSE } from '../src/config.ts';
import { TonybotPhysicsEngine } from '../src/physics/rapierEngine.ts';
import { signedDistanceToPolygon } from '../src/physics/stability.ts';
import { PoseTimeline } from '../src/timeline.ts';
import type { PhysicsTelemetry, Pose } from '../src/types.ts';

const FIXED_DT = 1 / 240;

function simulate(engine: TonybotPhysicsEngine, seconds: number): PhysicsTelemetry {
  const steps = Math.round(seconds / FIXED_DT);
  let telemetry = engine.getTelemetry();
  for (let i = 0; i < steps; i++) telemetry = engine.step(FIXED_DT);
  return telemetry;
}

function expectFinite(engine: TonybotPhysicsEngine, label: string): void {
  for (const transform of engine.getBodyTransforms()) {
    expect(transform.position.every(Number.isFinite), `${label}: ${transform.id} position`).toBe(true);
    expect(transform.quaternion.every(Number.isFinite), `${label}: ${transform.id} quaternion`).toBe(true);
  }
}

describe('Rapier3D WASM physics (real headless simulation)', () => {
  it('STAND_POSE stays upright, grounded and inside the support polygon for 3 s', async () => {
    const engine = await TonybotPhysicsEngine.create();
    try {
      engine.setTargetPose(STAND_POSE);
      const telemetry = simulate(engine, 3);

      expectFinite(engine, 'stand');
      expect(telemetry.substeps).toBe(720);
      expect(telemetry.feetGrounded).toEqual(['r_foot', 'l_foot']);
      expect(telemetry.torsoTiltDeg).toBeLessThan(8);
      expect(telemetry.fallen).toBe(false);
      expect(telemetry.stability.comGround[1]).toBeLessThan(0.1);
      // Torso CoM sits at chest height and towards the rear battery bay,
      // keeping the composite CoM near 19 cm at 1.5 kg total mass.
      expect(telemetry.stability.com[1]).toBeLessThan(0.21);
      expect(signedDistanceToPolygon(
        telemetry.stability.comGround,
        telemetry.stability.supportPolygon,
      )).toBeGreaterThan(0);
      expect(Math.abs(telemetry.stability.com[0])).toBeLessThan(0.04);
      expect(Math.abs(telemetry.stability.com[2])).toBeLessThan(0.04);
      expect(telemetry.gravity).toEqual([0, -9.81, 0]);
      expect(telemetry.groundFriction).toBeCloseTo(0.95, 6);
      expect(telemetry.comVelocity.every(Number.isFinite)).toBe(true);
      expect(telemetry.comAcceleration.every(Number.isFinite)).toBe(true);
      expect(Math.hypot(...telemetry.comVelocity)).toBeLessThan(0.05);
      expect(Math.abs(telemetry.maxJointError.errorDeg)).toBeLessThan(9);
      for (const joint of telemetry.joints) {
        expect(Math.abs(joint.errorRad), `${joint.joint} tracking error`).toBeLessThan(0.15);
      }
    } finally {
      engine.dispose();
    }
  });

  it('tracks a both-arms-raised pose for 2 s without falling', async () => {
    const engine = await TonybotPhysicsEngine.create();
    try {
      // Official 展臂 preset: both shoulder-pitch axes raise the arms.
      const raisedArms: Pose = [500, 395, 500, 593, 500, 500, 500, 0, 500, 605, 500, 406, 500, 500, 500, 1000];
      engine.setTargetPose(raisedArms);
      const telemetry = simulate(engine, 2);

      expectFinite(engine, 'raised arms');
      expect(telemetry.fallen).toBe(false);
      expect(telemetry.torsoTiltDeg).toBeLessThan(28);
      expect(telemetry.feetGrounded).toEqual(['r_foot', 'l_foot']);
      expect(telemetry.stability.stabilityMarginMeters).toBeGreaterThan(0);
      const byJoint = new Map(telemetry.joints.map((j) => [j.joint, j]));
      for (const name of ['l_shoulder_pitch', 'r_shoulder_pitch', 'l_elbow', 'r_elbow'] as const) {
        expect(Math.abs(byJoint.get(name)!.errorRad), `${name} tracking error`).toBeLessThan(0.15);
      }
      expect(Math.abs(byJoint.get('l_shoulder_pitch')!.currentRad)).toBeGreaterThan(1.0);
      expect(Math.abs(byJoint.get('r_shoulder_pitch')!.currentRad)).toBeGreaterThan(1.0);
    } finally {
      engine.dispose();
    }
  });

  it('really topples and settles after a strong horizontal torso impulse', async () => {
    const engine = await TonybotPhysicsEngine.create();
    try {
      engine.setTargetPose(STAND_POSE);
      simulate(engine, 0.5);
      engine.applyTorsoImpulse([5, 0, 0]);
      const telemetry = simulate(engine, 2.5);

      expectFinite(engine, 'fall');
      expect(telemetry.fallen).toBe(true);
      expect(telemetry.torsoTiltDeg).toBeGreaterThan(48);
      const torso = engine.getBodyTransforms().find((t) => t.id === 'torso')!;
      expect(Math.hypot(torso.position[0], torso.position[1], torso.position[2])).toBeLessThan(3);
      expect(torso.position[1]).toBeLessThan(0.25);
      // It should be lying on the ground, not still flying: verify it settles.
      const before = [...torso.position];
      simulate(engine, 0.25);
      const after = engine.getBodyTransforms().find((t) => t.id === 'torso')!.position;
      expect(Math.hypot(after[0] - before[0], after[1] - before[1], after[2] - before[2])).toBeLessThan(0.05);
    } finally {
      engine.dispose();
    }
  });

  it('reset() restores an upright, stable robot', async () => {
    const engine = await TonybotPhysicsEngine.create();
    try {
      simulate(engine, 0.5);
      engine.applyTorsoImpulse([5, 0, 0]);
      simulate(engine, 2.5);
      expect(engine.getTelemetry().fallen).toBe(true);

      engine.reset(STAND_POSE);
      const telemetry = simulate(engine, 1);
      expectFinite(engine, 'reset');
      expect(telemetry.fallen).toBe(false);
      expect(telemetry.torsoTiltDeg).toBeLessThan(8);
      expect(telemetry.feetGrounded).toEqual(['r_foot', 'l_foot']);
      expect(telemetry.substeps).toBe(240);
    } finally {
      engine.dispose();
    }
  });

  it('cutMotorsOnFall=true (default) freezes motor targets after a fall', async () => {
    const engine = await TonybotPhysicsEngine.create();
    try {
      engine.setTargetPose(STAND_POSE);
      simulate(engine, 0.5);
      engine.applyTorsoImpulse([5, 0, 0]);
      const fallen = simulate(engine, 2.5);
      expect(fallen.fallen).toBe(true);

      const frozen = fallen.joints.find((j) => j.joint === 'r_shoulder_pitch')!.targetRad;
      engine.setTargetPose([...STAND_POSE.slice(0, 15), 1000]);
      const after = simulate(engine, 0.5);
      expect(after.joints.find((j) => j.joint === 'r_shoulder_pitch')!.targetRad)
        .toBeCloseTo(frozen, 6);
    } finally {
      engine.dispose();
    }
  });

  it('cutMotorsOnFall=false keeps servo motors powered after a fall', async () => {
    // Raise the height threshold to trigger the fallen flag while the robot
    // is still upright: a powered robot resists impulses and may not topple.
    const engine = await TonybotPhysicsEngine.create({
      fallDetection: { maxTiltDeg: 48, cutMotorsOnFall: false, minTorsoHeightMeters: 0.5 },
    });
    try {
      expect(engine.getConfig().fallDetection.cutMotorsOnFall).toBe(false);
      const fallen = simulate(engine, 0.25);
      expect(fallen.fallen).toBe(true);

      const before = fallen.joints.find((j) => j.joint === 'r_shoulder_pitch')!.targetRad;
      engine.setTargetPose([...STAND_POSE.slice(0, 15), 1000]);
      const after = simulate(engine, 0.5);
      expect(after.joints.find((j) => j.joint === 'r_shoulder_pitch')!.targetRad)
        .not.toBeCloseTo(before, 3);
    } finally {
      engine.dispose();
    }
  });

  it('re-enables motors when cutMotorsOnFall is turned off after a fall', async () => {
    const engine = await TonybotPhysicsEngine.create();
    try {
      simulate(engine, 0.5);
      engine.applyTorsoImpulse([5, 0, 0]);
      const fallen = simulate(engine, 2.0);
      expect(fallen.fallen).toBe(true);

      // Turning off cutMotorsOnFall must re-engage the servo controller.
      engine.updateConfig({ fallDetection: { cutMotorsOnFall: false } });
      const before = engine.getTelemetry().joints.find((j) => j.joint === 'r_shoulder_pitch')!.targetRad;
      engine.setTargetPose([...STAND_POSE.slice(0, 15), 1000]);
      const after = simulate(engine, 0.5);
      expect(after.joints.find((j) => j.joint === 'r_shoulder_pitch')!.targetRad)
        .not.toBeCloseTo(before, 2);
      expectFinite(engine, 're-enable motors');
    } finally {
      engine.dispose();
    }
  });

  it('hot-updates ground friction so 0.05 makes the feet slide like ice', async () => {
    const engine = await TonybotPhysicsEngine.create();
    try {
      engine.setTargetPose(STAND_POSE);
      simulate(engine, 1);
      engine.applyTorsoImpulse([3, 0, 0]);
      simulate(engine, 1.5);
      const normalX = engine.getBodyTransforms().find((t) => t.id === 'r_foot')!.position[0];

      engine.reset(STAND_POSE);
      engine.updateConfig({ ground: { friction: 0.05 } });
      expect(engine.getConfig().ground.friction).toBe(0.05);
      simulate(engine, 1);
      engine.applyTorsoImpulse([3, 0, 0]);
      const telemetry = simulate(engine, 1.5);
      const icyX = engine.getBodyTransforms().find((t) => t.id === 'r_foot')!.position[0];

      expectFinite(engine, 'icy ground');
      expect(telemetry.fallen).toBe(true);
      expect(Math.abs(icyX)).toBeGreaterThan(Math.abs(normalX) + 0.02);
    } finally {
      engine.dispose();
    }
  });

  it('hot-updates gravity and PD gains through updateConfig', async () => {
    const engine = await TonybotPhysicsEngine.create();
    try {
      engine.updateConfig({
        gravity: [0, -1.0, 0],
        ground: { friction: 0.8 },
        stiffnessScale: 1.1,
        dampingScale: 1.05,
      });
      expect(engine.getConfig().gravity).toEqual([0, -1.0, 0]);
      expect(engine.getConfig().ground.friction).toBe(0.8);
      const telemetry = simulate(engine, 0.5);
      expectFinite(engine, 'updateConfig');
      expect(telemetry.fallen).toBe(false);
    } finally {
      engine.dispose();
    }
  });

  it('servoHold: off by default, and enabled mode feeds ankle/hip targets', async () => {
    const engine = await TonybotPhysicsEngine.create();
    try {
      // Baseline: no correction written into motor targets.
      let t = simulate(engine, 0.5);
      for (const joint of t.joints) {
        expect(joint.errorRad).toBeCloseTo(joint.currentRad - joint.targetRad, 6);
      }
      const ankleBefore = t.joints.find((j) => j.joint === 'r_ankle')!.targetRad;

      // Enable the loop with an exaggerated forward bias; the motor target
      // for the ankle must diverge from the plain action target (appliedTarget).
      engine.updateConfig({
        servoHold: {
          enabled: true,
          targetPitchDeg: 0,
          targetComZ: -0.011,
          pitchGain: 0,
          comGain: -20,
          hipShare: 0.4,
          maxCorrectionRad: 0.5,
        },
      });
      t = simulate(engine, 0.2);
      const ankleAfter = t.joints.find((j) => j.joint === 'r_ankle')!.targetRad;
      expect(Math.abs(ankleAfter - ankleBefore)).toBeGreaterThan(1e-4);
      expectFinite(engine, 'servoHold');
    } finally {
      engine.dispose();
    }
  });
});

/* ------------------------------------------------------------------------- *
 * Real official-action physical regression suite.
 *
 * Frames are read verbatim from the repository's authoritative JSON files —
 * no hand-tuned pose copies — and fed to the same 16 position-controlled
 * servos with gravity, real mass/CoM distribution and foot friction only.
 * ------------------------------------------------------------------------- */
const OFFICIAL_ACTIONS_DIR = path.resolve(
  import.meta.dirname,
  '../../../data/official-actions/actions',
);

interface OfficialAction {
  name: string;
  frames: { duration: number; pose: Pose }[];
}

function loadOfficialAction(id: number): OfficialAction {
  const file = fs.readdirSync(OFFICIAL_ACTIONS_DIR)
    .find((name) => new RegExp(`^action-${id}-`).test(name));
  if (!file) throw new Error(`Missing official action ${id}`);
  const json = JSON.parse(fs.readFileSync(path.join(OFFICIAL_ACTIONS_DIR, file), 'utf8')) as {
    name: string;
    frames: { duration: number; pose: number[] }[];
  };
  return {
    name: json.name,
    frames: json.frames.map((frame) => ({ duration: frame.duration, pose: frame.pose })),
  };
}

interface ActionMetrics {
  maxTiltDeg: number;
  maxPitchDeg: number;
  minPitchDeg: number;
  endTiltDeg: number;
  endPitchDeg: number;
  minFeet: number;
  maxFeet: number;
  endFeet: number;
  everFallen: boolean;
  endFallen: boolean;
  /** Peak planar excursion of the torso from its initial position (meters). */
  maxHorizontalDisplacementMeters: number;
  endHorizontalDisplacementMeters: number;
}

function playAction(
  engine: TonybotPhysicsEngine,
  frames: readonly { duration: number; pose: Pose }[],
  limitSeconds: number,
): ActionMetrics {
  const start = engine.getBodyTransforms().find((t) => t.id === 'torso')!.position;
  const metrics: ActionMetrics = {
    maxTiltDeg: 0,
    maxPitchDeg: -Infinity,
    minPitchDeg: Infinity,
    endTiltDeg: 0,
    endPitchDeg: 0,
    minFeet: 2,
    maxFeet: 0,
    endFeet: 0,
    everFallen: false,
    endFallen: false,
    maxHorizontalDisplacementMeters: 0,
    endHorizontalDisplacementMeters: 0,
  };
  let elapsed = 0;
  for (const frame of frames) {
    engine.setTargetPose(frame.pose);
    const steps = Math.ceil(frame.duration / 1000 / FIXED_DT);
    for (let i = 0; i < steps && elapsed < limitSeconds; i++, elapsed += FIXED_DT) {
      const telemetry = engine.step(FIXED_DT);
      metrics.maxTiltDeg = Math.max(metrics.maxTiltDeg, telemetry.torsoTiltDeg);
      metrics.maxPitchDeg = Math.max(metrics.maxPitchDeg, telemetry.torsoPitchDeg);
      metrics.minPitchDeg = Math.min(metrics.minPitchDeg, telemetry.torsoPitchDeg);
      metrics.endTiltDeg = telemetry.torsoTiltDeg;
      metrics.endPitchDeg = telemetry.torsoPitchDeg;
      metrics.minFeet = Math.min(metrics.minFeet, telemetry.feetGrounded.length);
      metrics.maxFeet = Math.max(metrics.maxFeet, telemetry.feetGrounded.length);
      metrics.endFeet = telemetry.feetGrounded.length;
      metrics.everFallen ||= telemetry.fallen;
      metrics.endFallen = telemetry.fallen;
      const torso = engine.getBodyTransforms().find((t) => t.id === 'torso')!.position;
      const displacement = Math.hypot(torso[0] - start[0], torso[2] - start[2]);
      metrics.maxHorizontalDisplacementMeters = Math.max(
        metrics.maxHorizontalDisplacementMeters, displacement,
      );
      metrics.endHorizontalDisplacementMeters = displacement;
    }
    if (elapsed >= limitSeconds) break;
  }
  return metrics;
}

async function withSettledEngine(
  run: (engine: TonybotPhysicsEngine) => void | Promise<void>,
): Promise<void> {
  const engine = await TonybotPhysicsEngine.create();
  try {
    engine.setTargetPose(STAND_POSE);
    simulate(engine, 0.5);
    await run(engine);
  } finally {
    engine.dispose();
  }
}

describe('official actions — real physics regression', () => {
  it('0号立正: 3 s upright, both feet grounded, max tilt < 6°', async () => {
    const action = loadOfficialAction(0);
    await withSettledEngine((engine) => {
      const metrics = playAction(engine, action.frames, 3);
      expectFinite(engine, action.name);
      expect(metrics.endFallen).toBe(false);
      expect(metrics.everFallen).toBe(false);
      expect(metrics.endFeet).toBe(2);
      expect(metrics.maxTiltDeg).toBeLessThan(6);
    });
  });

  it('104号校准: 2 s upright, both feet grounded, max tilt < 8°', async () => {
    const action = loadOfficialAction(104);
    await withSettledEngine((engine) => {
      const metrics = playAction(engine, action.frames, 2);
      expectFinite(engine, action.name);
      expect(metrics.endFallen).toBe(false);
      expect(metrics.everFallen).toBe(false);
      expect(metrics.endFeet).toBe(2);
      expect(metrics.maxTiltDeg).toBeLessThan(8);
    });
  });

  it('10号鞠躬: full 4 s real bow (> 12° pitch), never topples, returns upright', async () => {
    const action = loadOfficialAction(10);
    await withSettledEngine((engine) => {
      const metrics = playAction(engine, action.frames, 4.0);
      expectFinite(engine, action.name);
      // The deepest frames (f3/f4) pitch the torso far forward under real
      // gravity; a head-heavy CoM used to topple the robot at this point.
      expect(metrics.maxPitchDeg).toBeGreaterThan(12);
      expect(metrics.everFallen).toBe(false);
      expect(metrics.endFallen).toBe(false);
      expect(metrics.endFeet).toBe(2);
      expect(metrics.endTiltDeg).toBeLessThan(8);
      expect(Math.abs(metrics.endPitchDeg)).toBeLessThan(8);
    });
  });

  it('1号前进: full action produces visible horizontal travel without falling', async () => {
    const action = loadOfficialAction(1);
    await withSettledEngine((engine) => {
      const metrics = playAction(engine, action.frames, 2);
      expectFinite(engine, action.name);
      expect(metrics.everFallen).toBe(false);
      expect(metrics.maxHorizontalDisplacementMeters).toBeGreaterThan(0.03);
    });
  });

  it('11号左侧滑: full action stays on its feet', async () => {
    const action = loadOfficialAction(11);
    await withSettledEngine((engine) => {
      const metrics = playAction(engine, action.frames, 2);
      expectFinite(engine, action.name);
      expect(metrics.everFallen).toBe(false);
      expect(metrics.endFallen).toBe(false);
    });
  });

  it('51号左侧踢: full action does not pitch forward into a fall', async () => {
    const action = loadOfficialAction(51);
    await withSettledEngine((engine) => {
      // Inspect all 16 channels: shoulders/arms stay at their neutral values,
      // so the historical forward fall came from the old forward/high CoM
      // combined with hip yaw/roll, not an arm or ankle sign error.
      for (const frame of action.frames) {
        expect(frame.pose).toHaveLength(16);
        for (const channel of [6, 7, 14, 15]) {
          expect(frame.pose[channel]).toBe(STAND_POSE[channel]);
        }
      }
      const metrics = playAction(engine, action.frames, 3);
      expectFinite(engine, action.name);
      expect(metrics.everFallen).toBe(false);
      expect(metrics.endFallen).toBe(false);
      expect(metrics.maxTiltDeg).toBeLessThan(40);
    });
  });

  it('152号小苹果: first 3 s of the dance stay upright', async () => {
    const action = loadOfficialAction(152);
    await withSettledEngine((engine) => {
      const metrics = playAction(engine, action.frames, 3);
      expectFinite(engine, action.name);
      expect(metrics.everFallen).toBe(false);
      expect(metrics.endFallen).toBe(false);
    });
  });

  it('17号大鹏展翅: full 30-frame (10.7 s) open-loop single-foot stand never falls and lands upright', async () => {
    const action = loadOfficialAction(17);
    await withSettledEngine((engine) => {
      let leftFootOnlySeconds = 0;
      let maxTiltDeg = 0;
      let maxRightFootY = 0;
      let everFallen = false;

      for (const frame of action.frames) {
        engine.setTargetPose(frame.pose);
        const steps = Math.ceil(frame.duration / 1000 / FIXED_DT);
        for (let i = 0; i < steps; i++) {
          const telemetry = engine.step(FIXED_DT);
          maxTiltDeg = Math.max(maxTiltDeg, telemetry.torsoTiltDeg);
          everFallen ||= telemetry.fallen;
          if (telemetry.feetGrounded.length === 1 && telemetry.feetGrounded[0] === 'l_foot') {
            leftFootOnlySeconds += FIXED_DT;
          }
          const rFoot = engine.getBodyTransforms().find((t) => t.id === 'r_foot')!;
          maxRightFootY = Math.max(maxRightFootY, rFoot.position[1]);
        }
      }

      const end = engine.getTelemetry();
      expectFinite(engine, action.name);
      expect(everFallen).toBe(false);
      expect(end.fallen).toBe(false);
      // Real machine holds single-leg balance on the left foot for ~6–7 s (frames 4–26).
      expect(leftFootOnlySeconds).toBeGreaterThan(5.0);
      expect(maxRightFootY).toBeGreaterThan(0.12);
      expect(maxTiltDeg).toBeLessThan(35);
      expect(end.feetGrounded).toEqual(['r_foot', 'l_foot']);
      expect(end.torsoTiltDeg).toBeLessThan(8);
    });
  });

  it('7号俯卧撑: lowers into push-up reps and stands back up cleanly without flying or flipping', async () => {
    const action = loadOfficialAction(7);
    const engine = await TonybotPhysicsEngine.create({
      fallDetection: { maxTiltDeg: 48, minTorsoHeightMeters: 0.14, cutMotorsOnFall: false },
    });
    try {
      engine.setTargetPose(STAND_POSE);
      simulate(engine, 0.5);

      const timeline = new PoseTimeline(action.frames, {
        loop: false,
        speed: 1,
        initialPose: STAND_POSE,
      });
      const totalSeconds = timeline.durationSeconds;
      const steps = Math.ceil((totalSeconds + 0.6) / FIXED_DT);

      let minRepTorsoH = Infinity;
      let maxRepTorsoH = 0;
      let maxComY = 0;
      let airborneSeconds = 0;

      for (let i = 0; i < steps; i++) {
        const t = i * FIXED_DT;
        engine.setTargetPose(t <= totalSeconds ? timeline.update(FIXED_DT) : action.frames[action.frames.length - 1].pose);
        const telemetry = engine.step(FIXED_DT);
        maxComY = Math.max(maxComY, telemetry.stability.com[1]);
        if (telemetry.feetGrounded.length === 0) airborneSeconds += FIXED_DT;
        if (t >= 3.7 && t <= 6.4) {
          minRepTorsoH = Math.min(minRepTorsoH, telemetry.torsoHeightMeters);
          maxRepTorsoH = Math.max(maxRepTorsoH, telemetry.torsoHeightMeters);
        }
      }

      const end = engine.getTelemetry();
      expectFinite(engine, action.name);
      // Push-ups genuinely dip and push back up (> 2 cm vertical torso stroke).
      expect(maxRepTorsoH - minRepTorsoH).toBeGreaterThan(0.02);
      // Never launches into the air on stand-up.
      expect(maxComY).toBeLessThan(0.24);
      expect(airborneSeconds).toBeLessThan(0.1);
      // Stands all the way back up onto both feet.
      expect(end.fallen).toBe(false);
      expect(end.feetGrounded).toEqual(['r_foot', 'l_foot']);
      expect(end.torsoTiltDeg).toBeLessThan(8);
    } finally {
      engine.dispose();
    }
  });

  it('8号仰卧起坐: curls torso up on both sit-up reps while legs stay low, then bridges back to standing', async () => {
    const action = loadOfficialAction(8);
    const engine = await TonybotPhysicsEngine.create({
      fallDetection: { maxTiltDeg: 48, minTorsoHeightMeters: 0.14, cutMotorsOnFall: false },
    });
    const rotate = (q: readonly [number, number, number, number], v: readonly [number, number, number]) => {
      const [x, y, z, w] = q;
      const tx = 2 * (y * v[2] - z * v[1]);
      const ty = 2 * (z * v[0] - x * v[2]);
      const tz = 2 * (x * v[1] - y * v[0]);
      return [
        v[0] + w * tx + (y * tz - z * ty),
        v[1] + w * ty + (z * tx - x * tz),
        v[2] + w * tz + (x * ty - y * tx),
      ] as const;
    };
    try {
      engine.setTargetPose(STAND_POSE);
      simulate(engine, 0.5);

      const timeline = new PoseTimeline(action.frames, {
        loop: false,
        speed: 1,
        initialPose: STAND_POSE,
      });
      const totalSeconds = timeline.durationSeconds;
      const steps = Math.ceil((totalSeconds + 0.5) / FIXED_DT);

      let rep1PeakHeadY = 0;
      let rep2PeakHeadY = 0;
      let rep1HeelYAtPeak = Infinity;

      for (let i = 0; i < steps; i++) {
        const t = i * FIXED_DT;
        engine.setTargetPose(t <= totalSeconds ? timeline.update(FIXED_DT) : action.frames[action.frames.length - 1].pose);
        engine.step(FIXED_DT);
        if ((t >= 4.5 && t <= 5.05) || (t >= 5.4 && t <= 5.95)) {
          const tfs = engine.getBodyTransforms();
          const torso = tfs.find((b) => b.id === 'torso')!;
          const foot = tfs.find((b) => b.id === 'l_foot')!;
          const headY = torso.position[1] + rotate(torso.quaternion, [0, 0.36, 0])[1];
          const heelY = foot.position[1] + rotate(foot.quaternion, [0, -0.064, -0.047])[1];
          if (t <= 5.05 && headY > rep1PeakHeadY) {
            rep1PeakHeadY = headY;
            rep1HeelYAtPeak = heelY;
          } else if (t >= 5.4 && headY > rep2PeakHeadY) {
            rep2PeakHeadY = headY;
          }
        }
      }

      const end = engine.getTelemetry();
      expectFinite(engine, action.name);
      // Both sit-up reps must genuinely lift the head/torso (> 11 cm vs ~4.8 cm lying flat)
      // rather than kicking the legs into the air (heel stays low < 4 cm).
      expect(rep1PeakHeadY).toBeGreaterThan(0.11);
      expect(rep2PeakHeadY).toBeGreaterThan(0.11);
      expect(rep1HeelYAtPeak).toBeLessThan(0.04);
      // Bridges back onto both feet and stands upright.
      expect(end.fallen).toBe(false);
      expect(end.feetGrounded).toEqual(['r_foot', 'l_foot']);
      expect(end.torsoTiltDeg).toBeLessThan(8);
    } finally {
      engine.dispose();
    }
  });

  it('an upward impulse really lifts both feet off the ground and gravity lands them again', async () => {
    await withSettledEngine((engine) => {
      // No magnets, welds or "god hand" springs: a free rigid-body impulse.
      engine.applyTorsoImpulse([0, 3, 0]);
      let airborne = false;
      let landedAgain = false;
      for (let i = 0; i < 480; i++) {
        const telemetry = engine.step(FIXED_DT);
        if (telemetry.feetGrounded.length === 0) airborne = true;
        else if (airborne && telemetry.feetGrounded.length > 0) landedAgain = true;
      }
      expectFinite(engine, 'liftoff');
      expect(airborne).toBe(true);
      expect(landedAgain).toBe(true);
      // It lands and settles instead of continuing to fly away.
      const torso = engine.getBodyTransforms().find((t) => t.id === 'torso')!;
      expect(torso.position[1]).toBeLessThan(0.25);
    });
  });

  it('headHazard telemetry stays safe upright and flags critical on inverted head impact', async () => {
    const engine = await TonybotPhysicsEngine.create({
      fallDetection: { maxTiltDeg: 48, minTorsoHeightMeters: 0.14, cutMotorsOnFall: false },
    });
    try {
      engine.setTargetPose(STAND_POSE);
      simulate(engine, 0.5);
      const upright = engine.getTelemetry().headHazard;
      expect(upright.riskLevel).toBe('safe');
      expect(upright.inverted).toBe(false);
      expect(upright.groundContact).toBe(false);
      expect(upright.crownHeightMeters).toBeGreaterThan(0.32);

      // Simulate an aggressive forward tumble that drives the head crown into the floor.
      engine.applyTorsoImpulse([0, 0.8, 2.2]);
      let sawCriticalOrContact = false;
      let minCrown = Infinity;
      for (let i = 0; i < 480; i++) {
        const tel = engine.step(FIXED_DT);
        minCrown = Math.min(minCrown, tel.headHazard.crownHeightMeters);
        if (tel.headHazard.riskLevel === 'critical' || tel.headHazard.groundContact) {
          sawCriticalOrContact = true;
        }
      }
      expect(minCrown).toBeLessThan(0.05);
      expect(sawCriticalOrContact).toBe(true);
    } finally {
      engine.dispose();
    }
  });
});
