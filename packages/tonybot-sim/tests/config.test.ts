import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AXIS_BY_JOINT,
  CHANNEL_TO_JOINT,
  DEFAULT_PHYSICS_CONFIG,
  interpolatePose,
  poseToJointAngles,
  SERVO_DIRECTION,
  SERVO_LAYOUT,
  SERVO_RANGE_DEG,
  STAND_POSE,
  VISUAL_SIGN_BY_JOINT,
} from '../src/config.ts';
import {
  buildRobBytes,
  decryptActionBytes,
  encryptActionBytes,
  parseRobFile,
} from '../src/robParser.ts';
import { PoseTimeline, samplePoseAtTime } from '../src/timeline.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');
const ROB_SAMPLES = path.join(REPO_ROOT, 'python-toolkit/动作');

describe('servo layout and pose contract', () => {
  it('locks the 16-channel order, ids, neutrals and directions', () => {
    expect(SERVO_LAYOUT).toHaveLength(16);
    SERVO_LAYOUT.forEach((servo, channel) => {
      expect(servo.channel).toBe(channel);
      expect(servo.id).toBe(channel + 1);
      expect(CHANNEL_TO_JOINT[channel]).toBe(servo.joint);
      expect(STAND_POSE[channel]).toBe(servo.neutral);
      expect([1, -1]).toContain(servo.direction);
      expect(SERVO_DIRECTION[servo.joint]).toBe(servo.direction);
      expect(AXIS_BY_JOINT[servo.joint]).toMatch(/^[xyz]$/);
      expect([1, -1]).toContain(VISUAL_SIGN_BY_JOINT[servo.joint]);
    });
    expect(new Set(SERVO_LAYOUT.map((s) => s.joint)).size).toBe(16);
  });

  it('decodes STAND_POSE to exactly zero joint angles', () => {
    const angles = poseToJointAngles(STAND_POSE);
    for (const servo of SERVO_LAYOUT) {
      expect(Math.abs(angles[servo.joint])).toBeLessThan(1e-12);
    }
  });

  it('interpolates poses at both boundaries and the midpoint', () => {
    const from = STAND_POSE;
    const to = from.map((v, i) => v + (i % 2 ? 200 : -200));
    expect(interpolatePose(from, to, 0)).toEqual([...from]);
    expect(interpolatePose(from, to, 1)).toEqual([...to]);
    expect(interpolatePose(from, to, -1)).toEqual([...from]);
    expect(interpolatePose(from, to, 5)).toEqual([...to]);
    expect(interpolatePose(from, to, 0.5)[0]).toBeCloseTo((from[0] + to[0]) / 2, 6);
  });

  it('exposes a SI physics config with 17 bodies and 16 joints', () => {
    expect(DEFAULT_PHYSICS_CONFIG.bodies).toHaveLength(17);
    expect(DEFAULT_PHYSICS_CONFIG.joints).toHaveLength(16);
    expect(DEFAULT_PHYSICS_CONFIG.modelHeightMeters).toBeCloseTo(0.38, 6);
    expect(DEFAULT_PHYSICS_CONFIG.gravity).toEqual([0, -9.81, 0]);
    expect(DEFAULT_PHYSICS_CONFIG.substepsPerFrame).toBe(4);
    const totalMass = DEFAULT_PHYSICS_CONFIG.bodies.reduce((s, b) => s + b.massKg, 0);
    expect(totalMass).toBeCloseTo(1.5, 6);
    const foot = DEFAULT_PHYSICS_CONFIG.bodies.find((b) => b.id === 'r_foot');
    expect(foot?.collider.friction).toBe(0.95);
    expect(foot?.collider.restitution).toBe(0.02);
    expect(foot!.initialPosition[1] + foot!.collider.center[1] - foot!.collider.halfExtents[1])
      .toBeCloseTo(0, 5);
  });

  it('maps ID1/ID9 to ankle roll (Z) with the 240 deg LX-824HV span', () => {
    expect(SERVO_RANGE_DEG).toBe(240);
    expect(CHANNEL_TO_JOINT[0]).toBe('r_ankle_roll');
    expect(CHANNEL_TO_JOINT[8]).toBe('l_ankle_roll');
    expect(AXIS_BY_JOINT.r_ankle_roll).toBe('z');
    expect(AXIS_BY_JOINT.l_ankle_roll).toBe('z');
    expect(VISUAL_SIGN_BY_JOINT.r_ankle_roll).toBe(1);
    expect(VISUAL_SIGN_BY_JOINT.l_ankle_roll).toBe(1);
    const rAnkleRoll = DEFAULT_PHYSICS_CONFIG.joints.find((j) => j.joint === 'r_ankle_roll');
    const lAnkleRoll = DEFAULT_PHYSICS_CONFIG.joints.find((j) => j.joint === 'l_ankle_roll');
    expect(rAnkleRoll?.bodyB).toBe('r_foot');
    expect(lAnkleRoll?.bodyB).toBe('l_foot');
  });

  it('mirrors all 8 left/right joint pairs symmetrically on symmetric poses (elbow sign regression)', () => {
    // 捶胸 is a symmetric pose across all 8 left/right joint pairs.
    const symmetricPose = [537, 500, 303, 500, 537, 875, 741, 218, 462, 500, 696, 500, 462, 125, 258, 781];
    const angles = poseToJointAngles(symmetricPose);
    const pairs: [keyof typeof VISUAL_SIGN_BY_JOINT, keyof typeof VISUAL_SIGN_BY_JOINT][] = [
      ['r_ankle_roll', 'l_ankle_roll'],
      ['r_ankle', 'l_ankle'],
      ['r_knee', 'l_knee'],
      ['r_hip_pitch', 'l_hip_pitch'],
      ['r_hip_roll', 'l_hip_roll'],
      ['l_elbow', 'r_elbow'],
      ['l_shoulder_roll', 'r_shoulder_roll'],
      ['l_shoulder_pitch', 'r_shoulder_pitch'],
    ];
    for (const [a, b] of pairs) {
      const mA = angles[a] * VISUAL_SIGN_BY_JOINT[a];
      const mB = angles[b] * VISUAL_SIGN_BY_JOINT[b];
      if (AXIS_BY_JOINT[a] === 'x') {
        expect(Math.sign(mA), `${a} vs ${b} X mirror`).toBe(Math.sign(mB));
      } else {
        expect(Math.sign(mA), `${a} vs ${b} Z mirror`).toBe(-Math.sign(mB));
      }
      expect(Math.abs(Math.abs(mA) - Math.abs(mB)), `${a} vs ${b} magnitude`).toBeLessThan(0.02);
    }
  });

  it('keeps both feet flat (< 3 deg) on straight-leg calibration pose 104 (ankle sign regression)', () => {
    // Official action 104 (校准): straight-leg standing pose where hip_pitch + knee + ankle must cancel out.
    const calPose = [500, 500, 303, 500, 500, 575, 800, 724, 500, 500, 697, 500, 500, 425, 200, 275];
    const angles = poseToJointAngles(calPose);
    const vis = (j: keyof typeof VISUAL_SIGN_BY_JOINT) => (angles[j] * VISUAL_SIGN_BY_JOINT[j] * 180) / Math.PI;
    const rFootPitchDeg = vis('r_hip_pitch') + vis('r_knee') + vis('r_ankle');
    const lFootPitchDeg = vis('l_hip_pitch') + vis('l_knee') + vis('l_ankle');
    expect(Math.abs(rFootPitchDeg)).toBeLessThan(3);
    expect(Math.abs(lFootPitchDeg)).toBeLessThan(3);
  });
});

