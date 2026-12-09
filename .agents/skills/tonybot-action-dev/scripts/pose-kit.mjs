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
 *  - hip_roll (Z):  positive = abduct left leg outward (+X) / adduct right leg;
 *                   negative = abduct right leg outward (-X) / adduct left leg.
 *  - ankle_roll(Z): positive = tilt shins & body toward robot-left (+X, over left foot);
 *                   negative = tilt shins & body toward robot-right (-X, over right foot).
 *                   Hardware note: medial lean stops around ±15° on support foot, while
 *                   swing-foot push-off supination reaches ±34°..38°.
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

/**
 * Verified aluminum-bracket hardware envelope learned from 86 official plain
 * Tonybot actions (2,960 frames) via tools/python/rob_safety.py.
 * Staying inside `min..max` and `maxDelta` avoids real bracket collisions and
 * guarantees 0 joint-range / 0 delta errors in rob_safety.py.
 */
export const HARDWARE_ENVELOPE = Object.freeze({
  min:      [436,  32,   0, 125, 375, 125, 125,    0, 342, 220,   55, 141, 249,  33, 115,    0],
  max:      [642, 780, 955, 857, 750, 1000, 884, 1000, 563, 955, 1000, 875, 624, 875, 875, 1000],
  maxDelta: [124, 370, 630, 645, 250, 750, 732,  871, 158, 361,  576, 646, 251, 750, 706,  871],
});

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
export function motorDegToRaw(joint, motorDeg, { clampHardware = false } = {}) {
  const s = BY_JOINT[joint];
  if (!s) throw new Error(`Unknown joint: ${joint}`);
  const [minRad, maxRad] = LIMITS_BY_JOINT[joint];
  const minDeg = (minRad * 180) / Math.PI;
  const maxDeg = (maxRad * 180) / Math.PI;
  const clampedDeg = Math.max(minDeg, Math.min(maxDeg, motorDeg));
  const semanticDeg = clampedDeg * s.vis;
  let raw = Math.round(s.neutral + (semanticDeg / SERVO_RANGE_DEG) * 1000 * s.dir);
  raw = Math.max(0, Math.min(1000, raw));
  if (clampHardware) {
    raw = Math.max(HARDWARE_ENVELOPE.min[s.ch], Math.min(HARDWARE_ENVELOPE.max[s.ch], raw));
  }
  return raw;
}

/** Read current physical/visual angle (motorDeg) of a joint from a pose. */
export function rawToMotorDeg(joint, raw) {
  const s = BY_JOINT[joint];
  if (!s) throw new Error(`Unknown joint: ${joint}`);
  return (((raw - s.neutral) * s.dir) / 1000) * SERVO_RANGE_DEG * s.vis;
}

/** Clamp every channel of a 16-channel pose to the verified hardware envelope. */
export function clampPoseToHardware(pose) {
  return pose.map((v, ch) =>
    Math.max(HARDWARE_ENVELOPE.min[ch], Math.min(HARDWARE_ENVELOPE.max[ch], Math.round(v))),
  );
}

/**
 * Audit a frame array against HARDWARE_ENVELOPE (channel range + per-frame delta).
 * Returns `{ ok, rangeViolations, deltaViolations }`.
 */
export function checkHardwareEnvelope(frames) {
  const rangeViolations = [];
  const deltaViolations = [];
  for (let i = 0; i < frames.length; i++) {
    const pose = frames[i].pose;
    for (let ch = 0; ch < 16; ch++) {
      const v = pose[ch];
      if (v < HARDWARE_ENVELOPE.min[ch] || v > HARDWARE_ENVELOPE.max[ch]) {
        rangeViolations.push({
          frame: i, ch, id: ch + 1, joint: SERVOS[ch].joint, value: v,
          min: HARDWARE_ENVELOPE.min[ch], max: HARDWARE_ENVELOPE.max[ch],
        });
      }
      if (i > 0) {
        const d = Math.abs(v - frames[i - 1].pose[ch]);
        if (d > HARDWARE_ENVELOPE.maxDelta[ch]) {
          deltaViolations.push({
            frame: i, ch, id: ch + 1, joint: SERVOS[ch].joint, delta: d,
            maxDelta: HARDWARE_ENVELOPE.maxDelta[ch],
          });
        }
      }
    }
  }
  return {
    ok: rangeViolations.length === 0 && deltaViolations.length === 0,
    rangeViolations,
    deltaViolations,
  };
}

