import React, { useMemo, useRef, useState } from "react";
import type { ServoMapDocument } from "../types/studio";

export interface KinematicPuppet2DProps {
  pose: number[]; // 16 values (0..1000)
  servoMap: ServoMapDocument;
  selectedServoChannel?: number;
  onSelectServo?: (channel: number) => void;
  onChangeServo?: (channel: number, value: number) => void;
  className?: string;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Single source of truth: mirrors packages/tonybot-sim/src/config.ts
 * SERVO_LAYOUT_BASE. neutral / direction are copied verbatim; do not "fix".
 * angle(deg) = (raw - neutral) * direction * 0.24   (240° over 0..1000)
 * ──────────────────────────────────────────────────────────────────────────── */
const DEG_PER_UNIT = 0.24;

type Group = "r_leg" | "l_leg" | "l_arm" | "r_arm";

interface ServoSpec {
  id: number;
  channel: number;
  joint: string;
  labelZh: string;
  neutral: number;
  direction: 1 | -1;
  group: Group;
}

const SERVO_SPECS: readonly ServoSpec[] = [
  { id: 1, channel: 0, joint: "r_ankle_roll", labelZh: "右踝侧摆轴", neutral: 500, direction: 1, group: "r_leg" },
  { id: 2, channel: 1, joint: "r_ankle", labelZh: "右踝俯仰轴", neutral: 387, direction: -1, group: "r_leg" },
  { id: 3, channel: 2, joint: "r_knee", labelZh: "右膝轴", neutral: 500, direction: -1, group: "r_leg" },
  { id: 4, channel: 3, joint: "r_hip_pitch", labelZh: "右髋前后轴", neutral: 593, direction: 1, group: "r_leg" },
  { id: 5, channel: 4, joint: "r_hip_roll", labelZh: "右髋侧摆轴", neutral: 500, direction: 1, group: "r_leg" },
  { id: 6, channel: 5, joint: "l_elbow", labelZh: "左肘轴", neutral: 575, direction: 1, group: "l_arm" },
  { id: 7, channel: 6, joint: "l_shoulder_roll", labelZh: "左肩侧向轴", neutral: 800, direction: -1, group: "l_arm" },
  { id: 8, channel: 7, joint: "l_shoulder_pitch", labelZh: "左肩根部旋转轴", neutral: 724, direction: -1, group: "l_arm" },
  { id: 9, channel: 8, joint: "l_ankle_roll", labelZh: "左踝侧摆轴", neutral: 500, direction: 1, group: "l_leg" },
  { id: 10, channel: 9, joint: "l_ankle", labelZh: "左踝俯仰轴", neutral: 612, direction: 1, group: "l_leg" },
  { id: 11, channel: 10, joint: "l_knee", labelZh: "左膝轴", neutral: 500, direction: 1, group: "l_leg" },
  { id: 12, channel: 11, joint: "l_hip_pitch", labelZh: "左髋前后轴", neutral: 406, direction: -1, group: "l_leg" },
  { id: 13, channel: 12, joint: "l_hip_roll", labelZh: "左髋侧摆轴", neutral: 500, direction: 1, group: "l_leg" },
  { id: 14, channel: 13, joint: "r_elbow", labelZh: "右肘轴", neutral: 425, direction: -1, group: "r_arm" },
  { id: 15, channel: 14, joint: "r_shoulder_roll", labelZh: "右肩侧向轴", neutral: 200, direction: 1, group: "r_arm" },
  { id: 16, channel: 15, joint: "r_shoulder_pitch", labelZh: "右肩根部旋转轴", neutral: 275, direction: 1, group: "r_arm" },
];

const GROUP_COLOR: Readonly<Record<Group, string>> = {
  r_leg: "var(--accent-2)",
  l_leg: "var(--warn)",
  l_arm: "var(--purple)",
  r_arm: "var(--accent)",
};

const LEGEND: ReadonlyArray<{ group: Group; label: string }> = [
  { group: "r_leg", label: "右腿" },
  { group: "l_leg", label: "左腿" },
  { group: "l_arm", label: "左臂" },
  { group: "r_arm", label: "右臂" },
];

/* Real-machine proportions in metres (approx., 1.5 kg class Tonybot). */
const SEG = {
  hipY: -0.16,
  hipHalf: 0.105,
  shoulderY: 0.58,
  shoulderHalf: 0.205,
  neckY: 0.70,
  headY: 0.86,
  thigh: 0.42,
  shin: 0.40,
  foot: 0.22,
  heel: 0.07,
  footThick: 0.022,
  upperArm: 0.27,
  forearm: 0.25,
} as const;

interface LegDef {
  side: -1 | 1;
  group: Group;
  ankleRoll: number;
  anklePitch: number;
  knee: number;
  hipPitch: number;
  hipRoll: number;
}

const RIGHT_LEG: LegDef = { side: -1, group: "r_leg", ankleRoll: 0, anklePitch: 1, knee: 2, hipPitch: 3, hipRoll: 4 };
const LEFT_LEG: LegDef = { side: 1, group: "l_leg", ankleRoll: 8, anklePitch: 9, knee: 10, hipPitch: 11, hipRoll: 12 };

interface ArmDef {
  side: -1 | 1;
  group: Group;
  elbow: number;
  shoulderRoll: number;
  shoulderPitch: number;
}

const RIGHT_ARM: ArmDef = { side: -1, group: "r_arm", elbow: 13, shoulderRoll: 14, shoulderPitch: 15 };
const LEFT_ARM: ArmDef = { side: 1, group: "l_arm", elbow: 5, shoulderRoll: 6, shoulderPitch: 7 };

type ViewMode = "dual" | "front" | "side";
type Plane = "front" | "side";

const MODES: ReadonlyArray<{ key: ViewMode; label: string }> = [
  { key: "dual", label: "双视图" },
  { key: "front", label: "正视图" },
  { key: "side", label: "侧视图" },
];

const VIEW_W = 240;
const VIEW_H = 360;
const VIEW_CX = 120;
const GROUND_Y = 330;
const SCALE = 140;

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface LegResult {
  hip: Vec3;
  knee: Vec3;
  ankle: Vec3;
  toe: Vec3;
  heel: Vec3;
  bottom: number;
}

interface ArmResult {
  shoulder: Vec3;
  elbow: Vec3;
  wrist: Vec3;
}

interface Skeleton {
  pelvis: Vec3;
  neck: Vec3;
  head: Vec3;
  rightLeg: LegResult;
  leftLeg: LegResult;
  rightArm: ArmResult;
  leftArm: ArmResult;
  lowY: number;
  com: Vec3;
}

interface DragState {
  channel: number;
  x: number;
  y: number;
  raw: number;
  moved: boolean;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const jointDeg = (pose: number[], channel: number): number => {
  const spec = SERVO_SPECS[channel];
  const raw = pose[channel] ?? spec.neutral;
  return (raw - spec.neutral) * spec.direction * DEG_PER_UNIT;
};

/** Unit direction of a segment: sag = forward tilt from vertical-down, cor = lateral tilt. */
const limbDir = (sagDeg: number, corDeg: number): Vec3 => {
  const s = (sagDeg * Math.PI) / 180;
  const c = (corDeg * Math.PI) / 180;
  return {
    x: Math.sin(c),
    y: -Math.cos(c) * Math.cos(s),
    z: Math.cos(c) * Math.sin(s),
  };
};

const addScaled = (p: Vec3, d: Vec3, length: number): Vec3 => ({
  x: p.x + d.x * length,
  y: p.y + d.y * length,
  z: p.z + d.z * length,
});

const mid = (a: Vec3, b: Vec3): Vec3 => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
  z: (a.z + b.z) / 2,
});

