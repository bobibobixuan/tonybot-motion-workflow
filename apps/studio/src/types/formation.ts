import type { CueProgram, CueStep, DeviceRosterItem, TcpCueProgram } from "./studio";

export type StageSceneTheme = "concert" | "lab" | "redcarpet" | "campus";

export type FormationLayoutId = "v-shape" | "line" | "grid" | "arc" | "aisle";

export type CameraPresetId = "hero45" | "front" | "overhead" | "low" | "orbit";

export type WavePatternId =
  | "sync"
  | "left-to-right"
  | "right-to-left"
  | "center-out"
  | "alt-groups";

export type FormationRoleGroup = "C位" | "左翼" | "右翼" | "后排";

export type FormationTargetGroup = "ALL" | FormationRoleGroup;

export interface FormationRobotUnit {
  id: string;
  slotIndex: number;
  name: string;
  /** World X position in real meters (+X = stage right from audience view). */
  x: number;
  /** World Z position in real meters (+Z = toward audience / front). */
  z: number;
  /** Facing angle in degrees (0 = facing audience +Z). */
  yawDeg: number;
  groupTag: FormationRoleGroup;
  /** Automatically apply exact 16-DOF Tonybot left/right symmetry mirror. */
  mirrorPose: boolean;
  /** Optional bound real robot ID from FleetRosterItem. */
  linkedRobotId?: string;
  /** Optional bound real robot IP for display. */
  linkedIp?: string;
}

export interface FormationFrame {
  durationMs: number;
  pose: number[];
}

export interface FormationClip {
  id: string;
  name: string;
  source: "custom" | "official" | "uploaded";
  actionId?: number;
  slug?: string;
  robFile?: string;
  frames: FormationFrame[];
  totalDurationMs: number;
  /** Flagged from knowledge/docs/10-队列安全动作分组.md */
  safetyTag: "queue-safe" | "caution" | "displacement-risk" | "head-hazard";
  safetyNote?: string;
}

export interface FormationCueItem {
  id: string;
  startMs: number;
  targetGroup: FormationTargetGroup;
  clipId: string;
  wavePattern: WavePatternId;
  waveStepMs: number;
  mirrorRightWing: boolean;
  repeat: number;
}

export interface FormationCollisionPair {
  aId: string;
  bId: string;
  aName: string;
  bName: string;
  distanceMeters: number;
}

export interface FormationShowPreset {
  id: string;
  title: string;
  subtitle: string;
  robotCount: number;
  scene: StageSceneTheme;
  layout: FormationLayoutId;
  spacingMeters: number;
  camera: CameraPresetId;
  wavePattern: WavePatternId;
  waveStepMs: number;
  mirrorRightWing: boolean;
  primaryClipId: string;
  supportClipId?: string;
}

/** Standard Tonybot standing pose (16 channels, raw 0..1000). */
export const FORMATION_STAND_POSE: readonly number[] = [
  500, 387, 500, 593, 500, 575, 800, 724, 500, 612, 500, 406, 500, 425, 200, 275,
];

/** Exact left/right mirror channel pairs on Tonybot 16-DOF hardware. */
const MIRROR_CHANNEL_MAP = [8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7];

/** Mirror any 16-channel Tonybot pose using verified neutral symmetry. */
export function mirrorFormationPose(pose: readonly number[]): number[] {
  const out = new Array<number>(16);
  for (let ch = 0; ch < 16; ch++) {
    const srcCh = MIRROR_CHANNEL_MAP[ch];
    const srcNeutral = FORMATION_STAND_POSE[srcCh];
    const dstNeutral = FORMATION_STAND_POSE[ch];
    const srcVal = pose[srcCh] ?? srcNeutral;
    const mirrored = Math.round(dstNeutral - (srcVal - srcNeutral));
    out[ch] = Math.max(0, Math.min(1000, mirrored));
  }
  return out;
}

/**
 * Known displacement/high-risk official action IDs from
 * `knowledge/docs/10-队列安全动作分组.md`.
 */
export const QUEUE_DISPLACEMENT_ACTION_IDS = new Set<number>([
  1, 2, 11, 12, 17, 21, 22, 23, 24, 34, 35, 36, 37, 71, 72, 73, 74, 75, 76,
  309, 310, 311, 322, 326, 342, 343, 344, 345, 346, 347, 350,
]);

export const QUEUE_RECOMMENDED_ACTION_IDS = new Set<number>([
  0, 9, 10, 19, 27, 48, 301, 302, 303, 304, 305, 325, 327, 328,
]);