/** Set one joint angle (motorDeg) on a cloned pose. */
export function setJointDeg(pose, joint, motorDeg, opts) {
  const next = [...pose];
  const s = BY_JOINT[joint];
  if (!s) throw new Error(`Unknown joint: ${joint}`);
  next[s.ch] = motorDegToRaw(joint, motorDeg, opts);
  return next;
}

/** Build a pose by applying a map of `{ jointName: motorDeg }` onto a base pose (default STAND_POSE). */
export function poseFromAngles(angleMap, basePose = standPose(), opts) {
  let out = [...basePose];
  for (const [joint, deg] of Object.entries(angleMap)) {
    out = setJointDeg(out, joint, deg, opts);
  }
  return out;
}

/**
 * Exact left/right mirror of any 16-channel pose.
 * X-axis joints swap directly with same motorDeg; Z-axis joints swap with negated motorDeg.
 */
export function mirrorPose(pose, { clampHardware = false } = {}) {
  const out = new Array(16);
  for (const s of SERVOS) {
    const partner = SERVOS[s.mirrorCh];
    const partnerDeg = rawToMotorDeg(partner.joint, pose[partner.ch]);
    const mirroredDeg = s.axis === 'x' ? partnerDeg : -partnerDeg;
    out[s.ch] = motorDegToRaw(s.joint, mirroredDeg, { clampHardware });
  }
  return out;
}

/**
 * Set left, right, or both arms using intuitive anatomical angles (degrees):
 *  - pitchDeg:  0 = down at side, -90 = straight forward, -180 = straight overhead, +45 = behind back
 *  - abductDeg: 0 = against body, +90 = straight out to side (auto-mirrored for left/right!)
 *  - bendDeg:   0 = straight elbow, +90 = forearm bent inward toward chest (auto-mirrored!)
 */
