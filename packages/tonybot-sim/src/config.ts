import physicsJson from '../data/physics.json';
import type {
  AxisLetter,
  JointName,
  PhysicsConfig,
  Pose,
  ServoMeta,
} from './types.ts';

type ServoLayoutBase = Omit<ServoMeta, 'axis' | 'visualSign' | 'limitsRad'>;

/** Single source of truth for all 16 servo channels (pose_order_locked). */
const SERVO_LAYOUT_BASE: ServoLayoutBase[] = [
  { id: 1, channel: 0, joint: 'r_ankle_roll', labelZh: '右踝侧摆轴', labelEn: 'right ankle roll', axisType: 'roll_longitudinal', neutral: 500, direction: 1, testedChange: 'increase', testedMotionZh: '右脚掌左右侧倾，带动身体重心侧移', motionZh: '控制右踝左右侧摆，与右髋侧摆协同平移重心', group: 'r_leg', mirrorId: 9 },
  { id: 2, channel: 1, joint: 'r_ankle', labelZh: '右踝俯仰轴', labelEn: 'right ankle pitch', axisType: 'pitch_lateral', neutral: 387, direction: -1, testedChange: 'increase', testedMotionZh: '右踝前后角度改变', motionZh: '控制右脚掌前后倾斜，补偿身体前后重心', group: 'r_leg', mirrorId: 10 },
  { id: 3, channel: 2, joint: 'r_knee', labelZh: '右膝轴', labelEn: 'right knee', axisType: 'pitch_lateral', neutral: 500, direction: -1, testedChange: 'increase', testedMotionZh: '右膝弯曲', motionZh: '控制右膝弯曲和伸直', group: 'r_leg', mirrorId: 11 },
  { id: 4, channel: 3, joint: 'r_hip_pitch', labelZh: '右髋前后轴', labelEn: 'right hip pitch', axisType: 'pitch_lateral', neutral: 593, direction: 1, testedChange: 'increase', testedMotionZh: '右大腿向前抬', motionZh: '控制右大腿向前抬或向后摆', group: 'r_leg', mirrorId: 12 },
  { id: 5, channel: 4, joint: 'r_hip_roll', labelZh: '右髋侧摆轴', labelEn: 'right hip roll', axisType: 'roll_longitudinal', neutral: 500, direction: 1, testedChange: 'increase', testedMotionZh: '右腿侧向展开、身体侧倾', motionZh: '控制右腿向外展开、向内收回，以及身体侧倾', group: 'r_leg', mirrorId: 13 },
  { id: 6, channel: 5, joint: 'l_elbow', labelZh: '左肘轴', labelEn: 'left elbow', axisType: 'pitch_lateral', neutral: 575, direction: 1, testedChange: 'increase', testedMotionZh: '左肘弯曲', motionZh: '控制左小臂弯曲和伸直', group: 'l_arm', mirrorId: 14 },
  { id: 7, channel: 6, joint: 'l_shoulder_roll', labelZh: '左肩侧向轴', labelEn: 'left shoulder roll', axisType: 'roll_longitudinal', neutral: 800, direction: -1, testedChange: 'decrease', testedMotionZh: '左臂侧向展开', motionZh: '控制左臂侧向展开、向身体收回', group: 'l_arm', mirrorId: 15 },
  { id: 8, channel: 7, joint: 'l_shoulder_pitch', labelZh: '左肩根部旋转轴', labelEn: 'left shoulder root pitch', axisType: 'pitch_lateral', neutral: 724, direction: -1, testedChange: 'decrease', testedMotionZh: '左臂向前、向上旋转', motionZh: '控制整条左臂前后转动、上举和下放', group: 'l_arm', mirrorId: 16 },
  { id: 9, channel: 8, joint: 'l_ankle_roll', labelZh: '左踝侧摆轴', labelEn: 'left ankle roll', axisType: 'roll_longitudinal', neutral: 500, direction: 1, testedChange: 'decrease', testedMotionZh: '左脚掌左右侧倾，带动身体重心侧移', motionZh: '控制左踝左右侧摆，与左髋侧摆协同平移重心', group: 'l_leg', mirrorId: 1 },
  { id: 10, channel: 9, joint: 'l_ankle', labelZh: '左踝俯仰轴', labelEn: 'left ankle pitch', axisType: 'pitch_lateral', neutral: 612, direction: 1, testedChange: 'decrease', testedMotionZh: '左踝前后角度改变', motionZh: '控制左脚掌前后倾斜，补偿身体前后重心', group: 'l_leg', mirrorId: 2 },
  { id: 11, channel: 10, joint: 'l_knee', labelZh: '左膝轴', labelEn: 'left knee', axisType: 'pitch_lateral', neutral: 500, direction: 1, testedChange: 'decrease', testedMotionZh: '左膝弯曲', motionZh: '控制左膝弯曲和伸直', group: 'l_leg', mirrorId: 3 },
  { id: 12, channel: 11, joint: 'l_hip_pitch', labelZh: '左髋前后轴', labelEn: 'left hip pitch', axisType: 'pitch_lateral', neutral: 406, direction: -1, testedChange: 'decrease', testedMotionZh: '左大腿向前抬', motionZh: '控制左大腿向前抬或向后摆', group: 'l_leg', mirrorId: 4 },
  { id: 13, channel: 12, joint: 'l_hip_roll', labelZh: '左髋侧摆轴', labelEn: 'left hip roll', axisType: 'roll_longitudinal', neutral: 500, direction: 1, testedChange: 'decrease', testedMotionZh: '左腿侧向展开、身体侧倾', motionZh: '控制左腿向外展开、向内收回，以及身体侧倾', group: 'l_leg', mirrorId: 5 },
  { id: 14, channel: 13, joint: 'r_elbow', labelZh: '右肘轴', labelEn: 'right elbow', axisType: 'pitch_lateral', neutral: 425, direction: -1, testedChange: 'decrease', testedMotionZh: '右肘弯曲', motionZh: '控制右小臂弯曲和伸直', group: 'r_arm', mirrorId: 6 },
  { id: 15, channel: 14, joint: 'r_shoulder_roll', labelZh: '右肩侧向轴', labelEn: 'right shoulder roll', axisType: 'roll_longitudinal', neutral: 200, direction: 1, testedChange: 'increase', testedMotionZh: '右臂侧向展开', motionZh: '控制右臂侧向展开、向身体收回', group: 'r_arm', mirrorId: 7 },
  { id: 16, channel: 15, joint: 'r_shoulder_pitch', labelZh: '右肩根部旋转轴', labelEn: 'right shoulder root pitch', axisType: 'pitch_lateral', neutral: 275, direction: 1, testedChange: 'increase', testedMotionZh: '右臂向前、向上旋转', motionZh: '控制整条右臂前后转动、上举和下放', group: 'r_arm', mirrorId: 8 },
];