/** Pure 2-plane forward kinematics; no joint position is hardcoded. */
function buildSkeleton(pose: number[]): Skeleton {
  const a = (channel: number) => jointDeg(pose, channel);

  const buildLeg = (def: LegDef): LegResult => {
    const hip: Vec3 = { x: def.side * SEG.hipHalf, y: SEG.hipY, z: 0 };
    const hipSag = a(def.hipPitch);
    // Both r_hip_roll (ID5) and l_hip_roll (ID13) have direction=+1 in world-roll sign:
    // raw > 500 tilts toward -X (screen-left), raw < 500 tilts toward +X (screen-right).
    const hipCor = -a(def.hipRoll);
    const knee = addScaled(hip, limbDir(hipSag, hipCor), SEG.thigh);
    // Positive knee angle extends the shin; a flexed knee pulls the shin back.
    const kneeSag = hipSag + a(def.knee);
    const ankle = addScaled(knee, limbDir(kneeSag, hipCor), SEG.shin);
    const footSag = kneeSag + 90 + a(def.anklePitch);
    const footDir = limbDir(footSag, -a(def.ankleRoll));
    const toe = addScaled(ankle, footDir, SEG.foot);
    const heel = addScaled(ankle, footDir, -SEG.heel);
    const bottom = Math.min(ankle.y, toe.y, heel.y) - SEG.footThick;
    return { hip, knee, ankle, toe, heel, bottom };
  };

  const buildArm = (def: ArmDef): ArmResult => {
    const shoulder: Vec3 = { x: def.side * SEG.shoulderHalf, y: SEG.shoulderY, z: 0 };
    const upperSag = a(def.shoulderPitch);
    const upperCor = def.side * a(def.shoulderRoll);
    const elbow = addScaled(shoulder, limbDir(upperSag, upperCor), SEG.upperArm);
    const foreCor = upperCor - def.side * a(def.elbow);
    const wrist = addScaled(elbow, limbDir(upperSag, foreCor), SEG.forearm);
    return { shoulder, elbow, wrist };
  };

  const rightLeg = buildLeg(RIGHT_LEG);
  const leftLeg = buildLeg(LEFT_LEG);
  const rightArm = buildArm(RIGHT_ARM);
  const leftArm = buildArm(LEFT_ARM);
  const pelvis: Vec3 = { x: 0, y: 0, z: 0 };
  const neck: Vec3 = { x: 0, y: SEG.neckY, z: 0 };
  const head: Vec3 = { x: 0, y: SEG.headY, z: 0 };

  const parts: ReadonlyArray<{ p: Vec3; m: number }> = [
    { p: mid(pelvis, neck), m: 0.45 },
    { p: head, m: 0.08 },
    { p: pelvis, m: 0.12 },
    { p: mid(rightLeg.hip, rightLeg.knee), m: 0.09 },
    { p: mid(leftLeg.hip, leftLeg.knee), m: 0.09 },
    { p: mid(rightLeg.knee, rightLeg.ankle), m: 0.06 },
    { p: mid(leftLeg.knee, leftLeg.ankle), m: 0.06 },
    { p: mid(rightLeg.ankle, rightLeg.toe), m: 0.02 },
    { p: mid(leftLeg.ankle, leftLeg.toe), m: 0.02 },
    { p: mid(rightArm.shoulder, rightArm.elbow), m: 0.03 },
    { p: mid(leftArm.shoulder, leftArm.elbow), m: 0.03 },
    { p: mid(rightArm.elbow, rightArm.wrist), m: 0.02 },
    { p: mid(leftArm.elbow, leftArm.wrist), m: 0.02 },
  ];
  const total = parts.reduce((sum, part) => sum + part.m, 0);
  const com: Vec3 = {
    x: parts.reduce((sum, part) => sum + part.p.x * part.m, 0) / total,
    y: parts.reduce((sum, part) => sum + part.p.y * part.m, 0) / total,
    z: parts.reduce((sum, part) => sum + part.p.z * part.m, 0) / total,
  };

  return {
    pelvis,
    neck,
    head,
    rightLeg,
    leftLeg,
    rightArm,
    leftArm,
    lowY: Math.min(rightLeg.bottom, leftLeg.bottom),
    com,
  };
}