export function setArm(pose, side, { pitchDeg, abductDeg, bendDeg } = {}, opts) {
  let out = [...pose];
  const sides = side === 'both' ? ['left', 'right'] : [side];
  for (const s of sides) {
    const p = s === 'left' ? 'l' : 'r';
    const signZ = s === 'left' ? 1 : -1;
    if (pitchDeg !== undefined) out = setJointDeg(out, `${p}_shoulder_pitch`, pitchDeg, opts);
    if (abductDeg !== undefined) out = setJointDeg(out, `${p}_shoulder_roll`, signZ * abductDeg, opts);
    if (bendDeg !== undefined) out = setJointDeg(out, `${p}_elbow`, -signZ * bendDeg, opts);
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
 * Biomechanical lateral weight transfer onto the chosen support foot ('left' | 'right').
 *
 * Key Tonybot hardware physics (verified against #17 & Rapier3D):
 *  - The support foot's medial ankle roll is capped near ~14.5° by the real aluminum
 *    ankle bracket (`l_ankle_roll <= +15.1°`, `r_ankle_roll >= -15.4°`).
 *  - Using a LARGER push-off ankle roll on the swing foot (`pushOffDeg ≈ 24..28°`)
 *    actively pushes the pelvis sideways over the support sole while keeping the
 *    support sole 100% flat on the ground!
 *  - Keeping `supportHipRollDeg` small (`0..-4°`, `torsoCounterRatio ≈ 0..0.2`) lets
 *    the torso mass translate cleanly over the support sole center.
 *
 * Options:
 *  - supportAnkleRollDeg: medial roll on support ankle (default 13.5°, safe inside ±15°)
 *  - pushOffDeg:          swing ankle push-off roll toward support foot (default 26°)
 *  - torsoCounterRatio:   0 = torso leans with support leg (max CoM shift), 1 = vertical
 *  - squatDeg:            knee angle during transfer (-47° = straight leg, 0° = STAND_POSE)
 *  - torsoPitchDeg:       optional fore/aft lean (+ = forward)
 *  - ankleTrimDeg:        optional ankle fore/aft trim (+ = CoM backward)
 */
export function shiftWeightToFoot(pose, supportFoot, {
  supportAnkleRollDeg = 13.5,
  shiftDeg, // backwards-compatible alias for supportAnkleRollDeg
  pushOffDeg = 26.0,
  torsoCounterRatio = 0.0,
  squatDeg = -47.0,
  torsoPitchDeg = 0,
  ankleTrimDeg = 0,
  clampHardware = true,
} = {}) {
  const dir = supportFoot === 'left' ? 1 : -1;
  const supAR = shiftDeg ?? supportAnkleRollDeg;
  const supPrefix = supportFoot === 'left' ? 'l' : 'r';
  const swgPrefix = supportFoot === 'left' ? 'r' : 'l';

  // Straight-leg calibration: at squatDeg = -47, hip = +22.6, ankle = +26.9 matches #104
  const isStraight = Math.abs(squatDeg - (-47)) < 1;
  const baseKnee = squatDeg;
  const baseAnkle = isStraight ? 26.9 : -0.5 * squatDeg;
  const baseHip = isStraight ? 22.6 : -0.5 * squatDeg;

  const ankle = baseAnkle + ankleTrimDeg;
  const hip = baseHip - torsoPitchDeg - ankleTrimDeg;
  const hipRoll = -dir * supAR * torsoCounterRatio;

  return poseFromAngles({
    [`${supPrefix}_hip_pitch`]: hip,
    [`${supPrefix}_knee`]: baseKnee,
    [`${supPrefix}_ankle`]: ankle,
    [`${supPrefix}_ankle_roll`]: dir * supAR,
    [`${supPrefix}_hip_roll`]: hipRoll,

    [`${swgPrefix}_hip_pitch`]: hip,
    [`${swgPrefix}_knee`]: baseKnee,
    [`${swgPrefix}_ankle`]: ankle,
    [`${swgPrefix}_ankle_roll`]: dir * pushOffDeg,
    [`${swgPrefix}_hip_roll`]: hipRoll,
  }, pose, { clampHardware });
}

/**
 * Lift the swing leg ('left' | 'right') while leaving the support leg untouched.
 *  - hipPitchDeg:  negative lifts thigh forward (e.g. -35..-62°); positive extends backward (+35..+50°)
 *  - kneeDeg:      positive bends knee (e.g. +30..+85°); negative straightens knee (-47°)
 *  - ankleDeg:     ankle pitch of lifted foot
 *  - abductDeg:    positive swings lifted leg outward away from midline (up to +55°)
 *  - ankleRollDeg: optional roll of the lifted foot (default 0° = neutral)
 */
export function liftLeg(pose, leg, {
  hipPitchDeg = -35,
  kneeDeg = 45,
  ankleDeg = 0,
  abductDeg = 0,
  ankleRollDeg = 0,
  clampHardware = true,
} = {}) {
  const p = leg === 'left' ? 'l' : 'r';
  const signAbduct = leg === 'left' ? 1 : -1;
  let out = [...pose];
  out = setJointDeg(out, `${p}_hip_pitch`, hipPitchDeg, { clampHardware });
  out = setJointDeg(out, `${p}_knee`, kneeDeg, { clampHardware });
  out = setJointDeg(out, `${p}_ankle`, ankleDeg, { clampHardware });
  out = setJointDeg(out, `${p}_ankle_roll`, signAbduct * ankleRollDeg, { clampHardware });
  if (abductDeg !== 0) {
    out = setJointDeg(out, `${p}_hip_roll`, signAbduct * abductDeg, { clampHardware });
  }
  return out;
}

/**
 * Unified declarative single-leg balance pose builder.
 * Builds a complete 16-DOF pose on `supportFoot` ('left' | 'right') with
 * automatic left/right sign handling for support leg, swing leg, and both arms.
 *
 * Arms are specified in functional roles (`supportArm` = arm on support-foot side,
 * `swingArm` = arm on lifted-leg side) using `{ pitchDeg, abductDeg, bendDeg }`.
 */
export function singleLegPose({
  supportFoot = 'left',
  // Support leg parameters
  supportAnkleRollDeg = 13.5,
  supportHipRollDeg = 0,
  supportSquatDeg = -47.0,
  torsoPitchDeg = 0,
  supportAnkleTrimDeg = 0,
  // Swing leg parameters (in anatomical direction: abductDeg > 0 = outward)
  swing = {},
  // Arms by functional role
  supportArm = {},
  swingArm = {},
  basePose = standPose(),
  clampHardware = true,
} = {}) {
  const swingFoot = supportFoot === 'left' ? 'right' : 'left';
  const dir = supportFoot === 'left' ? 1 : -1;
  const supP = supportFoot === 'left' ? 'l' : 'r';

  const isStraight = Math.abs(supportSquatDeg - (-47)) < 1;
  const baseAnkle = isStraight ? 26.9 : -0.5 * supportSquatDeg;
  const baseHip = isStraight ? 22.6 : -0.5 * supportSquatDeg;

  const supAnkle = baseAnkle + supportAnkleTrimDeg;
  const supHip = baseHip - torsoPitchDeg - supportAnkleTrimDeg;

  let out = poseFromAngles({
    [`${supP}_hip_pitch`]: supHip,
    [`${supP}_knee`]: supportSquatDeg,
    [`${supP}_ankle`]: supAnkle,
    [`${supP}_ankle_roll`]: dir * supportAnkleRollDeg,
    [`${supP}_hip_roll`]: -dir * supportHipRollDeg,
  }, basePose, { clampHardware });

  out = liftLeg(out, swingFoot, {
    hipPitchDeg: swing.hipPitchDeg ?? -25,
    kneeDeg: swing.kneeDeg ?? 50,
    ankleDeg: swing.ankleDeg ?? -15,
    abductDeg: swing.abductDeg ?? 6,
    ankleRollDeg: swing.ankleRollDeg ?? 0,
    clampHardware,
  });

  if (Object.keys(supportArm).length) {
    out = setArm(out, supportFoot, supportArm, { clampHardware });
  }
  if (Object.keys(swingArm).length) {
    out = setArm(out, swingFoot, swingArm, { clampHardware });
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

/**
 * Append a transition from the last frame in `frames` to `targetPose`,
 * automatically splitting into sub-steps if any channel would exceed
 * `HARDWARE_ENVELOPE.maxDelta` and sizing durations with `autoDuration`.
 */
export function appendTransition(frames, targetPose, {
  duration,
  safetyFactor = 1.8,
  minMs = 300,
  maxMs = 1400,
  clampHardware = true,
} = {}) {
  const to = clampHardware ? clampPoseToHardware(targetPose) : targetPose.map((v) => Math.round(v));
  const from = frames.length ? frames[frames.length - 1].pose : standPose();

  // Check if any channel exceeds hardware maxDelta; if so, split cleanly
  let splits = 1;
  for (let ch = 0; ch < 16; ch++) {
    const d = Math.abs(to[ch] - from[ch]);
    if (d > HARDWARE_ENVELOPE.maxDelta[ch]) {
      splits = Math.max(splits, Math.ceil(d / (HARDWARE_ENVELOPE.maxDelta[ch] * 0.92)));
    }
  }

  let prev = from;
  for (let s = 1; s <= splits; s++) {
    const pose = s === splits ? to : blendPose(from, to, s / splits);
    const stepDur = duration !== undefined
      ? Math.max(minMs, Math.round(duration / splits))
      : autoDuration(prev, pose, { safetyFactor, minMs, maxMs });
    frames.push({ duration: stepDur, pose });
    prev = pose;
  }
  return frames;
}

/** Append a static hold frame repeating the last pose for `duration` ms. */
export function appendHold(frames, duration = 600) {
  if (!frames.length) throw new Error('appendHold requires at least one existing frame');
  frames.push({ duration: Math.round(duration), pose: [...frames[frames.length - 1].pose] });
  return frames;
}

/**
 * Soft mechanical end-stop margin (raw counts away from 0 and 1000).
 * Staying inside [25, 975] prevents slamming LX-824HV servos against physical
 * gear stops under load.
 */
export const GENTLE_SOFT_MARGIN = 25;

/**
 * Clamp a pose to both HARDWARE_ENVELOPE and soft end-stop margins [margin, 1000-margin]
 * so servos never bang into physical 0 / 1000 end-stops.
 */
export function clampPoseGentle(pose, { margin = GENTLE_SOFT_MARGIN } = {}) {
  return pose.map((v, ch) => {
    const lo = Math.max(HARDWARE_ENVELOPE.min[ch], margin);
    const hi = Math.min(HARDWARE_ENVELOPE.max[ch], 1000 - margin);
    return Math.max(lo, Math.min(hi, Math.round(v)));
  });
}

/**
 * Append a smooth cosine S-curve eased transition (`0.5 - 0.5 * cos(π * t)`)
 * from the last frame to `targetPose`.
 *
 * Compared to a single linear frame, splitting medium/large moves into 2–3
 * cosine-eased micro-segments eliminates start/stop acceleration jerks, keeps
 * real servos quiet and cool, and looks visibly more organic/human-like.
 */
export function appendEasedTransition(frames, targetPose, {
  duration,
  steps,
  safetyFactor = 2.4,
  minStepMs = 140,
  maxMs = 1800,
  softMargin = GENTLE_SOFT_MARGIN,
  clampHardware = true,
} = {}) {
  const to = clampHardware
    ? clampPoseGentle(targetPose, { margin: softMargin })
    : targetPose.map((v) => Math.round(v));
  const from = frames.length ? frames[frames.length - 1].pose : standPose();

  let maxDelta = 0;
  let l1 = 0;
  for (let ch = 0; ch < 16; ch++) {
    const d = Math.abs(to[ch] - from[ch]);
    if (d > maxDelta) maxDelta = d;
    l1 += d;
  }
  if (maxDelta === 0) return frames;

  const autoSteps = steps ?? (maxDelta >= 180 || l1 >= 800 ? 3 : maxDelta >= 85 ? 2 : 1);
  let splits = Math.max(1, autoSteps);
  for (let ch = 0; ch < 16; ch++) {
    const d = Math.abs(to[ch] - from[ch]);
    const cap = HARDWARE_ENVELOPE.maxDelta[ch] * 0.7;
    if (d > cap) splits = Math.max(splits, Math.ceil(d / cap));
  }

  const totalDur = duration !== undefined
    ? Math.max(minStepMs * splits, Math.round(duration))
    : Math.max(
        minStepMs * splits,
        autoDuration(from, to, { safetyFactor, minMs: minStepMs * splits, maxMs }),
      );

  const weights = [];
  let prevK = 0;
  for (let s = 1; s <= splits; s++) {
    const t = s / splits;
    const k = 0.5 - 0.5 * Math.cos(Math.PI * t);
    weights.push({ k, frac: Math.max(0.18, k - prevK) });
    prevK = k;
  }
  const weightSum = weights.reduce((acc, w) => acc + w.frac, 0);

  let prevPose = from;
  for (let i = 0; i < splits; i++) {
    const pose = i === splits - 1 ? to : blendPose(from, to, weights[i].k);
    const rawStepMs = Math.round((totalDur * weights[i].frac) / weightSum / 20) * 20;
    const minRateDur = autoDuration(prevPose, pose, {
      safetyFactor: Math.max(1.7, safetyFactor * 0.75),
      minMs: minStepMs,
      maxMs,
    });
    frames.push({ duration: Math.max(minStepMs, rawStepMs, minRateDur), pose });
    prevPose = pose;
  }
  return frames;
}

/**
 * Static "gentle & clever" motion audit before simulation.
 * Verifies low servo speed (<= 65% rated), soft end-stop margin, low L1 shock,
 * and zero inverted head/neck somersault launch signatures.
 */
export function auditGentleMotion(frames, {
  maxRateRatio = 0.65,
  maxFrameL1 = 1650,
  endstopMargin = 20,
} = {}) {
  const issues = [];
  let peakRateRatio = 0;
  let peakL1 = 0;
  const endstopHits = [];
  const base = standPose();

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const p = f.pose;
    const prev = i === 0 ? base : frames[i - 1].pose;
    let l1 = 0;
    for (let ch = 0; ch < 16; ch++) {
      const v = p[ch];
      if (v <= endstopMargin || v >= 1000 - endstopMargin) {
        endstopHits.push({ frame: i, id: ch + 1, joint: SERVOS[ch].joint, value: v });
      }
      const d = Math.abs(v - prev[ch]);
      l1 += d;
      const rateLimit = SERVOS[ch].group.includes('arm') ? 1.74 : 1.24;
      const ratio = f.duration > 0 ? (d / f.duration) / rateLimit : 99;
      if (ratio > peakRateRatio) peakRateRatio = ratio;
      if (ratio > maxRateRatio) {
        issues.push(
          `f${i} ID${ch + 1}(${SERVOS[ch].joint}): speed ratio ${(ratio * 100).toFixed(0)}% > ${(maxRateRatio * 100).toFixed(0)}% gentle budget`,
        );
      }
    }
    if (l1 > peakL1) peakL1 = l1;
    if (l1 > maxFrameL1) {
      issues.push(`f${i}: frame L1 delta ${l1} > gentle budget ${maxFrameL1}`);
    }
    if (p[7] <= 80 && p[15] >= 920 && p[3] >= 780 && p[11] <= 220) {
      issues.push(`f${i}: HEAD_NECK_INVERSION_HAZARD (overhead push + forward pike)`);
    }
  }
  if (endstopHits.length > 0) {
    issues.push(
      `end-stop hits (${endstopHits.length}): ${endstopHits.slice(0, 4).map((e) => `f${e.frame}:ID${e.id}=${e.value}`).join(', ')}`,
    );
  }
  return {
    ok: issues.length === 0,
    peakRateRatio: Number(peakRateRatio.toFixed(2)),
    peakL1,
    endstopHits,
    issues,
  };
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