export function classifyActionQueueSafety(
  name: string,
  actionId?: number
): { safetyTag: FormationClip["safetyTag"]; safetyNote?: string } {
  const lower = name.toLowerCase();
  if (
    ["前滚翻", "后滚翻", "空翻", "somersault", "flip"].some((kw) =>
      lower.includes(kw)
    )
  ) {
    return {
      safetyTag: "head-hazard",
      safetyNote: "高危倒立滚翻：实机已损头颈马达，禁止加入队列演练",
    };
  }
  if (
    (typeof actionId === "number" && QUEUE_DISPLACEMENT_ACTION_IDS.has(actionId)) ||
    ["前进", "后退", "侧滑", "左转", "右转", "大鹏展翅", "陀螺"].some((kw) =>
      name.includes(kw)
    )
  ) {
    return {
      safetyTag: "displacement-risk",
      safetyNote: "含位移/大摆幅，紧密队列（<0.65m）易互撞或失稳",
    };
  }
  if (
    typeof actionId === "number" && QUEUE_RECOMMENDED_ACTION_IDS.has(actionId)
  ) {
    return {
      safetyTag: "queue-safe",
      safetyNote: "队列文档推荐动作，真机开演前需核对站距及板载动作",
    };
  }
  return {
    safetyTag: "caution",
    safetyNote: "常规动作：多机并排建议间距 ≥ 0.55m",
  };
}

/** Generate clean 4..10 robot formation coordinates (real-world meters). */
export function buildFormationLayout(
  count: number,
  layout: FormationLayoutId,
  spacingMeters: number,
  existing?: FormationRobotUnit[]
): FormationRobotUnit[] {
  const n = Math.max(1, Math.min(12, Math.round(count)));
  const sp = Math.max(0.38, Math.min(1.2, spacingMeters));
  const units: FormationRobotUnit[] = [];

  for (let i = 0; i < n; i++) {
    let x = 0;
    let z = 0;
    let yawDeg = 0;
    let groupTag: FormationRoleGroup = "C位";

    if (layout === "line") {
      x = (i - (n - 1) / 2) * sp;
      z = 0;
      if (Math.abs(x) < sp * 0.45) groupTag = "C位";
      else groupTag = x < 0 ? "左翼" : "右翼";
    } else if (layout === "v-shape") {
      // Slot 0 = center front apex, alternating left/right receding back
      if (i === 0) {
        x = 0;
        z = sp * 0.65;
        groupTag = "C位";
      } else {
        const tier = Math.ceil(i / 2);
        const side = i % 2 === 1 ? -1 : 1; // odd = left (-X), even = right (+X)
        x = side * tier * sp * 0.88;
        z = sp * 0.65 - tier * sp * 0.62;
        groupTag = side < 0 ? "左翼" : "右翼";
        yawDeg = -side * 8;
      }
    } else if (layout === "grid") {
      const cols = n <= 4 ? 2 : n <= 6 ? 3 : n <= 8 ? 4 : n === 9 ? 3 : 5;
      const rows = Math.ceil(n / cols);
      const r = Math.floor(i / cols);
      const c = i % cols;
      const rowItems = r === rows - 1 ? n - r * cols : cols;
      x = (c - (rowItems - 1) / 2) * sp;
      z = ((rows - 1) / 2 - r) * sp * 0.92;
      if (r === rows - 1 && rows > 1) groupTag = "后排";
      else if (Math.abs(x) < sp * 0.45) groupTag = "C位";
      else groupTag = x < 0 ? "左翼" : "右翼";
    } else if (layout === "arc") {
      const spanRad = Math.min(Math.PI * 0.85, (n - 1) * 0.28);
      const radius = Math.max(0.75, (sp * Math.max(2, n - 1)) / Math.max(spanRad, 0.8));
      const frac = n === 1 ? 0 : i / (n - 1) - 0.5;
      const angle = frac * spanRad;
      x = Math.sin(angle) * radius;
      z = -Math.cos(angle) * radius + radius * 0.72;
      yawDeg = (-angle * 180) / Math.PI * 0.75;
      if (Math.abs(frac) < 0.14) groupTag = "C位";
      else groupTag = x < 0 ? "左翼" : "右翼";
    } else {
      // aisle: twin welcoming columns facing slightly inward toward the red carpet
      const row = Math.floor(i / 2);
      const rows = Math.ceil(n / 2);
      const side = i % 2 === 0 ? -1 : 1;
      x = side * Math.max(0.42, sp * 0.85);
      z = ((rows - 1) / 2 - row) * sp * 0.86;
      yawDeg = side < 0 ? 32 : -32;
      groupTag = side < 0 ? "左翼" : "右翼";
    }

    const prev = existing?.[i];
    units.push({
      id: prev?.id ?? `unit-${i + 1}`,
      slotIndex: i,
      name: prev?.name ?? `Tony-${String(i + 1).padStart(2, "0")}`,
      x: Number(x.toFixed(3)),
      z: Number(z.toFixed(3)),
      yawDeg: Math.round(yawDeg),
      groupTag,
      mirrorPose: groupTag === "右翼",
      linkedRobotId: prev?.linkedRobotId,
      linkedIp: prev?.linkedIp,
    });
  }
  return units;
}

