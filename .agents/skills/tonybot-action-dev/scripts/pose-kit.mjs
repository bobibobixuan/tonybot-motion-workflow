/**
 * Parametric kinematic synthesis helpers for developing brand-new original
 * Tonybot 16-DOF actions from scratch (without copying old .rob clips).
 *
 * All angles passed to helpers are in physical/visual degrees (`motorDeg`)
 * matching `packages/tonybot-sim/src/config.ts` and `data/physics.json`.
 *
 * Sign conventions (motorDeg around joint axis in robot frame +X left, +Y up, +Z front):
 *  - hip_pitch (X): negative = flex hip (thigh forward / torso bow forward);
 *                   positive = extend hip (+22.6° straightens STAND_POSE pre-bend).
 *  - knee (X):      positive = bend knee deeper (squat);
 *                   negative = straighten leg (-47° straightens STAND_POSE pre-bend).
 *  - ankle (X):     negative = dorsiflex (shin tilts forward / squat);
 *                   positive = plantarflex (+26.9° aligns with straight leg).
 *  - hip_roll (Z):  positive = tilt body/leg right-side up (lateral shift left when coupled with ankle_roll).
 *  - ankle_roll(Z): positive = tilt shin/body toward robot-left (+X) over left foot.
 *  - shoulder_pitch (X): negative = raise arm forward & overhead (-90° horizontal forward, -180° straight up);
 *                        positive = swing arm backward behind torso.
 *  - l_shoulder_roll (Z): positive = abduct left arm outward (+X); negative = adduct inward.
 *  - r_shoulder_roll (Z): negative = abduct right arm outward (-X); positive = adduct inward.
 *  - l_elbow (Z):   negative = bend left forearm inward toward chest; positive = extend outward.
 *  - r_elbow (Z):   positive = bend right forearm inward toward chest; negative = extend outward.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PHYSICS_JSON_PATH = path.resolve(SCRIPT_DIR, '../../../../packages/tonybot-sim/data/physics.json');
const physicsJson = JSON.parse(fs.readFileSync(PHYSICS_JSON_PATH, 'utf8'));

export const SERVO_RANGE_DEG = 240;

const LIMITS_BY_JOINT = Object.fromEntries(
  physicsJson.joints.map((j) => [j.joint, j.limitsRad]),
);

/** Locked 16-channel layout matching packages/tonybot-sim/src/config.ts. */
export const SERVOS = Object.freeze([
  { id: 1,  ch: 0,  joint: 'r_ankle_roll',     axis: 'z', neutral: 500, dir:  1, vis:  1, group: 'r_leg', mirrorCh: 8  },
  { id: 2,  ch: 1,  joint: 'r_ankle',          axis: 'x', neutral: 387, dir: -1, vis: -1, group: 'r_leg', mirrorCh: 9  },
  { id: 3,  ch: 2,  joint: 'r_knee',           axis: 'x', neutral: 500, dir: -1, vis: -1, group: 'r_leg', mirrorCh: 10 },
  { id: 4,  ch: 3,  joint: 'r_hip_pitch',      axis: 'x', neutral: 593, dir:  1, vis: -1, group: 'r_leg', mirrorCh: 11 },
  { id: 5,  ch: 4,  joint: 'r_hip_roll',       axis: 'z', neutral: 500, dir:  1, vis: -1, group: 'r_leg', mirrorCh: 12 },
  { id: 6,  ch: 5,  joint: 'l_elbow',          axis: 'z', neutral: 575, dir:  1, vis: -1, group: 'l_arm', mirrorCh: 13 },
  { id: 7,  ch: 6,  joint: 'l_shoulder_roll',  axis: 'z', neutral: 800, dir: -1, vis:  1, group: 'l_arm', mirrorCh: 14 },
  { id: 8,  ch: 7,  joint: 'l_shoulder_pitch', axis: 'x', neutral: 724, dir: -1, vis: -1, group: 'l_arm', mirrorCh: 15 },
  { id: 9,  ch: 8,  joint: 'l_ankle_roll',     axis: 'z', neutral: 500, dir:  1, vis:  1, group: 'l_leg', mirrorCh: 0  },
  { id: 10, ch: 9,  joint: 'l_ankle',          axis: 'x', neutral: 612, dir:  1, vis: -1, group: 'l_leg', mirrorCh: 1  },
  { id: 11, ch: 10, joint: 'l_knee',           axis: 'x', neutral: 500, dir:  1, vis: -1, group: 'l_leg', mirrorCh: 2  },
  { id: 12, ch: 11, joint: 'l_hip_pitch',      axis: 'x', neutral: 406, dir: -1, vis: -1, group: 'l_leg', mirrorCh: 3  },
  { id: 13, ch: 12, joint: 'l_hip_roll',       axis: 'z', neutral: 500, dir:  1, vis: -1, group: 'l_leg', mirrorCh: 4  },
  { id: 14, ch: 13, joint: 'r_elbow',          axis: 'z', neutral: 425, dir: -1, vis:  1, group: 'r_arm', mirrorCh: 5  },
  { id: 15, ch: 14, joint: 'r_shoulder_roll',  axis: 'z', neutral: 200, dir:  1, vis: -1, group: 'r_arm', mirrorCh: 6  },
  { id: 16, ch: 15, joint: 'r_shoulder_pitch', axis: 'x', neutral: 275, dir:  1, vis: -1, group: 'r_arm', mirrorCh: 7  },
]);