/** Physical hinge axis per joint. ID1/ID9 are ankle-roll (Z), matching real 5-DOF Tonybot legs. */
export const AXIS_BY_JOINT: Readonly<Record<JointName, AxisLetter>> = Object.freeze({
  r_ankle_roll: 'z', r_ankle: 'x', r_knee: 'x', r_hip_pitch: 'x', r_hip_roll: 'z',
  l_shoulder_pitch: 'x', l_shoulder_roll: 'z', l_elbow: 'z',
  l_ankle_roll: 'z', l_ankle: 'x', l_knee: 'x', l_hip_pitch: 'x', l_hip_roll: 'z',
  r_shoulder_pitch: 'x', r_shoulder_roll: 'z', r_elbow: 'z',
});

/** Sign converting a semantic joint angle into the model's local rotation. */
export const VISUAL_SIGN_BY_JOINT: Readonly<Record<JointName, 1 | -1>> = Object.freeze({
  r_ankle_roll: 1, r_ankle: -1, r_knee: -1, r_hip_pitch: -1, r_hip_roll: -1,
  l_elbow: -1, l_shoulder_roll: 1, l_shoulder_pitch: -1,
  l_ankle_roll: 1, l_ankle: -1, l_knee: -1, l_hip_pitch: -1, l_hip_roll: -1,
  r_elbow: 1, r_shoulder_roll: -1, r_shoulder_pitch: -1,
});

/** The single loaded physics configuration (data/physics.json). */
export const DEFAULT_PHYSICS_CONFIG = physicsJson as unknown as PhysicsConfig;

const LIMITS_BY_JOINT = Object.fromEntries(
  DEFAULT_PHYSICS_CONFIG.joints.map((j) => [j.joint, j.limitsRad]),
) as Record<JointName, [number, number]>;