describe('ACT-40 / EYPT parser', () => {
  it('round-trips a constructed ACT-40 buffer with ACTIVE_CHANNELS slots', () => {
    const bytes = buildRobBytes([
      { duration: 500, pose: STAND_POSE },
      { duration: 300, pose: STAND_POSE.map((v) => v - 10) },
    ]);
    const parsed = parseRobFile(bytes);
    expect(parsed.magic).toBe('ACT-40');
    expect(parsed.tag).toBe('');
    expect(parsed.frameCount).toBe(2);
    expect(parsed.frames[0].pose).toEqual([...STAND_POSE]);
    expect(parsed.frames[0].duration).toBe(500);
    expect(parsed.frames[1].pose[0]).toBe(STAND_POSE[0] - 10);
  });

  it('parses the real official 立正 .rob file', () => {
    const bytes = fs.readFileSync(path.join(ROB_SAMPLES, '0号立正.rob'));
    const parsed = parseRobFile(bytes);
    expect(parsed.magic).toBe('ACT-40');
    expect(parsed.frameCount).toBe(1);
    expect(parsed.frames[0].duration).toBe(1200);
    expect(parsed.frames[0].pose).toEqual([...STAND_POSE]);
  });

  it('decrypts the four official EYPT samples and re-encrypts byte-for-byte', () => {
    const files = fs.readdirSync(ROB_SAMPLES)
      .filter((name) => name.endsWith('.rob'))
      .filter((name) => fs.readFileSync(path.join(ROB_SAMPLES, name)).toString('ascii', 8, 12) === 'EYPT');
    expect(files).toHaveLength(4);
    for (const name of files) {
      const original = fs.readFileSync(path.join(ROB_SAMPLES, name));
      const plain = decryptActionBytes(new Uint8Array(original));
      expect(Buffer.from(plain).toString('ascii', 8, 12)).toBe('\0\0\0\0');
      expect(parseRobFile(plain).frameCount).toBeGreaterThan(0);
      expect(Buffer.from(encryptActionBytes(plain))).toEqual(original);
    }
  });

  it('samples poses on the pure timeline using .rob target-duration semantics', () => {
    const poseA = STAND_POSE;
    const poseB = STAND_POSE.map((v) => v + 100);
    const frames = [
      { duration: 500, pose: poseA },
      { duration: 100, pose: poseA }, // 100 ms hold (like #7 f16 before stand-up)
      { duration: 1000, pose: poseB }, // 1000 ms transition poseA -> poseB
    ];
    // Frame 0 holds poseA when no initialPose is given, frame 1 holds poseA,
    // and frame 2 smoothly interpolates poseA -> poseB over its own 1000 ms.
    expect(samplePoseAtTime(frames, 0)[0]).toBe(poseA[0]);
    expect(samplePoseAtTime(frames, 0.55)[0]).toBe(poseA[0]);
    expect(samplePoseAtTime(frames, 0.6)[0]).toBe(poseA[0]);
    expect(samplePoseAtTime(frames, 1.1)[0]).toBeCloseTo(poseA[0] + 50, 6);
    expect(samplePoseAtTime(frames, 1.6)[0]).toBe(poseB[0]);

    // Non-looping timeline stays at poseB at the end (no premature wrap to frame 0).
    const timeline = new PoseTimeline(frames, { loop: false, speed: 1 });
    expect(timeline.durationSeconds).toBeCloseTo(1.6, 6);
    timeline.update(0.8);
    expect(timeline.progress).toBeCloseTo(0.5, 6);
    expect(timeline.currentFrameIndex).toBe(2);
    expect(timeline.sample()[0]).toBeCloseTo(poseA[0] + 20, 6);
    timeline.setProgress(1);
    expect(timeline.finished).toBe(true);
    expect(timeline.sample()[0]).toBe(poseB[0]);
    timeline.setTime(-5);
    expect(timeline.time).toBe(0);

    // Looping timeline transitions smoothly from last frame -> frame 0 on wrap.
    const looping = new PoseTimeline(frames, { loop: true, speed: 1 });
    looping.update(1.6 + 0.25); // halfway into frame 0 on cycle 2
    expect(looping.sample()[0]).toBeCloseTo(poseA[0] + 50, 6);
  });
});
