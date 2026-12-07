import { describe, expect, it } from 'vitest';
import { STAND_POSE } from '../src/config.ts';
import { TonybotPhysicsEngine } from '../src/physics/rapierEngine.ts';
import { signedDistanceToPolygon } from '../src/physics/stability.ts';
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
      expect(signedDistanceToPolygon(
        telemetry.stability.comGround,
        telemetry.stability.supportPolygon,
      )).toBeGreaterThan(0);
      expect(Math.abs(telemetry.stability.com[0])).toBeLessThan(0.04);
      expect(Math.abs(telemetry.stability.com[2])).toBeLessThan(0.04);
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
});