const BY_JOINT = Object.fromEntries(SERVOS.map((s) => [s.joint, s]));

/** Return a mutable copy of official STAND_POSE (all motor angles = 0°). */
export function standPose() {
  return SERVOS.map((s) => s.neutral);
}

/** Return a straight-leg upright pose (matches official #104 calibration). */
export function straightStandPose() {
  return poseFromAngles({
    r_hip_pitch: 22.6, l_hip_pitch: 22.6,
    r_knee: -47.0,     l_knee: -47.0,
    r_ankle: 26.9,     l_ankle: 26.9,
  });
}

/** Convert a physical/visual angle (motorDeg) to a clamped raw 0..1000 servo count. */
export function motorDegToRaw(joint, motorDeg) {
  const s = BY_JOINT[joint];
  if (!s) throw new Error(`Unknown joint: ${joint}`);
  const [minRad, maxRad] = LIMITS_BY_JOINT[joint];
  const minDeg = (minRad * 180) / Math.PI;
  const maxDeg = (maxRad * 180) / Math.PI;
  const clampedDeg = Math.max(minDeg, Math.min(maxDeg, motorDeg));
  const semanticDeg = clampedDeg * s.vis;
  const raw = s.neutral + (semanticDeg / SERVO_RANGE_DEG) * 1000 * s.dir;
  return Math.max(0, Math.min(1000, Math.round(raw)));
}

/** Read current physical/visual angle (motorDeg) of a joint from a pose. */
export function rawToMotorDeg(joint, raw) {
  const s = BY_JOINT[joint];
  if (!s) throw new Error(`Unknown joint: ${joint}`);
  return (((raw - s.neutral) * s.dir) / 1000) * SERVO_RANGE_DEG * s.vis;
}

/** Set one joint angle (motorDeg) on a cloned pose. */
export function setJointDeg(pose, joint, motorDeg) {
  const next = [...pose];
  const s = BY_JOINT[joint];
  if (!s) throw new Error(`Unknown joint: ${joint}`);
  next[s.ch] = motorDegToRaw(joint, motorDeg);
  return next;
}

/** Build a pose by applying a map of `{ jointName: motorDeg }` onto a base pose (default STAND_POSE). */
export function poseFromAngles(angleMap, basePose = standPose()) {
  let out = [...basePose];
  for (const [joint, deg] of Object.entries(angleMap)) {
    out = setJointDeg(out, joint, deg);
  }
  return out;
}