export const KinematicPuppet2D: React.FC<KinematicPuppet2DProps> = ({
  pose,
  servoMap,
  selectedServoChannel,
  onSelectServo,
  onChangeServo,
  className = "",
}) => {
  const [mode, setMode] = useState<ViewMode>("dual");
  const [hoveredChannel, setHoveredChannel] = useState<number | null>(null);
  const [draggingChannel, setDraggingChannel] = useState<number | null>(null);
  const dragRef = useRef<DragState | null>(null);

  const labelByChannel = useMemo(() => {
    const map = new Map<number, string>();
    for (const servo of servoMap.servos) map.set(servo.channel, servo.label_zh);
    return map;
  }, [servoMap]);

  const skel = useMemo(() => buildSkeleton(pose), [pose]);

  const handlePointerDown = (event: React.PointerEvent<SVGCircleElement>, channel: number) => {
    onSelectServo?.(channel);
    if (!onChangeServo) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      channel,
      x: event.clientX,
      y: event.clientY,
      raw: pose[channel] ?? SERVO_SPECS[channel].neutral,
      moved: false,
    };
    setDraggingChannel(channel);
  };

  const handlePointerMove = (event: React.PointerEvent<SVGCircleElement>, channel: number) => {
    const drag = dragRef.current;
    if (!drag || drag.channel !== channel || !onChangeServo) return;
    // Up / right increases the semantic angle; 5 raw units per px ≈ 1.2°/px.
    const deltaPx = drag.y - event.clientY + (event.clientX - drag.x) * 0.6;
    if (!drag.moved && Math.abs(deltaPx) < 2) return;
    drag.moved = true;
    const next = clamp(
      Math.round(drag.raw + deltaPx * 5 * SERVO_SPECS[channel].direction),
      0,
      1000,
    );
    if (next !== drag.raw) onChangeServo(channel, next);
  };

  const handlePointerUp = (event: React.PointerEvent<SVGCircleElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragRef.current = null;
    setDraggingChannel(null);
  };

  const infoChannel = draggingChannel ?? hoveredChannel ?? selectedServoChannel;
  const infoSpec = infoChannel != null && SERVO_SPECS[infoChannel] ? SERVO_SPECS[infoChannel] : null;

  const renderPanel = (plane: Plane) => {
    const isFront = plane === "front";
    const groundOffset = -skel.lowY;

    const project = (p: Vec3) => ({
      x: VIEW_CX + (isFront ? p.x : p.z) * SCALE,
      y: GROUND_Y - (p.y + groundOffset) * SCALE,
    });
    const coord = (p: { x: number; y: number }) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`;

    const grid: React.ReactNode[] = [];
    for (let i = -6; i <= 6; i += 1) {
      const x = VIEW_CX + i * 20;
      grid.push(
        <line key={`vx${i}`} x1={x} y1={12} x2={x} y2={GROUND_Y} stroke="var(--line)" strokeWidth={i === 0 ? 0.9 : 0.5} />,
      );
    }
    for (let i = 0; i <= 16; i += 1) {
      const y = GROUND_Y - i * 20;
      if (y < 12) break;
      grid.push(
        <line key={`hy${i}`} x1={12} y1={y} x2={VIEW_W - 12} y2={y} stroke="var(--line)" strokeWidth={i === 0 ? 0.9 : 0.5} />,
      );
    }

    const contactFeet = [skel.rightLeg, skel.leftLeg].filter((leg) => leg.bottom <= skel.lowY + 0.035);
    const supportFeet = contactFeet.length > 0 ? contactFeet : [skel.rightLeg, skel.leftLeg];
    const supportValues = supportFeet.flatMap((leg) =>
      isFront ? [leg.ankle.x - 0.07, leg.ankle.x + 0.07] : [leg.heel.z, leg.toe.z],
    );
    const supportMin = VIEW_CX + Math.min(...supportValues) * SCALE;
    const supportMax = VIEW_CX + Math.max(...supportValues) * SCALE;
    const comPixel = project(skel.com);
    const comInSupport = comPixel.x >= supportMin - 2 && comPixel.x <= supportMax + 2;
    const comColor = comInSupport ? "var(--accent)" : "var(--danger)";

    const bone = (from: Vec3, to: Vec3, color: string, width: number, far: boolean) => {
      const a = project(from);
      const b = project(to);
      const dash = far ? "5 4" : undefined;
      return (
        <g opacity={far ? 0.6 : 1}>
          <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={color} strokeWidth={width + 6} strokeLinecap="round" opacity={0.14} />
          <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={color} strokeWidth={width} strokeLinecap="round" strokeDasharray={dash} />
          <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--specular)" strokeWidth={1} strokeLinecap="round" opacity={0.5} strokeDasharray={dash} />
        </g>
      );
    };

    const bearing = (p: Vec3, color: string, radius: number) => {
      const q = project(p);
      return (
        <g>
          <circle cx={q.x} cy={q.y} r={radius + 2} fill="var(--card)" stroke={color} strokeWidth={1} opacity={0.9} />
          <circle cx={q.x} cy={q.y} r={radius - 1.5} fill="none" stroke={color} strokeWidth={0.7} opacity={0.5} />
          <circle cx={q.x} cy={q.y} r={1.5} fill={color} />
        </g>
      );
    };

    const footShape = (leg: LegResult, color: string, far: boolean, rollChannel: number) => {
      const a = project(leg.ankle);
      const dash = far ? "4 3" : undefined;
      if (isFront) {
        return (
          <rect
            x={a.x - 12}
            y={a.y - 4.5}
            width={24}
            height={10}
            rx={3.5}
            fill={color}
            fillOpacity={far ? 0.14 : 0.3}
            stroke={color}
            strokeWidth={1.2}
            strokeDasharray={dash}
            transform={`rotate(${-jointDeg(pose, rollChannel)} ${a.x} ${a.y})`}
          />
        );
      }
      const h = project(leg.heel);
      const t = project(leg.toe);
      const dx = t.x - h.x;
      const dy = t.y - h.y;
      const len = Math.hypot(dx, dy) || 1;
      const ox = (-dy / len) * 5;
      const oy = (dx / len) * 5;
      const points = [
        `${(h.x + ox).toFixed(1)},${(h.y + oy).toFixed(1)}`,
        `${(t.x + ox).toFixed(1)},${(t.y + oy).toFixed(1)}`,
        `${(t.x - ox).toFixed(1)},${(t.y - oy).toFixed(1)}`,
        `${(h.x - ox).toFixed(1)},${(h.y - oy).toFixed(1)}`,
      ].join(" ");
      return (
        <polygon
          points={points}
          fill={color}
          fillOpacity={far ? 0.16 : 0.32}
          stroke={color}
          strokeWidth={1.2}
          strokeDasharray={dash}
        />
      );
    };

    const renderLeg = (leg: LegResult, def: LegDef, far: boolean) => {
      const color = GROUP_COLOR[def.group];
      return (
        <g>
          {bone(leg.hip, leg.knee, color, 8, far)}
          {bone(leg.knee, leg.ankle, color, 6.5, far)}
          {footShape(leg, color, far, def.ankleRoll)}
          {bearing(leg.hip, color, 5)}
          {bearing(leg.knee, color, 4.5)}
          {bearing(leg.ankle, color, 4)}
        </g>
      );
    };

    const renderArm = (arm: ArmResult, def: ArmDef, far: boolean) => {
      const color = GROUP_COLOR[def.group];
      const wrist = project(arm.wrist);
      return (
        <g>
          {bone(arm.shoulder, arm.elbow, color, 6, far)}
          {bone(arm.elbow, arm.wrist, color, 5, far)}
          <rect
            x={wrist.x - 4}
            y={wrist.y - 5}
            width={8}
            height={10}
            rx={3}
            fill={color}
            fillOpacity={far ? 0.2 : 0.45}
            stroke={color}
            strokeWidth={1}
          />
          {bearing(arm.shoulder, color, 4.5)}
          {bearing(arm.elbow, color, 4)}
        </g>
      );
    };

    const renderBody = () => {
      const pelvis = project(skel.pelvis);
      const neck = project(skel.neck);
      const head = project(skel.head);
      const vx = neck.x - pelvis.x;
      const vy = neck.y - pelvis.y;
      const len = Math.hypot(vx, vy) || 1;
      const px = -vy / len;
      const py = vx / len;
      const halfPelvis = (isFront ? 0.13 : 0.085) * SCALE;
      const halfShoulder = (isFront ? 0.215 : 0.105) * SCALE;
      const torsoPoints = [
        coord({ x: pelvis.x + px * halfPelvis, y: pelvis.y + py * halfPelvis }),
        coord({ x: neck.x + px * halfShoulder, y: neck.y + py * halfShoulder }),
        coord({ x: neck.x - px * halfShoulder, y: neck.y - py * halfShoulder }),
        coord({ x: pelvis.x - px * halfPelvis, y: pelvis.y - py * halfPelvis }),
      ].join(" ");
      const headRadius = (isFront ? 0.085 : 0.07) * SCALE;
      return (
        <g>
          <polygon points={torsoPoints} fill="var(--card)" stroke="var(--text)" strokeOpacity={0.4} strokeWidth={1.2} />
          <line x1={pelvis.x} y1={pelvis.y} x2={neck.x} y2={neck.y} stroke="var(--text)" strokeOpacity={0.18} strokeWidth={1} />
          <circle cx={(pelvis.x + neck.x) / 2} cy={(pelvis.y + neck.y) / 2} r={5} fill="var(--accent)" fillOpacity={0.35} stroke="var(--accent)" strokeWidth={1} />
          <rect
            x={pelvis.x - (isFront ? 16 : 10)}
            y={pelvis.y - 6}
            width={isFront ? 32 : 20}
            height={13}
            rx={4}
            fill="var(--card)"
            stroke="var(--muted)"
            strokeWidth={1}
          />
          <line x1={neck.x} y1={neck.y} x2={head.x} y2={head.y + headRadius * 0.6} stroke="var(--muted)" strokeWidth={4} strokeLinecap="round" />
          <rect
            x={head.x - headRadius}
            y={head.y - headRadius * 1.15}
            width={headRadius * 2}
            height={headRadius * 2.3}
            rx={headRadius * 0.5}
            fill="var(--card)"
            stroke="var(--text)"
            strokeOpacity={0.5}
            strokeWidth={1.2}
          />
          <rect
            x={head.x - headRadius * 0.7}
            y={head.y - headRadius * 0.2}
            width={headRadius * 1.4}
            height={headRadius * 0.42}
            rx={2}
            fill="var(--accent)"
            fillOpacity={0.85}
          />
          {isFront && (
            <g>
              <line x1={head.x - headRadius * 0.7} y1={head.y - headRadius * 1.15} x2={head.x - headRadius} y2={head.y - headRadius * 1.9} stroke="var(--accent)" strokeWidth={1.2} />
              <line x1={head.x + headRadius * 0.7} y1={head.y - headRadius * 1.15} x2={head.x + headRadius} y2={head.y - headRadius * 1.9} stroke="var(--accent)" strokeWidth={1.2} />
            </g>
          )}
        </g>
      );
    };

    const marker = (p: Vec3, channel: number, far: boolean) => {
      const spec = SERVO_SPECS[channel];
      const color = GROUP_COLOR[spec.group];
      const q = project(p);
      const active = selectedServoChannel === channel;
      const hovered = hoveredChannel === channel;
      const dragging = draggingChannel === channel;
      const raw = pose[channel] ?? spec.neutral;
      const angle = jointDeg(pose, channel);
      const label = labelByChannel.get(channel) ?? spec.labelZh;
      // Place labels outward in Coronal (Front) view so right/left ankles (ID1/ID9) and raised arms never collide.
      const labelLeft = isFront
        ? spec.group === "r_leg" || spec.group === "r_arm"
        : far;
      const isAnkle = spec.id === 1 || spec.id === 2 || spec.id === 9 || spec.id === 10;
      const xOffset = isFront
        ? isAnkle
          ? 21
          : 11
        : spec.id === 10
          ? 16
          : 11;
      const labelX = labelLeft ? q.x - xOffset : q.x + xOffset;
      const labelY = isFront
        ? q.y + (isAnkle ? -2 : -4)
        : spec.id === 2
          ? q.y - 10
          : spec.id === 10
            ? q.y - 4
            : far
              ? q.y + 3
              : q.y - 7;
      return (
        <g
          key={`${plane}-marker-${channel}`}
          onPointerEnter={() => setHoveredChannel(channel)}
          onPointerLeave={() => setHoveredChannel((current) => (current === channel ? null : current))}
        >
          {(active || dragging) && (
            <circle cx={q.x} cy={q.y} r={9} fill="none" stroke={color} strokeWidth={1.2}>
              <animate attributeName="r" values="8;15;8" dur="1.6s" repeatCount="indefinite" />
              <animate attributeName="opacity" values="0.65;0;0.65" dur="1.6s" repeatCount="indefinite" />
            </circle>
          )}
          <circle
            cx={q.x}
            cy={q.y}
            r={active || hovered || dragging ? 8 : 6.6}
            fill={active || hovered || dragging ? color : "var(--card)"}
            stroke={color}
            strokeWidth={active || dragging ? 2.2 : 1.6}
            opacity={far ? 0.7 : 1}
          />
          <circle cx={q.x} cy={q.y} r={2.3} fill={active || hovered || dragging ? "var(--card)" : color} />
          <text
            x={labelX}
            y={labelY}
            textAnchor={labelLeft ? "end" : "start"}
            fontSize={7}
            fontFamily="ui-monospace, monospace"
            fontWeight={active || dragging ? 700 : 500}
            fill={color}
            opacity={far ? 0.8 : 0.95}
          >
            ID{spec.id}
          </text>
          {dragging && (
            <g transform={`translate(${clamp(q.x, 38, VIEW_W - 38)}, ${Math.max(22, q.y - 18)})`}>
              <rect
                x={-30}
                y={-9}
                width={60}
                height={15}
                rx={7.5}
                fill="var(--glass-strong)"
                stroke={color}
                strokeWidth={0.9}
              />
              <text
                textAnchor="middle"
                y={1.5}
                fontSize={7.5}
                fontFamily="ui-monospace, monospace"
                fontWeight={700}
                fill="var(--text)"
              >
                {angle > 0 ? "+" : ""}{angle.toFixed(0)}° ({Math.round(raw)})
              </text>
            </g>
          )}
          <circle
            cx={q.x}
            cy={q.y}
            r={13}
            fill="transparent"
            pointerEvents="all"
            style={{ cursor: onChangeServo ? (dragging ? "grabbing" : "grab") : "pointer", touchAction: "none" }}
            onPointerDown={(event) => handlePointerDown(event, channel)}
            onPointerMove={(event) => handlePointerMove(event, channel)}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onDoubleClick={(event) => {
              if (!onChangeServo) return;
              event.stopPropagation();
              onChangeServo(channel, spec.neutral);
            }}
            onLostPointerCapture={() => {
              dragRef.current = null;
              setDraggingChannel(null);
            }}
          >
            <title>{`ID${spec.id} · ${label} · RAW ${Math.round(raw)} · ${angle.toFixed(1)}°（双击回中立位）`}</title>
          </circle>
        </g>
      );
    };

    const markers = (): React.ReactNode[] => {
      if (isFront) {
        return [
          marker(skel.rightLeg.ankle, 0, false),
          marker(skel.rightLeg.hip, 4, false),
          marker(skel.leftLeg.ankle, 8, false),
          marker(skel.leftLeg.hip, 12, false),
          marker(skel.rightArm.shoulder, 14, false),
          marker(skel.rightArm.elbow, 13, false),
          marker(skel.leftArm.shoulder, 6, false),
          marker(skel.leftArm.elbow, 5, false),
        ];
      }
      return [
        marker(skel.rightLeg.hip, 3, false),
        marker(skel.rightLeg.knee, 2, false),
        marker(skel.rightLeg.ankle, 1, false),
        marker(skel.leftLeg.hip, 11, true),
        marker(skel.leftLeg.knee, 10, true),
        marker(skel.leftLeg.ankle, 9, true),
        marker(skel.rightArm.shoulder, 15, false),
        marker(skel.leftArm.shoulder, 7, true),
      ];
    };

    return (
      <svg
        key={plane}
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        preserveAspectRatio="xMidYMid meet"
        className="h-full w-full"
        aria-label={isFront ? "正面冠状面运动学蓝图" : "侧面矢状面运动学蓝图"}
      >
        <rect x={6} y={6} width={VIEW_W - 12} height={VIEW_H - 12} rx={10} fill="none" stroke="var(--line)" strokeWidth={1} />
        {grid}
        <line x1={14} y1={GROUND_Y} x2={VIEW_W - 14} y2={GROUND_Y} stroke="var(--muted)" strokeWidth={1.2} />
        <line x1={supportMin} y1={GROUND_Y + 6} x2={supportMax} y2={GROUND_Y + 6} stroke="var(--accent-2)" strokeWidth={2} strokeLinecap="round" opacity={0.8} />
        <line x1={supportMin} y1={GROUND_Y + 2} x2={supportMin} y2={GROUND_Y + 10} stroke="var(--accent-2)" strokeWidth={1} opacity={0.8} />
        <line x1={supportMax} y1={GROUND_Y + 2} x2={supportMax} y2={GROUND_Y + 10} stroke="var(--accent-2)" strokeWidth={1} opacity={0.8} />

        {renderLeg(skel.leftLeg, LEFT_LEG, !isFront)}
        {renderArm(skel.leftArm, LEFT_ARM, !isFront)}
        {renderBody()}
        {renderLeg(skel.rightLeg, RIGHT_LEG, false)}
        {renderArm(skel.rightArm, RIGHT_ARM, false)}

        <g>
          <line x1={comPixel.x} y1={comPixel.y} x2={comPixel.x} y2={GROUND_Y} stroke={comColor} strokeWidth={1} strokeDasharray="3 4" opacity={0.75} />
          <circle cx={comPixel.x} cy={comPixel.y} r={6} fill="var(--card)" stroke={comColor} strokeWidth={1.6} />
          <circle cx={comPixel.x} cy={comPixel.y} r={2} fill={comColor} />
          <line x1={comPixel.x - 9} y1={comPixel.y} x2={comPixel.x - 6} y2={comPixel.y} stroke={comColor} strokeWidth={1} />
          <line x1={comPixel.x + 6} y1={comPixel.y} x2={comPixel.x + 9} y2={comPixel.y} stroke={comColor} strokeWidth={1} />
          <circle cx={comPixel.x} cy={GROUND_Y} r={2.5} fill={comColor} />
          <text x={comPixel.x + 9} y={comPixel.y - 6} fontSize={7} fontFamily="ui-monospace, monospace" fill={comColor}>
            CoM
          </text>
        </g>

        {markers()}

        <text x={14} y={25} fontSize={8} fontFamily="ui-monospace, monospace" fill="var(--tertiary)" letterSpacing="1">
          {isFront ? "CORONAL · X–Y" : "SAGITTAL · Z–Y"}
        </text>
        <text x={VIEW_W - 14} y={25} textAnchor="end" fontSize={8} fill="var(--tertiary)">
          {isFront ? "正面 / ROLL" : "侧面 / PITCH"}
        </text>
        <text x={14} y={VIEW_H - 16} fontSize={7} fill="var(--tertiary)">
          GRID 20u · 2D 运动学参考
        </text>
      </svg>
    );
  };

  const visiblePlanes: Plane[] = mode === "dual" ? ["front", "side"] : [mode];

  return (
    <div className={`flex h-full w-full flex-col items-center gap-1.5 p-2 select-none ${className}`}>
      <div className="flex w-full shrink-0 items-center justify-between gap-2 px-0.5">
        <div className="flex min-w-0 items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]" />
          <span className="truncate">Kinematic Blueprint · 16 DOF</span>
        </div>
        <div className="ios-seg !p-0.5">
          {MODES.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`ios-seg-btn !px-1.5 !py-0.5 !text-[10px] ${mode === item.key ? "active" : ""}`}
              onClick={() => setMode(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex min-h-0 w-full flex-1 items-stretch justify-center gap-2">
        {visiblePlanes.map((plane) => renderPanel(plane))}
      </div>

      <div className="ios-card flex w-full shrink-0 flex-wrap items-center justify-center gap-x-2 gap-y-0.5 rounded-full px-2.5 py-1 text-[10px] leading-tight">
        {infoSpec ? (
          <React.Fragment>
            <span className="font-mono font-bold" style={{ color: GROUP_COLOR[infoSpec.group] }}>
              ID{infoSpec.id}
            </span>
            <span className="text-[var(--text)]">{labelByChannel.get(infoSpec.channel) ?? infoSpec.labelZh}</span>
            <span className="font-mono text-[var(--muted)]">RAW {Math.round(pose[infoSpec.channel] ?? infoSpec.neutral)}</span>
            <span
              className="font-mono"
              style={{ color: jointDeg(pose, infoSpec.channel) >= 0 ? "var(--accent-2)" : "var(--warn)" }}
            >
              {jointDeg(pose, infoSpec.channel) > 0 ? "+" : ""}
              {jointDeg(pose, infoSpec.channel).toFixed(1)}°
            </span>
            <span className="text-[var(--tertiary)]">{onChangeServo ? "拖拽微调 · 双击回中立位" : "点击关节聚焦"}</span>
          </React.Fragment>
        ) : (
          <span className="text-[var(--muted)]">
            {onChangeServo
              ? "点击关节选中 · 上下或左右拖拽关节环实时调角度 · 2D 运动学参考"
              : "点击关节查看舵机详情 · 2D 运动学参考"}
          </span>
        )}
      </div>

      <div className="flex w-full shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-0.5 text-[9px] text-[var(--muted)]">
        {LEGEND.map((item) => (
          <span key={item.group} className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full" style={{ background: GROUP_COLOR[item.group] }} />
            {item.label}
          </span>
        ))}
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-full border border-[var(--accent)]" />
          CoM
        </span>
      </div>
    </div>
  );
};