/** Minimum safe center-to-center spacing (m) for full Tonybot arm span (~0.42m + buffer). */
export const SAFE_ROBOT_SPACING_M = 0.48;

export function detectFormationCollisions(
  units: readonly FormationRobotUnit[]
): FormationCollisionPair[] {
  const pairs: FormationCollisionPair[] = [];
  for (let i = 0; i < units.length; i++) {
    for (let j = i + 1; j < units.length; j++) {
      const dx = units[i].x - units[j].x;
      const dz = units[i].z - units[j].z;
      const dist = Math.hypot(dx, dz);
      if (dist < SAFE_ROBOT_SPACING_M) {
        pairs.push({
          aId: units[i].id,
          bId: units[j].id,
          aName: units[i].name,
          bName: units[j].name,
          distanceMeters: Number(dist.toFixed(2)),
        });
      }
    }
  }
  return pairs;
}

/** Compute per-robot start delay (ms) for a wave pattern. */
export function computeWaveDelayMs(
  unit: FormationRobotUnit,
  allUnits: readonly FormationRobotUnit[],
  pattern: WavePatternId,
  stepMs: number
): number {
  if (pattern === "sync" || stepMs <= 0 || allUnits.length <= 1) return 0;

  if (pattern === "left-to-right" || pattern === "right-to-left") {
    const sorted = [...allUnits].sort((a, b) =>
      pattern === "left-to-right" ? a.x - b.x : b.x - a.x
    );
    const rank = sorted.findIndex((u) => u.id === unit.id);
    return Math.max(0, rank) * stepMs;
  }

  if (pattern === "center-out") {
    const leaders = allUnits.filter((u) => u.groupTag === "C位");
    const center = leaders.length ? leaders : allUnits;
    const avgX = center.reduce((s, u) => s + u.x, 0) / center.length;
    const avgZ = center.reduce((s, u) => s + u.z, 0) / center.length;
    const dists = allUnits.map((u) => Math.hypot(u.x - avgX, u.z - avgZ));
    const myDist = Math.hypot(unit.x - avgX, unit.z - avgZ);
    const uniqueTiers = [...new Set(dists.map((d) => Math.round(d * 10)))].sort(
      (a, b) => a - b
    );
    const tierIdx = uniqueTiers.indexOf(Math.round(myDist * 10));
    return Math.max(0, tierIdx) * stepMs;
  }

  // alt-groups: C位 -> 左翼 -> 右翼 -> 后排
  const order: Record<FormationRoleGroup, number> = {
    "C位": 0,
    "左翼": 1,
    "右翼": 2,
    "后排": 3,
  };
  return (order[unit.groupTag] ?? 0) * stepMs;
}

/** Sample interpolated 16-channel pose at local time `localMs` within a clip. */
export function sampleClipPose(
  frames: readonly FormationFrame[],
  localMs: number,
  repeat = 1
): number[] {
  if (!frames.length) return [...FORMATION_STAND_POSE];
  const singleDur = frames.reduce((s, f) => s + Math.max(20, f.durationMs), 0);
  if (singleDur <= 0) return [...frames[0].pose];
  const totalDur = singleDur * Math.max(1, repeat);
  if (localMs <= 0) return [...FORMATION_STAND_POSE];
  if (localMs >= totalDur) return [...frames[frames.length - 1].pose];

  const cycleMs = localMs % singleDur;
  let acc = 0;
  let prevPose: readonly number[] =
    localMs >= singleDur ? frames[frames.length - 1].pose : FORMATION_STAND_POSE;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const dur = Math.max(20, f.durationMs);
    if (cycleMs <= acc + dur) {
      const ratio = Math.max(0, Math.min(1, (cycleMs - acc) / dur));
      const out = new Array<number>(16);
      for (let ch = 0; ch < 16; ch++) {
        const a = prevPose[ch] ?? FORMATION_STAND_POSE[ch];
        const b = f.pose[ch] ?? FORMATION_STAND_POSE[ch];
        out[ch] = a + (b - a) * ratio;
      }
      return out;
    }
    acc += dur;
    prevPose = f.pose;
  }
  return [...frames[frames.length - 1].pose];
}