/**
 * Exact left/right mirror of any 16-channel pose.
 * X-axis joints swap directly with same motorDeg; Z-axis joints swap with negated motorDeg.
 */
export function mirrorPose(pose) {
  const out = new Array(16);
  for (const s of SERVOS) {
    const partner = SERVOS[s.mirrorCh];
    const partnerDeg = rawToMotorDeg(partner.joint, pose[partner.ch]);
    const mirroredDeg = s.axis === 'x' ? partnerDeg : -partnerDeg;
    out[s.ch] = motorDegToRaw(s.joint, mirroredDeg);
  }
  return out;
}

/**
 * Set left, right, or both arms using intuitive anatomical angles (degrees):
 *  - pitchDeg:  0 = down at side, -90 = straight forward, -180 = straight overhead, +45 = behind back
 *  - abductDeg: 0 = against body, +90 = straight out to side (auto-mirrored for left/right!)
 *  - bendDeg:   0 = straight elbow, +90 = forearm bent inward toward chest (auto-mirrored!)
 */
export function setArm(pose, side, { pitchDeg, abductDeg, bendDeg } = {}) {
  let out = [...pose];
  const sides = side === 'both' ? ['left', 'right'] : [side];
  for (const s of sides) {
    const p = s === 'left' ? 'l' : 'r';
    const signZ = s === 'left' ? 1 : -1;
    if (pitchDeg !== undefined) out = setJointDeg(out, `${p}_shoulder_pitch`, pitchDeg);
    if (abductDeg !== undefined) out = setJointDeg(out, `${p}_shoulder_roll`, signZ * abductDeg);
    if (bendDeg !== undefined) out = setJointDeg(out, `${p}_elbow`, -signZ * bendDeg);
  }
  return out;
}

/**
 * Closed-chain flat-foot squat + bow + lateral shift solver.
 * Keeps both foot soles parallel to the floor (`Δhip + Δknee + Δankle = torsoPitchDeg`):
 *  - squatDeg:      >= 0 bends knees deeper (e.g. 30..65°); negative straightens legs (-47° max)
 *  - torsoPitchDeg: > 0 leans torso forward (bow); < 0 leans slightly back
 *  - ankleTrimDeg:  fine CoM fore/aft trim (positive tilts shin back / shifts CoM slightly back)
 *  - shiftLeftDeg:  > 0 shifts CoM toward robot-left (+X) via parallel-bar ankle_roll + hip_roll
 */
export function squatAndLean(pose, {
  squatDeg = 0,
  torsoPitchDeg = 0,
  ankleTrimDeg = 0,
  shiftLeftDeg = 0,
} = {}) {
  const knee = squatDeg;
  const ankle = -0.5 * squatDeg + ankleTrimDeg;
  const hip = -0.5 * squatDeg - torsoPitchDeg - ankleTrimDeg;
  return poseFromAngles({
    r_hip_pitch: hip,        l_hip_pitch: hip,
    r_knee: knee,            l_knee: knee,
    r_ankle: ankle,          l_ankle: ankle,
    r_ankle_roll: shiftLeftDeg,  l_ankle_roll: shiftLeftDeg,
    r_hip_roll: -shiftLeftDeg,   l_hip_roll: -shiftLeftDeg,
  }, pose);
}

/**
 * Lateral weight transfer onto the chosen support foot ('left' | 'right').
 * Uses ankle_roll (ID1/ID9) to lean the legs over the support sole and partial
 * hip_roll counter-rotation (`torsoCounterRatio`, default 0.35) so the upper
 * body translates far enough sideways to bring CoM cleanly inside one foot.
 *  - shiftDeg:          ankle_roll shift toward support foot (typical 12..20°)
 *  - torsoCounterRatio: 0 = torso leans with leg (max CoM shift), 1 = torso stays vertical
 *  - squatDeg:          optional knee bend during transfer (negative straightens leg, e.g. -25°)
 */