// Attach the mechanical metadata to the static channel layout without
// duplicating any channel order or neutral value.
export const SERVO_LAYOUT: readonly ServoMeta[] = SERVO_LAYOUT_BASE.map((servo) => ({
  ...servo,
  axis: AXIS_BY_JOINT[servo.joint],
  visualSign: VISUAL_SIGN_BY_JOINT[servo.joint],
  limitsRad: LIMITS_BY_JOINT[servo.joint],
}));

export const SERVO_NEUTRAL: Readonly<Record<JointName, number>> = Object.freeze(
  Object.fromEntries(SERVO_LAYOUT.map((s) => [s.joint, s.neutral])) as Record<JointName, number>,
);

export const SERVO_DIRECTION: Readonly<Record<JointName, 1 | -1>> = Object.freeze(
  Object.fromEntries(SERVO_LAYOUT.map((s) => [s.joint, s.direction])) as Record<JointName, 1 | -1>,
);

export const CHANNEL_TO_JOINT: Readonly<Record<number, JointName>> = Object.freeze(
  Object.fromEntries(SERVO_LAYOUT.map((s) => [s.channel, s.joint])) as Record<number, JointName>,
);

export const JOINT_TO_SERVO_ID: Readonly<Record<JointName, number>> = Object.freeze(
  Object.fromEntries(SERVO_LAYOUT.map((s) => [s.joint, s.id])) as Record<JointName, number>,
);

/** 立正 / STAND AT ATTENTION — official pose 0, all channels neutral. */
export const STAND_POSE: Pose = Object.freeze(
  [500, 387, 500, 593, 500, 575, 800, 724, 500, 612, 500, 406, 500, 425, 200, 275],
);

export const DEFAULT_POSE: Pose = STAND_POSE;

export const PRESETS: Readonly<Record<string, Pose>> = Object.freeze({
  立正: STAND_POSE,
  军礼: [500, 387, 500, 593, 500, 1000, 640, 0, 500, 612, 500, 406, 500, 425, 200, 275],
  展臂: [500, 395, 500, 593, 500, 500, 500, 0, 500, 605, 500, 406, 500, 500, 500, 1000],
  捶胸: [537, 500, 303, 500, 537, 875, 741, 218, 462, 500, 696, 500, 462, 125, 258, 781],
  正步: [500, 340, 500, 720, 500, 575, 650, 380, 500, 480, 680, 340, 500, 425, 310, 600],
  伸手: [500, 388, 500, 594, 500, 575, 800, 725, 500, 612, 500, 406, 500, 500, 125, 669],
  大鹏展翅: [500, 596, 539, 421, 522, 404, 395, 612, 556, 500, 696, 395, 500, 587, 622, 387],
});

/** Hiwonder LX-824HV / LX-16A bus servo mechanical span for 0..1000 counts (0.24°/unit). */
export const SERVO_RANGE_DEG = 240;
export const SERVO_RANGE_RAD = (SERVO_RANGE_DEG * Math.PI) / 180;

/** Convert a raw 16-channel pose into semantic joint angles (radians). */
export function poseToJointAngles(pose: Pose): Record<JointName, number> {
  const angles = {} as Record<JointName, number>;
  for (const servo of SERVO_LAYOUT) {
    angles[servo.joint] = ((pose[servo.channel] - servo.neutral) * servo.direction / 1000) * SERVO_RANGE_RAD;
  }
  return angles;
}

/** Linear pose interpolation with a clamped t in [0, 1]. */
export function interpolatePose(from: Pose, to: Pose, t: number): number[] {
  const clamped = Math.min(1, Math.max(0, t));
  return from.map((value, i) => value + ((to[i] ?? value) - value) * clamped);
}

export function getServoByChannel(channel: number): ServoMeta | undefined {
  return SERVO_LAYOUT.find((s) => s.channel === channel);
}

export function getServoByJoint(joint: JointName): ServoMeta | undefined {
  return SERVO_LAYOUT.find((s) => s.joint === joint);
}

export function formatServoAngle(channel: number, value: number): string {
  const servo = getServoByChannel(channel);
  if (!servo) return '';
  const deg = ((value - servo.neutral) * servo.direction / 1000) * SERVO_RANGE_DEG;
  return `${deg > 0 ? '+' : ''}${deg.toFixed(0)}°`;
}