export function formationCueTargets(cue: FormationCueItem, units: readonly FormationRobotUnit[]) {
  return units
    .filter((unit) => cue.targetGroup === "ALL" || cue.targetGroup === unit.groupTag)
    .map((unit, _, targets) => ({
      unit,
      startMs: cue.startMs + computeWaveDelayMs(unit, targets, cue.wavePattern, cue.waveStepMs),
      mirror: unit.mirrorPose && (cue.mirrorRightWing || unit.groupTag !== "右翼"),
    }));
}

export type FormationFleetProgram =
  | { protocol: "udp"; program: CueProgram }
  | { protocol: "tcp"; program: TcpCueProgram };

/** Official vanilla Tonybot groups in the on-site queue recommendations. */
const NATIVE_QUEUE_GROUPS = new Set([0, 9, 10, 19, 27, 48]);

export function compileFormationFleetSteps(
  units: readonly FormationRobotUnit[],
  cues: readonly FormationCueItem[],
  clips: Readonly<Record<string, FormationClip>>,
  roster: readonly DeviceRosterItem[]
): { steps: CueStep[]; error?: string } {
  if (detectFormationCollisions(units).length) {
    return { steps: [], error: "存在机位间距不足 48 cm，调整站位后再编译。" };
  }
  if (!cues.length) return { steps: [], error: "请先排入一个动作。" };

  const steps: CueStep[] = [];
  const boundUnits = new Map<string, string>();
  const boundAddresses = new Map<string, string>();
  for (const cue of cues) {
    const clip = clips[cue.clipId];
    if (!clip?.frames.length) return { steps: [], error: "有动作尚未加载完成。" };
    if (clip.source !== "official" || clip.actionId === undefined ||
        !NATIVE_QUEUE_GROUPS.has(clip.actionId) || clip.safetyTag !== "queue-safe") {
      return { steps: [], error: `《${clip.name}》仅可预演。真机节目支持官方 0、9、10、19、27、48 号动作。` };
    }
    if (!Number.isSafeInteger(cue.startMs) || cue.startMs < 0 ||
        !Number.isSafeInteger(cue.repeat) || cue.repeat < 1 || cue.repeat > 6 ||
        !Number.isSafeInteger(cue.waveStepMs) || cue.waveStepMs < 0) {
      return { steps: [], error: `《${clip.name}》的起始时间、错拍或重复次数无效。` };
    }
    const targets = formationCueTargets(cue, units);
    if (!targets.length) return { steps: [], error: `《${clip.name}》的「${cue.targetGroup}」无机位。` };
    const tiers = new Map<number, string[]>();
    for (const { unit, startMs, mirror } of targets) {
      if (mirror) return { steps: [], error: `《${clip.name}》对 ${unit.name} 启用了镜像。板载动作使用固定姿态，请关闭对应镜像。` };
      const robot = roster.find((entry) => entry.uid === unit.linkedRobotId);
      if (!robot?.enabled || robot.model !== "Tonybot" || !robot.ip.trim()) {
        return { steps: [], error: `请为 ${unit.name} 绑定已启用的 Tonybot。` };
      }
      if ((boundUnits.has(robot.uid) && boundUnits.get(robot.uid) !== unit.id) ||
          (boundAddresses.has(robot.ip) && boundAddresses.get(robot.ip) !== unit.id)) {
        return { steps: [], error: `${robot.alias} 对应多个机位，请修正绑定。` };
      }
      boundUnits.set(robot.uid, unit.id);
      boundAddresses.set(robot.ip, unit.id);
      const holdMs = clip.totalDurationMs;
      for (let i = 0; i < cue.repeat; i += 1) {
        const offsetMs = startMs + i * holdMs;
        const tier = tiers.get(offsetMs) ?? [];
        tier.push(robot.uid);
        tiers.set(offsetMs, tier);
      }
    }
    for (const [offsetMs, targetUids] of tiers) {
      steps.push({
        id: `fs-${cue.id}-${offsetMs}`,
        label: clip.name,
        offsetMs,
        action: clip.actionId,
        actionType: 1,
        targetGroup: cue.targetGroup,
        targetUids,
        holdMs: clip.totalDurationMs,
      });
    }
  }
  steps.sort((a, b) => a.offsetMs - b.offsetMs);
  const ends = new Map<string, number>();
  for (const step of steps) {
    for (const uid of step.targetUids ?? []) {
      if ((ends.get(uid) ?? 0) > step.offsetMs) {
        return { steps: [], error: `《${step.label}》与同一台机器人的上一段动作重叠，请拉开时间轴。` };
      }
      ends.set(uid, step.offsetMs + step.holdMs);
    }
  }
  return { steps };
}