export function shiftWeightToFoot(pose, supportFoot, {
  shiftDeg = 15,
  torsoCounterRatio = 0.35,
  squatDeg = -20,
} = {}) {
  const dir = supportFoot === 'left' ? 1 : -1;
  const knee = squatDeg;
  const ankle = -0.5 * squatDeg;
  const hip = -0.5 * squatDeg;
  const hipRoll = -dir * shiftDeg * torsoCounterRatio;
  return poseFromAngles({
    r_hip_pitch: hip,        l_hip_pitch: hip,
    r_knee: knee,            l_knee: knee,
    r_ankle: ankle,          l_ankle: ankle,
    r_ankle_roll: dir * shiftDeg, l_ankle_roll: dir * shiftDeg,
    r_hip_roll: hipRoll,          l_hip_roll: hipRoll,
  }, pose);
}

/**
 * Lift the swing leg ('left' | 'right') while leaving the support leg untouched.
 *  - hipPitchDeg: negative lifts thigh forward (e.g. -35..-70°)
 *  - kneeDeg:     positive bends knee (e.g. +30..+80°); negative extends kick (-45°)
 *  - ankleDeg:    ankle pitch of lifted foot
 *  - abductDeg:   positive swings lifted leg outward away from midline
 */
export function liftLeg(pose, leg, {
  hipPitchDeg = -35,
  kneeDeg = 45,
  ankleDeg = 0,
  abductDeg = 0,
} = {}) {
  const p = leg === 'left' ? 'l' : 'r';
  const signAbduct = leg === 'left' ? 1 : -1;
  let out = [...pose];
  out = setJointDeg(out, `${p}_hip_pitch`, hipPitchDeg);
  out = setJointDeg(out, `${p}_knee`, kneeDeg);
  out = setJointDeg(out, `${p}_ankle`, ankleDeg);
  if (abductDeg !== 0) {
    const curRoll = rawToMotorDeg(`${p}_hip_roll`, out[BY_JOINT[`${p}_hip_roll`].ch]);
    out = setJointDeg(out, `${p}_hip_roll`, curRoll + signAbduct * abductDeg);
  }
  return out;
}

/** Linearly blend two poses with t in [0, 1]. */
export function blendPose(fromPose, toPose, t) {
  const k = Math.max(0, Math.min(1, t));
  return fromPose.map((v, i) => Math.round(v + (toPose[i] - v) * k));
}

/**
 * Compute a physically safe transition duration (ms) between two poses based on
 * LX-824HV speed limits (1.24 counts/ms legs, 1.74 counts/ms arms).
 */
export function autoDuration(fromPose, toPose, {
  safetyFactor = 1.6,
  minMs = 200,
  maxMs = 1500,
} = {}) {
  let neededMs = 0;
  for (const s of SERVOS) {
    const delta = Math.abs(toPose[s.ch] - fromPose[s.ch]);
    const rate = s.group.includes('arm') ? 1.74 : 1.24;
    neededMs = Math.max(neededMs, (delta / rate) * safetyFactor);
  }
  const rounded = Math.ceil(neededMs / 20) * 20;
  return Math.max(minMs, Math.min(maxMs, rounded));
}

/** Write an action JSON spec ready for sim-action.mjs. */
export function writeActionJson(outPath, { name, mode = 'upright', frames }) {
  const resolved = path.resolve(outPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const payload = {
    name,
    mode,
    frame_count: frames.length,
    total_duration: frames.reduce((s, f) => s + f.duration, 0),
    frames: frames.map((f, index) => ({
      index,
      duration: Math.round(f.duration),
      pose: f.pose.map((v) => Math.round(v)),
    })),
  };
  fs.writeFileSync(resolved, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return resolved;
}