export function makeFormationFleetProgram(
  protocol: FormationFleetProgram["protocol"],
  steps: CueStep[],
  robotCount: number
): FormationFleetProgram {
  const id = `formation-${Date.now()}`;
  const name = `阵列场景 · ${robotCount} 机编排`;
  if (protocol === "udp") {
    return {
      protocol,
      program: { id, name, model: "Tonybot", description: "由阵列场景生成", steps, updatedAt: new Date().toISOString() },
    };
  }
  return {
    protocol,
    program: {
      id,
      name,
      steps: steps.map(({ id, label, offsetMs, targetGroup, targetUids, action, holdMs }) => ({
        id, label, offsetMs, targetGroup, targetUids, actionGroup: action, holdMs,
        durationMs: 0, pose: [],
      })),
    },
  };
}

export const BUILTIN_CUSTOM_CLIPS: Array<{
  id: string;
  name: string;
  robFile: string;
  safetyTag: FormationClip["safetyTag"];
  safetyNote: string;
}> = [
  {
    id: "custom-kemusan",
    name: "巧劲-科目三",
    robFile: "巧劲-科目三.rob",
    safetyTag: "caution",
    safetyNote: "丝滑崴脚摇花手 · 单机仿真记录已收录，适合阵列预演",
  },
  {
    id: "custom-kungfu",
    name: "巧劲-功夫鹤拳",
    robFile: "巧劲-功夫鹤拳.rob",
    safetyTag: "caution",
    safetyNote: "深马步 + 高踹接 41° 大鹏燕式 · 阵列预演",
  },
  {
    id: "custom-dance",
    name: "巧劲-街舞大秀",
    robFile: "巧劲-街舞大秀.rob",
    safetyTag: "caution",
    safetyNote: "超低 Drop + 43° 侧踢 Freeze · 阵列预演",
  },
  {
    id: "custom-popping",
    name: "原创-机械街舞",
    robFile: "原创-机械街舞.rob",
    safetyTag: "caution",
    safetyNote: "Popping 波浪与 Locking 定格 · 阵列预演",
  },
];

export const FORMATION_SHOW_PRESETS: FormationShowPreset[] = [
  {
    id: "preset-kemusan-v5",
    title: "5 机 V 阵 · 《科目三》人浪秀",
    subtitle: "霓虹舞台 · C 位扩散人浪 + 右翼自动镜像花手",
    robotCount: 5,
    scene: "concert",
    layout: "v-shape",
    spacingMeters: 0.62,
    camera: "hero45",
    wavePattern: "center-out",
    waveStepMs: 180,
    mirrorRightWing: true,
    primaryClipId: "custom-kemusan",
  },
  {
    id: "preset-kungfu-grid6",
    title: "6 机矩阵 · 《功夫鹤拳》对称武魂",
    subtitle: "精密实验室 · 2×3 方阵左右镜像高踹燕式",
    robotCount: 6,
    scene: "lab",
    layout: "grid",
    spacingMeters: 0.65,
    camera: "front",
    wavePattern: "sync",
    waveStepMs: 0,
    mirrorRightWing: true,
    primaryClipId: "custom-kungfu",
  },
  {
    id: "preset-dance-arc8",
    title: "8 机半圆 · 《街舞大秀》环绕炸场",
    subtitle: "霓虹舞台 · 左→右人浪接力 + 自动环绕运镜",
    robotCount: 8,
    scene: "concert",
    layout: "arc",
    spacingMeters: 0.58,
    camera: "orbit",
    wavePattern: "left-to-right",
    waveStepMs: 140,
    mirrorRightWing: false,
    primaryClipId: "custom-dance",
  },
  {
    id: "preset-welcome-aisle10",
    title: "10 机红毯 · 双列迎宾礼仪阵列",
    subtitle: "红毯展厅 · 10 机错拍挥手",
    robotCount: 10,
    scene: "redcarpet",
    layout: "aisle",
    spacingMeters: 0.56,
    camera: "low",
    wavePattern: "center-out",
    waveStepMs: 160,
    mirrorRightWing: false,
    primaryClipId: "official-9",
  },
];
