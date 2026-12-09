import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileCode,
  Flame,
  FolderOpen,
  Gauge,
  Hand,
  Layers,
  Maximize2,
  Pause,
  Play,
  Plus,
  Radio,
  Repeat,
  RotateCcw,
  ScanLine,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Square,
  Tag,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import {
  buildRobBytes,
  encryptActionBytes,
  parseRobBuffer,
  type PhysicsTelemetry,
  type StabilityReport,
} from "@avorenq/tonybot-sim";
import { KinematicPuppet2D } from "./KinematicPuppet2D";
import {
  TonybotSim3DViewport,
  type TonybotSim3DHandle,
} from "./TonybotSim3DViewport";
import { sound } from "../lib/sound";
import { api, isTauriRuntime } from "../lib/tauri";
import type {
  FlashBurnReport,
  HidDeviceCandidate,
  HidExperimentalResult,
  OfficialActionIndex,
  RobAction,
  RobFrame,
  SafetyReport,
  ServoMapDocument,
  SpliceSegmentInput,
} from "../types/studio";

export interface ActionStudioViewProps {
  servoMap: ServoMapDocument;
  officialIndex: OfficialActionIndex;
  theme: "dark" | "light";
  isActive?: boolean;
}

const NEUTRAL_POSE = [
  500, 387, 500, 593, 500, 575, 800, 724, 500, 612, 500, 406, 500, 425, 200,
  275,
];

function computeLocalSafetyAudit(act: RobAction): SafetyReport {
  const issues: SafetyReport["issues"] = [];
  if (act.frames.length === 0) {
    issues.push({
      severity: "error",
      frameIndex: null,
      servoId: null,
      code: "EMPTY_ACTION",
      message: "动作帧为空，至少需要 1 帧",
    });
  }
  const somersaultFrames: Array<{ idx: number; extAnkle: boolean }> = [];
  const fwdPikeIndices: number[] = [];
  const backBridgeIndices: number[] = [];

  act.frames.forEach((f, idx) => {
    const p = f.pose;
    const overheadPush = (p[7] ?? 500) <= 80 && (p[15] ?? 500) >= 920;
    const fwdPike = (p[3] ?? 500) >= 780 && (p[11] ?? 500) <= 220;
    const extAnkle = (p[1] ?? 500) <= 150 && (p[9] ?? 500) >= 850;
    const backBridge = (p[3] ?? 500) <= 220 && (p[11] ?? 500) >= 780;
    if (fwdPike) fwdPikeIndices.push(idx);
    if (backBridge) backBridgeIndices.push(idx);
    if (overheadPush && fwdPike) somersaultFrames.push({ idx, extAnkle });

    if (f.durationMs < 20) {
      issues.push({
        severity: "error",
        frameIndex: idx,
        servoId: null,
        code: "DURATION_TOO_SHORT",
        message: `第 #${idx + 1} 帧时长 ${f.durationMs}ms 过短（< 20ms）`,
      });
    } else if (f.durationMs < 40) {
      issues.push({
        severity: "warning",
        frameIndex: idx,
        servoId: null,
        code: "DURATION_FAST",
        message: `第 #${idx + 1} 帧时长 ${f.durationMs}ms 较快，请确认舵机响应`,
      });
    }
    for (let ch = 0; ch < 16; ch++) {
      const val = f.pose[ch] ?? 500;
      if (val < 0 || val > 1000) {
        issues.push({
          severity: "error",
          frameIndex: idx,
          servoId: ch + 1,
          code: "OUT_OF_RANGE",
          message: `第 #${idx + 1} 帧 ID${ch + 1} 数值 ${val} 超出 0..1000 行程`,
        });
      }
      if (idx > 0) {
        const prev = act.frames[idx - 1].pose[ch] ?? 500;
        const delta = Math.abs(val - prev);
        if (delta > 350 && f.durationMs < 220) {
          issues.push({
            severity: "warning",
            frameIndex: idx,
            servoId: ch + 1,
            code: "HIGH_VELOCITY",
            message: `第 #${idx + 1} 帧 ID${ch + 1} 在 ${f.durationMs}ms 内跳变 ${delta}（建议拉长时长）`,
          });
        }
      }
    }
  });

  for (const hit of somersaultFrames) {
    issues.push({
      severity: "error",
      frameIndex: hit.idx,
      servoId: null,
      code: "HEAD_NECK_INVERSION_HAZARD",
      message: `第 #${hit.idx + 1} 帧触发倒立/滚翻头颈承重高危姿态（双肩过顶推地 + 极限前倾折髋${hit.extAnkle ? " + 极限前倾踝压" : ""}）：实机已验证此类动作对机体伤害极大，已造成头部/颈部转动马达损坏，禁止带头或无厚软垫直上真机`,
    });
  }

  const lowerName = act.name.toLowerCase();
  if (
    somersaultFrames.length === 0 &&
    ["前滚翻", "后滚翻", "空翻", "somersault", "frontflip", "backflip"].some((kw) =>
      lowerName.includes(kw)
    )
  ) {
    issues.push({
      severity: "error",
      frameIndex: null,
      servoId: null,
      code: "HEAD_NECK_INVERSION_HAZARD",
      message:
        "动作名称属于倒立滚翻类高危动作：实机已证实会压损头部/颈部转动马达，禁止未拆除头部组件或无厚软垫保护下直接上真机",
    });
  }

  if (
    somersaultFrames.length === 0 &&
    fwdPikeIndices.some((a) => backBridgeIndices.some((b) => Math.abs(a - b) <= 5))
  ) {
    issues.push({
      severity: "warning",
      frameIndex: null,
      servoId: null,
      code: "GROUND_RECOVERY_CHASSIS_IMPACT",
      message:
        "检测到地面倒地/后桥翻身姿态切换：请铺设软垫并留意头部/颈部舵机与背壳触地冲击",
    });
  }

  const errorCount = issues.filter((i) => i.severity === "error").length;
  const warningCount = issues.filter((i) => i.severity === "warning").length;
  return {
    safe: errorCount === 0,
    frameCount: act.frames.length,
    totalDurationMs: act.frames.reduce((s, f) => s + f.durationMs, 0),
    errorCount,
    warningCount,
    issues,
  };
}

const JOINT_GROUPS = [
  { key: "r_leg", label: "右腿", from: 1, to: 5, color: "var(--accent-2)" },
  { key: "l_arm", label: "左臂", from: 6, to: 8, color: "var(--purple)" },
  { key: "l_leg", label: "左腿", from: 9, to: 13, color: "var(--warn)" },
  { key: "r_arm", label: "右臂", from: 14, to: 16, color: "var(--accent)" },
] as const;

function makeFrame(
  index: number,
  durationMs = 500,
  pose = [...NEUTRAL_POSE]
): RobFrame {
  return {
    index,
    durationMs,
    reservedA: 0,
    reservedB: 0,
    pose,
    extraChannels: Array.from({ length: 24 }, () => [0x5555, 0, 0]),
  };
}

export const ActionStudioView: React.FC<ActionStudioViewProps> = ({
  servoMap,
  officialIndex,
  theme,
  isActive = true,
}) => {
  // ---- Action / timeline state -------------------------------------------
  const [action, setAction] = useState<RobAction>({
    name: "custom-stand",
    tag: "PLAIN",
    headerVersion: 2,
    headerReserved: 0,
    frames: [makeFrame(0, 600)],
  });
  const [selectedFrameIdx, setSelectedFrameIdx] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isLooping, setIsLooping] = useState<boolean>(false);
  const [playSpeed, setPlaySpeed] = useState<number>(1);
  // 连续插补播放时的过渡姿态；非播放状态为 null。
  const [playbackPose, setPlaybackPose] = useState<number[] | null>(null);

  // ---- 3D viewport / telemetry state -------------------------------------
  const [renderMode, setRenderMode] = useState<
    "3d-physics" | "3d-fk" | "2d"
  >("3d-physics");
  const [telemetry, setTelemetry] = useState<PhysicsTelemetry | null>(null);
  const [fkStability, setFkStability] = useState<StabilityReport | null>(null);
  const [floorMode, setFloorMode] = useState<boolean>(false);
  const [overlayOn, setOverlayOn] = useState<boolean>(true);
  const [labelsOn, setLabelsOn] = useState<boolean>(false);
  const [resetToken, setResetToken] = useState<number>(0);

  // ---- Physics hot-tune panel state --------------------------------------
  const [physicsPanelOpen, setPhysicsPanelOpen] = useState<boolean>(false);
  const [gravityY, setGravityY] = useState<number>(-9.81);
  const [groundFriction, setGroundFriction] = useState<number>(0.95);
  const [stiffnessScale, setStiffnessScale] = useState<number>(1.0);
  const [servoHoldEnabled, setServoHoldEnabled] = useState<boolean>(false);
  const [focusedChannel, setFocusedChannel] = useState<number | undefined>(
    undefined
  );
  const simRef = useRef<TonybotSim3DHandle | null>(null);
  const physicsPopoverRef = useRef<HTMLDivElement | null>(null);
  const physicsToggleBtnRef = useRef<HTMLButtonElement | null>(null);
  const frameBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // ---- Panel state --------------------------------------------------------
  const [leftOpen, setLeftOpen] = useState<boolean>(true);
  const [leftTab, setLeftTab] = useState<"library" | "splice" | "file">(
    "library"
  );
  const [rightOpen, setRightOpen] = useState<boolean>(true);
  const [rightTab, setRightTab] = useState<
    "joints" | "hardware" | "teaching"
  >("joints");

  // ---- Library / splice / file state -------------------------------------
  const [activeLibTab, setActiveLibTab] = useState<
    "bundled_rob" | "official_json"
  >(() => (isTauriRuntime() ? "bundled_rob" : "official_json"));
  const [bundledRobFiles, setBundledRobFiles] = useState<string[]>([]);
  const [bundledQuery, setBundledQuery] = useState<string>("");
  const [bundledCategory, setBundledCategory] = useState<string>("ALL");
  const [officialQuery, setOfficialQuery] = useState<string>("");
  const [officialCategory, setOfficialCategory] = useState<string>("ALL");
  const [spliceQueue, setSpliceQueue] = useState<SpliceSegmentInput[]>([]);
  const [safety, setSafety] = useState<SafetyReport | null>(null);
  const [encryptOnExport, setEncryptOnExport] = useState<boolean>(false);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const dragDepthRef = useRef<number>(0);

  // ---- Hardware / HID state ----------------------------------------------
  const [isWiredPlaying, setIsWiredPlaying] = useState<boolean>(false);
  const [wiredPort, setWiredPort] = useState<string>("COM5");
  const [availablePorts, setAvailablePorts] = useState<string[]>([]);
  const [hidCandidates, setHidCandidates] = useState<HidDeviceCandidate[]>([]);
  const [selectedHidPath, setSelectedHidPath] = useState<string>("");
  const [hidDryRun, setHidDryRun] = useState<boolean>(true);
  const [hidLog, setHidLog] = useState<HidExperimentalResult | null>(null);
  const [burnGroupId, setBurnGroupId] = useState<number>(120);
  const [burnReport, setBurnReport] = useState<FlashBurnReport | null>(null);
  const [isBurning, setIsBurning] = useState<boolean>(false);
  const [isHandTeachingActive, setIsHandTeachingActive] =
    useState<boolean>(false);
  const [servoOffsets, setServoOffsets] = useState<Record<number, number>>({});
  const [statusMsg, setStatusMsg] = useState<string>("");

  // ---- Derived values -----------------------------------------------------
  const totalDurationMs = useMemo(
    () => action.frames.reduce((sum, f) => sum + f.durationMs, 0),
    [action.frames]
  );

  const frameVelocities = useMemo(
    () =>
      action.frames.map((frame, idx) => {
        if (idx === 0) return 0;
        const prev = action.frames[idx - 1];
        let maxDelta = 0;
        for (let c = 0; c < 16; c++) {
          const d = Math.abs((frame.pose[c] ?? 500) - (prev.pose[c] ?? 500));
          if (d > maxDelta) maxDelta = d;
        }
        return maxDelta;
      }),
    [action.frames]
  );

  const filteredBundledRob = useMemo(() => {
    const q = bundledQuery.trim().toLowerCase();
    return bundledRobFiles.filter((f) => {
      if (q && !f.toLowerCase().includes(q)) return false;
      if (bundledCategory === "DANCE") {
        return (
          f.includes("舞") ||
          f.includes("STYLE") ||
          f.includes("Song") ||
          f.includes("baby") ||
          f.includes("苹果") ||
          f.includes("爽")
        );
      }
      if (bundledCategory === "FIGHT") {
        return (
          f.includes("拳") ||
          f.includes("踢") ||
          f.includes("射门") ||
          f.includes("捶胸")
        );
      }
      if (bundledCategory === "STEP") {
        return (
          f.includes("前") ||
          f.includes("退") ||
          f.includes("转") ||
          f.includes("立正") ||
          f.includes("滑")
        );
      }
      if (bundledCategory === "CARRY") {
        return (
          f.includes("抓") ||
          f.includes("夹") ||
          f.includes("放") ||
          f.includes("头顶")
        );
      }
      return true;
    });
  }, [bundledRobFiles, bundledQuery, bundledCategory]);

  const officialBySlug = useMemo(() => {
    const m = new Map<string, (typeof officialIndex.actions)[number]>();
    for (const a of officialIndex.actions) m.set(a.slug, a);
    return m;
  }, [officialIndex]);

  const filteredOfficial = useMemo(() => {
    const q = officialQuery.trim().toLowerCase();
    return officialIndex.actions.filter((a) => {
      if (officialCategory !== "ALL" && a.category !== officialCategory) {
        return false;
      }
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.slug.toLowerCase().includes(q) ||
        String(a.id).includes(q) ||
        a.category.toLowerCase().includes(q)
      );
    });
  }, [officialIndex, officialQuery, officialCategory]);

  const currentFrame = action.frames[selectedFrameIdx] ?? action.frames[0];
  const is3D = renderMode !== "2d";
  // 3D 物理 / 3D FK / 2D 骨骼共用同一插补姿态，保证播放时三者同步顺滑。
  const displayPose =
    isPlaying && playbackPose ? playbackPose : currentFrame.pose;

  const marginMeters =
    renderMode === "3d-fk"
      ? fkStability?.stabilityMarginMeters
      : telemetry?.stability.stabilityMarginMeters;
  const marginMm =
    marginMeters === undefined ? null : marginMeters * 1000;
  const tiltDeg =
    renderMode === "3d-physics" ? telemetry?.torsoTiltDeg : undefined;
  const clipMm =
    renderMode === "3d-physics" && telemetry
      ? telemetry.maxSelfPenetrationMeters * 1000
      : null;
  const groundedFeet =
    renderMode === "3d-fk"
      ? fkStability?.groundedFeet
      : telemetry?.feetGrounded;
  const groundLabel =
    !groundedFeet || groundedFeet.length === 0
      ? "悬空"
      : groundedFeet.length === 2
      ? "L+R"
      : groundedFeet.includes("l_foot")
      ? "L"
      : "R";

  // ---- Shared action helpers ---------------------------------------------
  const applyLoadedAction = (next: RobAction, message: string) => {
    setAction(next);
    setIsPlaying(false);
    setPlaybackPose(null);
    setSelectedFrameIdx(0);
    setEncryptOnExport(next.tag === "EYPT");
    setResetToken((t) => t + 1);
    setStatusMsg(message);
  };

  const updateCurrentFrame = (updater: (f: RobFrame) => RobFrame) => {
    setAction((prev) => ({
      ...prev,
      frames: prev.frames.map((f, idx) =>
        idx === selectedFrameIdx ? updater(f) : f
      ),
    }));
  };

  const updateServo = (channel: number, value: number) => {
    const clamped = Math.max(0, Math.min(1000, Math.round(value)));
    sound.servoTick();
    updateCurrentFrame((f) => {
      const nextPose = [...f.pose];
      nextPose[channel] = clamped;
      return { ...f, pose: nextPose };
    });
  };

  // 基于实机对称安装物理标定（立正/捶胸/展臂验证）：
  // 全部 8 对左右镜像舵机的脉冲增量互为相反数：target = target.neutral - (srcVal - src.neutral)。
  // 立正姿态（STAND_POSE / NEUTRAL_POSE）镜像后完全不变。
  const handleMirrorPose = () => {
    const entries = servoMap.servos;
    const byId = new Map(entries.map((s) => [s.id, s]));
    updateCurrentFrame((f) => {
      const nextPose = [...f.pose];
      for (const src of entries) {
        const target = byId.get(src.mirror_id);
        if (!target || target.id === src.id) continue;
        const srcVal = f.pose[src.channel] ?? src.neutral;
        const mirrored = Math.max(
          0,
          Math.min(1000, Math.round(target.neutral - (srcVal - src.neutral)))
        );
        nextPose[target.channel] = mirrored;
      }
      return { ...f, pose: nextPose };
    });
    setStatusMsg("已完成本帧左右对称镜像");
    sound.click(1250);
  };

  const addFrame = (duplicateCurrent: boolean) => {
    const basePose =
      duplicateCurrent && currentFrame ? [...currentFrame.pose] : [...NEUTRAL_POSE];
    const dur =
      duplicateCurrent && currentFrame ? currentFrame.durationMs : 500;
    const insertAt = selectedFrameIdx + 1;
    setAction((prev) => {
      const nextFrames = [...prev.frames];
      nextFrames.splice(insertAt, 0, makeFrame(insertAt, dur, basePose));
      return {
        ...prev,
        frames: nextFrames.map((f, idx) => ({ ...f, index: idx })),
      };
    });
    setSelectedFrameIdx(insertAt);
    sound.click(1100);
  };

  const deleteFrame = (idx: number) => {
    if (action.frames.length <= 1) return;
    setAction((prev) => ({
      ...prev,
      frames: prev.frames
        .filter((_, i) => i !== idx)
        .map((f, i) => ({ ...f, index: i })),
    }));
    setSelectedFrameIdx((prev) =>
      Math.max(0, Math.min(prev, action.frames.length - 2))
    );
    sound.click(700);
  };

  // ---- File / library handlers -------------------------------------------
  const loadRobFile = async (file: File) => {
    try {
      const buffer = await file.arrayBuffer();
      const baseName = file.name.replace(/\.rob$/i, "");
      let parsed: RobAction;
      if (isTauriRuntime()) {
        const bytes = Array.from(new Uint8Array(buffer));
        parsed = await api.robParseBytes(bytes, baseName);
      } else {
        // Web 预览模式：纯前端解析 ACT-40（PLAIN / EYPT），无需桌面端。
        const rob = parseRobBuffer(buffer);
        parsed = {
          name: baseName,
          tag: rob.tag === "EYPT" ? "EYPT" : "PLAIN",
          headerVersion: 2,
          headerReserved: 0,
          frames: rob.frames.map((f, idx) =>
            makeFrame(idx, f.durationMs ?? f.duration, [...f.pose])
          ),
        };
      }
      applyLoadedAction(
        parsed,
        `已加载 ${file.name}（${parsed.tag} · ${parsed.frames.length} 帧）`
      );
      sound.success();
    } catch (err) {
      setStatusMsg(`解析 .rob 失败：${String(err)}`);
      sound.alert();
    }
  };

  const handleOpenRobFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void loadRobFile(file);
    e.target.value = "";
  };

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDragging(true);
  };
  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
  };
  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDragging(false);
  };
  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void loadRobFile(file);
  };

  const handleLoadBundledRob = async (filename: string) => {
    sound.click(900);
    try {
      const act = await api.robLoadBundledAction(filename);
      applyLoadedAction(
        act,
        `已载入原版动作「${act.name}」（${act.tag} · ${act.frames.length} 帧）`
      );
      sound.success();
    } catch (err) {
      setStatusMsg(`载入动作失败：${String(err)}`);
    }
  };

  const handleLoadOfficial = async (slug: string) => {
    try {
      const official = isTauriRuntime()
        ? await api.robLoadOfficialAction(slug)
        : await fetch(`/tonybot-data/official-actions/actions/${encodeURIComponent(slug)}.json`).then(
            (r) => {
              if (!r.ok) throw new Error(`HTTP ${r.status}`);
              return r.json();
            }
          );
      applyLoadedAction(
        {
          name: official.name,
          tag: official.source_tag === "EYPT" ? "EYPT" : "PLAIN",
          headerVersion: 2,
          headerReserved: 0,
          frames: official.frames.map((f: { duration: number; pose: number[] }, idx: number) =>
            makeFrame(idx, f.duration, [...f.pose])
          ),
        },
        `已载入官方动作「${official.name}」（${official.frame_count} 帧）`
      );
      sound.success();
    } catch (err) {
      setStatusMsg(`载入官方动作失败：${String(err)}`);
    }
  };

  const handleExportRob = async () => {
    try {
      const plainFrames = action.frames.map((f) => ({
        duration: f.durationMs,
        durationMs: f.durationMs,
        pose: f.pose,
      }));
      const outBytes: Uint8Array = isTauriRuntime()
        ? new Uint8Array(await api.robExportBytes(action, encryptOnExport))
        : encryptOnExport
        ? encryptActionBytes(buildRobBytes(plainFrames))
        : buildRobBytes(plainFrames);
      const blob = new Blob([new Uint8Array(outBytes)], {
        type: "application/octet-stream",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${action.name || "action"}.rob`;
      a.click();
      URL.revokeObjectURL(url);
      sound.success();
      setStatusMsg(
        `已导出 ${action.name}.rob（${encryptOnExport ? "EYPT 加密" : "PLAIN"} · ${
          action.frames.length
        } 帧）`
      );
    } catch (err) {
      setStatusMsg(`导出失败：${String(err)}`);
    }
  };

  const handleAuditNow = async () => {
    if (!isTauriRuntime()) {
      setSafety(computeLocalSafetyAudit(action));
      sound.ping();
      setStatusMsg("已完成前端安全规则审计（Web 预览模式）");
      return;
    }
    try {
      setSafety(await api.robAuditAction(action));
      sound.ping();
    } catch (err) {
      setStatusMsg(`审计失败：${String(err)}`);
    }
  };

  const handleCompileSplice = async () => {
    if (spliceQueue.length === 0) return;
    try {
      let merged: RobAction;
      if (isTauriRuntime()) {
        merged = await api.robSpliceOfficial(
          `${action.name || "spliced"}-mix`,
          spliceQueue
        );
      } else {
        const frames: RobFrame[] = [];
        for (const seg of spliceQueue) {
          const resp = await fetch(
            `/tonybot-data/official-actions/actions/${encodeURIComponent(seg.actionSlug)}.json`
          );
          if (!resp.ok) throw new Error(`HTTP ${resp.status} (${seg.actionSlug})`);
          const official = (await resp.json()) as {
            frames: Array<{ duration: number; pose: number[] }>;
          };
          const rep = Math.max(1, Math.min(20, Math.round(seg.repeat || 1)));
          const scale = Math.max(0.25, Math.min(3, seg.speedScale || 1));
          for (let r = 0; r < rep; r++) {
            for (const f of official.frames) {
              const dur = Math.max(20, Math.min(5000, Math.round(f.duration / scale)));
              frames.push(makeFrame(frames.length, dur, [...f.pose]));
            }
          }
        }
        if (frames.length === 0) throw new Error("未解析到任何有效动作帧");
        merged = {
          name: `${action.name || "spliced"}-mix`,
          tag: "PLAIN",
          headerVersion: 2,
          headerReserved: 0,
          frames,
        };
      }
      applyLoadedAction(merged, `拼接生成 ${merged.frames.length} 帧动作`);
      sound.success();
    } catch (err) {
      setStatusMsg(`拼接失败：${String(err)}`);
      sound.alert();
    }
  };

  // ---- 3D viewport quick controls ----------------------------------------
  const handleResetPhysics = () => {
    simRef.current?.resetPhysics();
    setTelemetry(null);
    sound.click(700);
  };
  const handleToggleFloor = () => {
    const next = !floorMode;
    setFloorMode(next);
    simRef.current?.setFloorMode(next);
    setStatusMsg(
      next ? "地板模式已开启（防倒地断电）" : "地板模式已关闭（跌倒自动断电）"
    );
    sound.click(1250);
  };
  const handleForwardPush = () => {
    simRef.current?.applyForwardPush();
    sound.click(1500);
    setStatusMsg("已施加前向扰动脉冲，观察物理恢复");
  };
  const handleSidePush = () => {
    simRef.current?.applySidePush();
    sound.click(1500);
    setStatusMsg("已施加侧向扰动脉冲，观察物理恢复");
  };
  const handleResetPhysicsConfig = () => {
    setGravityY(-9.81);
    setGroundFriction(0.95);
    setStiffnessScale(1.0);
    setServoHoldEnabled(false);
    simRef.current?.resetPhysicsConfig();
    setStatusMsg("物理参数已恢复默认（重力 -9.81 / 摩擦 0.95 / 刚度 1.0x）");
    sound.click(700);
  };
  const handleToggleOverlay = () => {
    const next = !overlayOn;
    setOverlayOn(next);
    simRef.current?.setOverlayVisible(next);
  };
  const handleToggleLabels = () => {
    setLabelsOn(simRef.current?.toggleLabels() ?? false);
  };
  const handleResetView = () => {
    simRef.current?.resetView();
    sound.click(1050);
  };

  // ---- Hardware handlers --------------------------------------------------
  const refreshPorts = async () => {
    try {
      const ports = await api.esp32ListPorts();
      const names = ports.map((p) => p.portName);
      setAvailablePorts(names);
      const esp = ports.find((p) => p.likelyEsp32);
      if (esp) setWiredPort(esp.portName);
      else if (names.length > 0 && !names.includes(wiredPort)) {
        setWiredPort(names[0]);
      }
      sound.ping();
      setStatusMsg(`已扫描到 ${names.length} 个串口`);
    } catch (err) {
      setStatusMsg(`串口扫描失败：${String(err)}`);
    }
  };

  const handleWiredPlay = async () => {
    if (isWiredPlaying) {
      try {
        await api.esp32AbortWiredPlay();
        setStatusMsg("已发送有线播放中止信号");
      } catch (e) {
        setStatusMsg(`中止失败: ${e}`);
      }
      setIsWiredPlaying(false);
      return;
    }

    if (!wiredPort) {
      setStatusMsg("请先选择 ESP32 串口（如 COM5 或 /dev/ttyUSB0）");
      return;
    }

    setIsWiredPlaying(true);
    setStatusMsg(`正在通过 ${wiredPort} 实时串流播放《${action.name}》...`);
    sound.click(1500);
    try {
      const rep = await api.esp32PlayRobWired(
        wiredPort,
        115200,
        action,
        playSpeed,
        isLooping ? 3 : 1
      );
      if (rep.aborted) {
        setStatusMsg(
          `有线播放已中止（已执行 ${rep.framesPlayed}/${rep.totalFrames} 帧）`
        );
      } else {
        setStatusMsg(
          `[OK] 实机播放完成！${rep.framesPlayed} 帧 · ${(rep.elapsedMs / 1000).toFixed(2)}s`
        );
        sound.success();
      }
    } catch (e) {
      setStatusMsg(`实机有线播放失败: ${e}`);
      sound.alert();
    } finally {
      setIsWiredPlaying(false);
    }
  };

  const refreshHid = async () => {
    try {
      const list = await api.hidProbeCandidates();
      setHidCandidates(list);
      if (list.length > 0 && !selectedHidPath) {
        const hint = list.find((d) => d.hiwonderHint) ?? list[0];
        setSelectedHidPath(hint.path);
      }
      sound.ping();
      setStatusMsg(`USB-HID 探测到 ${list.length} 个硬件节点`);
    } catch (err) {
      setStatusMsg(`HID 探测失败：${String(err)}`);
    }
  };

  const handleBurnToFlash = async () => {
    if (burnGroupId < 0 || burnGroupId > 230) {
      setStatusMsg("动作组编号必须在 0 ~ 230 之间");
      return;
    }
    setIsBurning(true);
    sound.click(800);
    try {
      const rep = await api.hidBurnActionToFlash(
        selectedHidPath || null,
        burnGroupId,
        action,
        hidDryRun
      );
      setBurnReport(rep);
      if (rep.ok) {
        sound.success();
        setStatusMsg(
          `[OK] 动作组 #${burnGroupId} Flash 烧录完成（${rep.message}）`
        );
      } else {
        setStatusMsg(`[ERR] 动作组烧录失败：${rep.message}`);
      }
    } catch (err) {
      setStatusMsg(`烧录异常：${String(err)}`);
    } finally {
      setIsBurning(false);
    }
  };

  const handleEraseAction = async () => {
    if (!window.confirm(`确定要擦除控制板 Flash 内动作组 #${burnGroupId} 吗？`)) {
      return;
    }
    try {
      const res = await api.hidEraseActionGroup(
        selectedHidPath || null,
        burnGroupId,
        hidDryRun
      );
      setHidLog(res);
      sound.ping();
      setStatusMsg(`动作组擦除命令已发送：${res.statusMessage}`);
    } catch (err) {
      setStatusMsg(`擦除动作组失败：${String(err)}`);
    }
  };

  const handleRunActionGroup = async () => {
    try {
      const res = await api.hidExperimentalActionRun(
        selectedHidPath || null,
        burnGroupId,
        1,
        hidDryRun
      );
      setHidLog(res);
      sound.ping();
      setStatusMsg(`动作组 #${burnGroupId} 已下发${hidDryRun ? "（干跑）" : ""}`);
    } catch (err) {
      setStatusMsg(`运行动作组失败：${String(err)}`);
    }
  };

  const handleHidStop = async () => {
    try {
      const res = await api.hidExperimentalStop(
        selectedHidPath || null,
        hidDryRun
      );
      setHidLog(res);
      sound.alert();
      setStatusMsg("已下发急停指令");
    } catch (err) {
      setStatusMsg(`急停失败：${String(err)}`);
    }
  };

  const handleToggleHandTeaching = async () => {
    sound.click(1000);
    try {
      const allServos = Array.from({ length: 16 }, (_, i) => i + 1);
      const res = await api.hidExperimentalUnload(
        selectedHidPath || null,
        allServos,
        hidDryRun
      );
      setHidLog(res);
      setIsHandTeachingActive(true);
      sound.ping();
      setStatusMsg("手掰示教已开启：16 舵机已卸力，可物理掰动关节");
    } catch (err) {
      setStatusMsg(`开启手掰示教失败：${String(err)}`);
    }
  };

  const handleCaptureHandPose = async () => {
    sound.click(1200);
    try {
      const allServos = Array.from({ length: 16 }, (_, i) => i + 1);
      const items = await api.hidCaptureHandTeaching(
        selectedHidPath || null,
        allServos,
        hidDryRun
      );
      const capturedPose = [...NEUTRAL_POSE];
      for (const it of items) {
        if (it.id >= 1 && it.id <= 16) capturedPose[it.id - 1] = it.position;
      }
      const insertAt = selectedFrameIdx + 1;
      setAction((prev) => {
        const nextFrames = [...prev.frames];
        nextFrames.splice(insertAt, 0, makeFrame(insertAt, 500, capturedPose));
        return {
          ...prev,
          frames: nextFrames.map((f, idx) => ({ ...f, index: idx })),
        };
      });
      setSelectedFrameIdx(insertAt);
      setIsHandTeachingActive(false);
      sound.success();
      setStatusMsg(`已捕获手掰姿态并插入第 #${insertAt + 1} 关键帧`);
    } catch (err) {
      setStatusMsg(`捕获姿态失败：${String(err)}`);
    }
  };

  const handleReadOffsets = async () => {
    try {
      const allServos = Array.from({ length: 16 }, (_, i) => i + 1);
      const items = await api.hidReadServoOffsets(
        selectedHidPath || null,
        allServos,
        hidDryRun
      );
      const map: Record<number, number> = {};
      items.forEach((it) => {
        map[it.id] = it.offset;
      });
      setServoOffsets(map);
      sound.success();
      setStatusMsg("已读取舵机 Flash 硬件零位偏差");
    } catch (err) {
      setStatusMsg(`读取偏差失败：${String(err)}`);
    }
  };

  const handleSaveOffsets = async () => {
    try {
      const allServos = Array.from({ length: 16 }, (_, i) => i + 1);
      const res = await api.hidSaveServoOffsets(
        selectedHidPath || null,
        allServos,
        hidDryRun
      );
      setHidLog(res);
      sound.success();
      setStatusMsg("零位偏差已固化写入 MM32 Flash");
    } catch (err) {
      setStatusMsg(`固化偏差失败：${String(err)}`);
    }
  };

  // ---- Effects ------------------------------------------------------------
  useEffect(() => {
    if (!isTauriRuntime()) {
      setSafety(computeLocalSafetyAudit(action));
      return;
    }
    void api.robAuditAction(action).then(setSafety).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action]);

  useEffect(() => {
    if (!isActive && isPlaying) {
      setIsPlaying(false);
      setPlaybackPose(null);
    }
  }, [isActive, isPlaying]);

  useEffect(() => {
    if (renderMode !== "3d-physics") setPhysicsPanelOpen(false);
  }, [renderMode]);

  useEffect(() => {
    if (!physicsPanelOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        !physicsPopoverRef.current?.contains(target) &&
        !physicsToggleBtnRef.current?.contains(target)
      ) {
        setPhysicsPanelOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPhysicsPanelOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onEsc);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onEsc);
    };
  }, [physicsPanelOpen]);

  useEffect(() => {
    const btn = frameBtnRefs.current[selectedFrameIdx];
    btn?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [selectedFrameIdx]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    void api.robListBundledActions().then(setBundledRobFiles).catch(() => {});
    void refreshPorts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (resetToken === 0) return;
    simRef.current?.resetPhysics();
  }, [resetToken]);

  // 60fps 连续插补播放：在 durationMs / playSpeed 内从上一帧平滑过渡到本帧。
  useEffect(() => {
    if (!isPlaying || action.frames.length === 0) {
      if (action.frames.length === 0) setIsPlaying(false);
      setPlaybackPose(null);
      return;
    }
    const frames = action.frames;
    const idx = Math.min(selectedFrameIdx, frames.length - 1);
    const target = frames[idx];
    const prev =
      frames[idx > 0 ? idx - 1 : isLooping ? frames.length - 1 : idx];
    const duration = Math.max(30, target.durationMs / playSpeed);
    const fromPose = prev?.pose ?? target.pose;
    const toPose = target.pose;
    const startedAt = performance.now();
    let raf = 0;

    const tick = (now: number) => {
      const t = Math.min(1, (now - startedAt) / duration);
      setPlaybackPose(
        toPose.map((v, c) => {
          const from = fromPose[c] ?? v;
          return from + (v - from) * t;
        })
      );
      if (t < 1) {
        raf = requestAnimationFrame(tick);
        return;
      }
      // 本帧播完：清空过渡姿态，自动推进（或循环 / 停止）。
      setPlaybackPose(null);
      if (idx + 1 < frames.length) {
        setSelectedFrameIdx(idx + 1);
      } else if (isLooping) {
        setSelectedFrameIdx(0);
      } else {
        setIsPlaying(false);
      }
    };

    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      setPlaybackPose(null);
    };
  }, [isPlaying, selectedFrameIdx, action.frames, playSpeed, isLooping]);

  // 全局快捷键：仅在当前 Tab 激活且焦点不在输入控件时生效。
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (
        el &&
        (el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          el.tagName === "SELECT" ||
          el.isContentEditable)
      ) {
        return;
      }
      switch (e.code) {
        case "Space":
          e.preventDefault();
          setPlaybackPose(null);
          setIsPlaying((prev) => {
            if (!prev && selectedFrameIdx >= action.frames.length - 1) {
              setSelectedFrameIdx(0);
            }
            return !prev;
          });
          sound.click(1300);
          break;
        case "ArrowLeft":
          e.preventDefault();
          setIsPlaying(false);
          setPlaybackPose(null);
          setSelectedFrameIdx((i) => Math.max(0, i - 1));
          sound.click(900);
          break;
        case "ArrowRight":
          e.preventDefault();
          setIsPlaying(false);
          setPlaybackPose(null);
          setSelectedFrameIdx((i) =>
            Math.min(action.frames.length - 1, i + 1)
          );
          sound.click(1000);
          break;
        case "KeyR":
          if (renderMode === "3d-physics") {
            e.preventDefault();
            simRef.current?.resetPhysics();
            setTelemetry(null);
            sound.click(700);
          }
          break;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isActive, action.frames.length, selectedFrameIdx, renderMode]);

  const quickBtn = (
    title: string,
    active: boolean,
    onClick: () => void,
    children: React.ReactNode
  ) => (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className="ios-btn ios-btn-pill !p-1.5"
      style={
        active
          ? { background: "var(--accent-soft)", color: "var(--accent)" }
          : undefined
      }
    >
      {children}
    </button>
  );

  const physSlider = (
    label: string,
    value: number,
    min: number,
    max: number,
    step: number,
    display: string,
    onChange: (v: number) => void
  ) => (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[10px]">
        <span className="text-[var(--muted)]">{label}</span>
        <span className="font-mono font-semibold text-[var(--text)]">
          {display}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="ios-slider w-full"
      />
    </div>
  );

  return (
    <div
      className="relative w-full h-full overflow-hidden bg-[var(--bg)] text-[var(--text)]"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* ===== Full-bleed spatial canvas ===== */}
      <div className="absolute inset-0 z-0">
        {renderMode === "2d" ? (
          <div
            className={`w-full h-full flex items-center justify-center pt-[62px] pb-[118px] transition-[padding] duration-200 ${
              leftOpen ? "pl-[316px]" : "pl-4"
            } ${rightOpen ? "pr-[330px]" : "pr-4"}`}
          >
            <KinematicPuppet2D
              pose={displayPose}
              servoMap={servoMap}
              selectedServoChannel={focusedChannel}
              onSelectServo={setFocusedChannel}
              onChangeServo={updateServo}
              className="w-full max-w-[780px] h-full max-h-[600px]"
            />
          </div>
        ) : (
          <TonybotSim3DViewport
            ref={simRef}
            pose={displayPose}
            mode={renderMode === "3d-physics" ? "physics" : "fk"}
            theme={theme}
            actionName={action.name}
            isActive={isActive}
            onTelemetryChange={setTelemetry}
            onFkStabilityChange={setFkStability}
            onFloorModeAutoChange={setFloorMode}
            onFallback2D={() => setRenderMode("2d")}
          />
        )}
      </div>

      {/* ===== Top-center floating status capsule ===== */}
      <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 ios-glass rounded-full px-2 py-1 flex items-center gap-2 whitespace-nowrap">
        <div className="ios-seg !p-0.5">
          {(
            [
              { id: "3d-physics", label: "3D 物理" },
              { id: "3d-fk", label: "3D FK" },
              { id: "2d", label: "2D 骨骼" },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                setRenderMode(m.id);
                sound.click(m.id === "3d-physics" ? 1400 : 1200);
              }}
              className={`ios-seg-btn !px-2.5 !py-1 !text-[11px] ${
                renderMode === m.id ? "active" : ""
              }`}
            >
              {m.id === "2d" && <ScanLine className="w-3 h-3" />}
              {m.label}
            </button>
          ))}
        </div>

        {is3D && (
          <>
            <span className="h-4 w-px bg-[var(--line)]" />
            <Gauge className="w-3.5 h-3.5 text-[var(--muted)]" />
            <span className="text-[11px] text-[var(--muted)]">
              倾角{" "}
              <b className="font-mono font-semibold text-[var(--text)]">
                {tiltDeg === undefined ? "—" : tiltDeg.toFixed(1)}°
              </b>
            </span>
            <span className="text-[11px] text-[var(--muted)]">
              裕度{" "}
              <b
                className="font-mono font-semibold"
                style={{
                  color:
                    marginMm !== null && marginMm < 0
                      ? "var(--danger)"
                      : "var(--text)",
                }}
              >
                {marginMm === null
                  ? "—"
                  : `${marginMm >= 0 ? "+" : ""}${marginMm.toFixed(1)}`}
              </b>{" "}
              mm
            </span>
            {clipMm !== null && (
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-mono font-semibold ${
                  clipMm >= 4.0 ? "text-white" : "text-[var(--muted)]"
                }`}
                style={
                  clipMm >= 4.0
                    ? { background: "var(--danger)" }
                    : { background: "var(--fill)" }
                }
                title="非相邻肢体 3D OBB SAT 峰值穿模深度；≥ 4.0 mm 触发告警"
              >
                穿模 {clipMm.toFixed(1)} mm
              </span>
            )}
            {renderMode === "3d-physics" &&
              telemetry?.headHazard &&
              telemetry.headHazard.riskLevel !== "safe" && (
                <span
                  className="rounded-full px-2 py-0.5 text-[10px] font-mono font-semibold text-white"
                  style={{
                    background:
                      telemetry.headHazard.riskLevel === "critical"
                        ? "var(--danger)"
                        : "var(--warn)",
                  }}
                  title="头部/颈部转动舵机结构冲击监测：实机验证倒立滚翻会压损颈部马达，极危状态严禁带头直上真机"
                >
                  {telemetry.headHazard.riskLevel === "critical"
                    ? `头颈极危 ${(telemetry.headHazard.crownHeightMeters * 100).toFixed(1)}cm`
                    : `头部低隙 ${(telemetry.headHazard.crownHeightMeters * 100).toFixed(1)}cm`}
                </span>
              )}
            <span className="text-[11px] text-[var(--muted)]">
              接地 <b className="font-mono text-[var(--text)]">{groundLabel}</b>
            </span>
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded-full bg-[var(--fill)] text-[var(--tertiary)]">
              仿真参考
            </span>
            <span className="h-4 w-px bg-[var(--line)]" />
            {quickBtn("复位物理", false, handleResetPhysics, (
              <RotateCcw className="w-3.5 h-3.5" />
            ))}
            {quickBtn("地板模式 · 防倒地断电", floorMode, handleToggleFloor, (
              <ShieldAlert className="w-3.5 h-3.5" />
            ))}
            {quickBtn("前推测试", false, handleForwardPush, (
              <Zap className="w-3.5 h-3.5" />
            ))}
            {quickBtn("3D 叠层开关", overlayOn, handleToggleOverlay, (
              <Layers className="w-3.5 h-3.5" />
            ))}
            {quickBtn("舵机 ID 标签", labelsOn, handleToggleLabels, (
              <Tag className="w-3.5 h-3.5" />
            ))}
            {quickBtn("复位视角", false, handleResetView, (
              <Maximize2 className="w-3.5 h-3.5" />
            ))}
            {renderMode === "3d-physics" && (
              <button
                ref={physicsToggleBtnRef}
                type="button"
                title="物理参数热调"
                onClick={() => {
                  setPhysicsPanelOpen((v) => !v);
                  sound.click(1200);
                }}
                className="ios-btn ios-btn-pill !p-1.5"
                style={
                  physicsPanelOpen
                    ? { background: "var(--accent-soft)", color: "var(--accent)" }
                    : undefined
                }
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>
            )}
          </>
        )}
      </div>

      {/* ===== Physics hot-tune popover ===== */}
      {physicsPanelOpen && renderMode === "3d-physics" && (
        <div
          ref={physicsPopoverRef}
          className="absolute top-[52px] z-30 ios-glass-strong rounded-2xl p-3.5 w-[268px] space-y-3"
          style={{ right: rightOpen ? 334 : 20 }}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text)]">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--accent)]" />
              物理参数热调
            </div>
            <button
              type="button"
              title="关闭"
              onClick={() => setPhysicsPanelOpen(false)}
              className="text-[var(--muted)] hover:text-[var(--text)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {physSlider(
            "重力 Y",
            gravityY,
            -15,
            -2,
            0.1,
            `${gravityY.toFixed(2)} m/s²`,
            (v) => {
              setGravityY(v);
              simRef.current?.updatePhysicsConfig({ gravity: [0, v, 0] });
            }
          )}
          {physSlider(
            "地面摩擦",
            groundFriction,
            0.05,
            1.5,
            0.05,
            `${groundFriction.toFixed(2)} · ${
              groundFriction <= 0.25
                ? "冰面"
                : groundFriction >= 1.1
                ? "橡胶"
                : "常规"
            }`,
            (v) => {
              setGroundFriction(v);
              simRef.current?.updatePhysicsConfig({ ground: { friction: v } });
            }
          )}
          {physSlider(
            "舵机刚度倍率",
            stiffnessScale,
            0.4,
            1.8,
            0.05,
            `${stiffnessScale.toFixed(2)}x`,
            (v) => {
              setStiffnessScale(v);
              simRef.current?.updatePhysicsConfig({ stiffnessScale: v });
            }
          )}

          <div className="flex items-center justify-between pt-0.5">
            <span className="text-[10px] text-[var(--muted)]">
              伺服保持闭环 (servoHold)
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={servoHoldEnabled}
              onClick={() => {
                const next = !servoHoldEnabled;
                setServoHoldEnabled(next);
                simRef.current?.updatePhysicsConfig({
                  servoHold: { enabled: next },
                });
              }}
              className={`relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full border transition-colors ${
                servoHoldEnabled
                  ? "border-transparent bg-[var(--accent)]"
                  : "border-[var(--line)] bg-[var(--fill)]"
              }`}
            >
              <span
                className={`h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
                  servoHoldEnabled ? "translate-x-[19px]" : "translate-x-[3px]"
                }`}
              />
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1.5 pt-0.5">
            <button
              type="button"
              title="前推测试"
              onClick={handleForwardPush}
              className="ios-btn ios-btn-pill !py-1 !text-[10px]"
            >
              前推
            </button>
            <button
              type="button"
              title="侧推测试"
              onClick={handleSidePush}
              className="ios-btn ios-btn-pill !py-1 !text-[10px]"
            >
              侧推
            </button>
            <button
              type="button"
              title="一键恢复默认物理参数"
              onClick={handleResetPhysicsConfig}
              className="ios-btn ios-btn-pill !py-1 !text-[10px]"
            >
              恢复默认
            </button>
          </div>
          <div className="text-[9px] font-mono text-[var(--tertiary)] text-center">
            实时生效 · 仅 3D 物理模式
          </div>
        </div>
      )}

      {/* ===== Left floating glass panel ===== */}
      {leftOpen ? (
        <aside
          className="absolute top-16 left-3 bottom-[118px] z-20 ios-glass rounded-2xl flex flex-col overflow-hidden"
          style={{ width: 296 }}
        >
          <div className="flex items-center justify-between px-3 py-2 border-b ios-divider shrink-0">
            <span className="text-[11px] font-semibold tracking-wide text-[var(--muted)]">
              动作库 / 拼接 / 文件
            </span>
            <button
              type="button"
              className="ios-btn ios-btn-pill !p-1.5"
              title="收起左栏"
              onClick={() => setLeftOpen(false)}
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="px-3 pt-2 shrink-0">
            <div className="ios-seg w-full">
              {(
                [
                  { id: "library", label: "动作库" },
                  {
                    id: "splice",
                    label: spliceQueue.length > 0 ? `拼接 (${spliceQueue.length})` : "拼接",
                  },
                  { id: "file", label: "文件" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setLeftTab(t.id);
                    sound.click(1100);
                  }}
                  className={`ios-seg-btn flex-1 !px-1 !text-[11px] ${
                    leftTab === t.id ? "active" : ""
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2.5 space-y-2.5">
            {leftTab === "library" && (
              <>
                <div className="ios-seg w-full">
                  <button
                    type="button"
                    onClick={() => setActiveLibTab("bundled_rob")}
                    className={`ios-seg-btn flex-1 !px-1 !text-[11px] ${
                      activeLibTab === "bundled_rob" ? "active" : ""
                    }`}
                  >
                    内置 .rob ({isTauriRuntime() ? bundledRobFiles.length : "桌面端"})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveLibTab("official_json")}
                    className={`ios-seg-btn flex-1 !px-1 !text-[11px] ${
                      activeLibTab === "official_json" ? "active" : ""
                    }`}
                  >
                    官方 JSON ({officialIndex.actions.length || officialIndex.total})
                  </button>
                </div>

                <input
                  className="ios-input w-full"
                  value={
                    activeLibTab === "bundled_rob" ? bundledQuery : officialQuery
                  }
                  onChange={(e) =>
                    activeLibTab === "bundled_rob"
                      ? setBundledQuery(e.target.value)
                      : setOfficialQuery(e.target.value)
                  }
                  placeholder={
                    activeLibTab === "bundled_rob"
                      ? "搜索原版动作 (如 151 / 咏春 / 江南)..."
                      : "搜索官方动作库..."
                  }
                />

                {activeLibTab === "bundled_rob" ? (
                  <div className="flex flex-wrap gap-1">
                    {[
                      { id: "ALL", label: "全部" },
                      { id: "DANCE", label: "舞蹈" },
                      { id: "STEP", label: "步态" },
                      { id: "FIGHT", label: "搏击" },
                      { id: "CARRY", label: "搬运" },
                    ].map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setBundledCategory(cat.id)}
                        className="ios-btn ios-btn-pill !px-2 !py-0.5 !text-[10px]"
                        style={
                          bundledCategory === cat.id
                            ? {
                                background: "var(--accent-soft)",
                                color: "var(--accent)",
                              }
                            : undefined
                        }
                      >
                        {cat.label}
                      </button>
                    ))}
                  </div>
                ) : (
                  officialIndex.categories.length > 0 && (
                    <div className="flex items-center gap-1 overflow-x-auto pb-1">
                      <button
                        type="button"
                        onClick={() => setOfficialCategory("ALL")}
                        className="ios-btn ios-btn-pill shrink-0 !px-2 !py-0.5 !text-[10px]"
                        style={
                          officialCategory === "ALL"
                            ? {
                                background: "var(--accent-soft)",
                                color: "var(--accent)",
                              }
                            : undefined
                        }
                      >
                        全部 ({officialIndex.actions.length})
                      </button>
                      {officialIndex.categories.map((cat) => {
                        const zhMap: Record<string, string> = {
                          Choreography: "编舞",
                          Dance: "舞蹈",
                          Floor: "地面",
                          Greeting: "礼仪",
                          Kick: "踢腿",
                          Locomotion: "步态",
                          Manipulation: "搬运",
                          Posture: "姿态",
                          Punch: "搏击",
                          Slide: "滑步",
                          Squat: "蹲起",
                          Twist: "转身",
                          Other: "其它",
                        };
                        const labelZh = zhMap[cat.key] ?? zhMap[cat.name] ?? cat.name;
                        return (
                          <button
                            key={cat.key}
                            type="button"
                            onClick={() => setOfficialCategory(cat.key)}
                            className="ios-btn ios-btn-pill shrink-0 !px-2 !py-0.5 !text-[10px]"
                            style={
                              officialCategory === cat.key
                                ? {
                                    background: "var(--accent-soft)",
                                    color: "var(--accent)",
                                  }
                                : undefined
                            }
                          >
                            {labelZh}
                          </button>
                        );
                      })}
                    </div>
                  )
                )}

                <div className="space-y-1.5">
                  {activeLibTab === "bundled_rob" ? (
                    filteredBundledRob.length === 0 ? (
                      <div className="ios-card p-3.5 text-center space-y-2">
                        <div className="text-[11px] font-medium text-[var(--text)]">
                          {isTauriRuntime()
                            ? "未找到匹配的内置 .rob 动作"
                            : "内置 101 原版 .rob 需桌面端本地资源"}
                        </div>
                        <div className="text-[10px] leading-relaxed text-[var(--muted)]">
                          {isTauriRuntime()
                            ? "请尝试清空搜索关键词或切换分类。"
                            : "浏览器预览模式已直接挂载 200 组官方 JSON 动作，并支持拖入本地 .rob 文件直接仿真。"}
                        </div>
                        {!isTauriRuntime() && (
                          <button
                            type="button"
                            onClick={() => setActiveLibTab("official_json")}
                            className="ios-btn ios-btn-primary ios-btn-pill !text-[11px]"
                          >
                            切换至官方 JSON ({officialIndex.actions.length || 200})
                          </button>
                        )}
                      </div>
                    ) : (
                      filteredBundledRob.map((filename) => (
                        <div
                          key={filename}
                          className="ios-card ios-card-interactive px-2 py-1.5 flex items-center justify-between gap-2"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <FileCode className="w-3.5 h-3.5 text-[var(--accent-2)] shrink-0" />
                            <span className="text-[11px] truncate text-[var(--text)]">
                              {filename.replace(/\.rob$/i, "")}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleLoadBundledRob(filename)}
                            className="ios-btn ios-btn-primary !px-2 !py-0.5 !text-[10px] shrink-0"
                          >
                            载入
                          </button>
                        </div>
                      ))
                    )
                  ) : filteredOfficial.length === 0 ? (
                    <div className="ios-card p-3 text-center text-[11px] text-[var(--muted)]">
                      未找到匹配的官方动作，请清空搜索或切换分类。
                    </div>
                  ) : (
                    filteredOfficial.map((item) => (
                      <div
                        key={item.slug}
                        className="ios-card ios-card-interactive px-2 py-1.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-[11px] truncate text-[var(--text)]">
                            {item.name}
                          </div>
                          <div className="text-[10px] text-[var(--tertiary)]">
                            #{item.id} · {item.frame_count} 帧 · {(item.total_duration / 1000).toFixed(1)}s
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleLoadOfficial(item.slug)}
                            className="ios-btn ios-btn-primary !px-2 !py-0.5 !text-[10px]"
                          >
                            载入
                          </button>
                          <button
                            type="button"
                            title="加入拼接队列"
                            onClick={() => {
                              setSpliceQueue((q) => [
                                ...q,
                                {
                                  actionSlug: item.slug,
                                  repeat: 1,
                                  speedScale: 1,
                                },
                              ]);
                              setStatusMsg(`已将「${item.name}」加入拼接队列`);
                              sound.click(1200);
                            }}
                            className="ios-btn !px-1.5 !py-0.5 !text-[10px]"
                          >
                            +拼
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </>
            )}

            {leftTab === "splice" && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-[var(--muted)]">
                    拼接队列 ({spliceQueue.length})
                  </span>
                  {spliceQueue.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSpliceQueue([])}
                      className="text-[10px] text-[var(--tertiary)] hover:text-[var(--danger)]"
                    >
                      清空
                    </button>
                  )}
                </div>

                {spliceQueue.length === 0 ? (
                  <div className="ios-card p-3 text-[11px] text-[var(--muted)]">
                    在「动作库 → 官方 JSON」中点击「+拼」添加动作段。
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {spliceQueue.map((seg, i) => {
                      const meta = officialBySlug.get(seg.actionSlug);
                      return (
                      <div key={i} className="ios-card px-2 py-1.5 space-y-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-[11px] font-medium truncate text-[var(--text)]">
                            {meta ? `${i + 1}. ${meta.name}` : `${i + 1}. ${seg.actionSlug}`}
                          </span>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              title="上移"
                              disabled={i === 0}
                              onClick={() =>
                                setSpliceQueue((q) => {
                                  if (i === 0) return q;
                                  const next = [...q];
                                  [next[i - 1], next[i]] = [next[i], next[i - 1]];
                                  return next;
                                })
                              }
                              className="p-0.5 text-[var(--muted)] hover:text-[var(--text)] disabled:opacity-30"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              title="下移"
                              disabled={i === spliceQueue.length - 1}
                              onClick={() =>
                                setSpliceQueue((q) => {
                                  if (i >= q.length - 1) return q;
                                  const next = [...q];
                                  [next[i], next[i + 1]] = [next[i + 1], next[i]];
                                  return next;
                                })
                              }
                              className="p-0.5 text-[var(--muted)] hover:text-[var(--text)] disabled:opacity-30"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              title="删除该段"
                              onClick={() =>
                                setSpliceQueue((q) =>
                                  q.filter((_, idx) => idx !== i)
                                )
                              }
                              className="p-0.5 text-[var(--muted)] hover:text-[var(--danger)]"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <label className="flex items-center gap-1 text-[10px] text-[var(--muted)]">
                            重复
                            <input
                              type="number"
                              min={1}
                              max={20}
                              value={seg.repeat}
                              onChange={(e) =>
                                setSpliceQueue((q) =>
                                  q.map((s, idx) =>
                                    idx === i
                                      ? {
                                          ...s,
                                          repeat: Math.max(
                                            1,
                                            Math.min(
                                              20,
                                              Number(e.target.value) || 1
                                            )
                                          ),
                                        }
                                      : s
                                  )
                                )
                              }
                              className="ios-input !w-12 !px-1 !py-0.5 text-center font-mono"
                            />
                          </label>
                          <label className="flex items-center gap-1 text-[10px] text-[var(--muted)]">
                            倍速
                            <input
                              type="number"
                              min={0.25}
                              max={3}
                              step={0.25}
                              value={seg.speedScale}
                              onChange={(e) =>
                                setSpliceQueue((q) =>
                                  q.map((s, idx) =>
                                    idx === i
                                      ? {
                                          ...s,
                                          speedScale: Math.max(
                                            0.25,
                                            Math.min(
                                              3,
                                              Number(e.target.value) || 1
                                            )
                                          ),
                                        }
                                      : s
                                  )
                                )
                              }
                              className="ios-input !w-14 !px-1 !py-0.5 text-center font-mono"
                            />
                          </label>
                        </div>
                      </div>
                      );
                    })}
                  </div>
                )}

                <button
                  type="button"
                  disabled={spliceQueue.length === 0}
                  onClick={() => void handleCompileSplice()}
                  className="ios-btn ios-btn-success w-full"
                >
                  <Sparkles className="w-3.5 h-3.5" /> 编译拼接为当前动作
                </button>
              </>
            )}

            {leftTab === "file" && (
              <>
                <label className="ios-btn ios-btn-primary w-full cursor-pointer">
                  <FolderOpen className="w-3.5 h-3.5" /> 打开本地 .rob
                  <input
                    type="file"
                    accept=".rob"
                    className="hidden"
                    onChange={handleOpenRobFile}
                  />
                </label>

                <div className="ios-card p-2.5 space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-semibold">
                    <span>导出 .rob</span>
                    <span className="font-mono text-[10px] text-[var(--tertiary)]">
                      {action.frames.length} 帧 · {(totalDurationMs / 1000).toFixed(2)}s
                    </span>
                  </div>
                  <div className="ios-seg w-full">
                    <button
                      type="button"
                      onClick={() => setEncryptOnExport(false)}
                      className={`ios-seg-btn flex-1 !px-1 !text-[11px] ${
                        !encryptOnExport ? "active" : ""
                      }`}
                    >
                      PLAIN
                    </button>
                    <button
                      type="button"
                      onClick={() => setEncryptOnExport(true)}
                      className={`ios-seg-btn flex-1 !px-1 !text-[11px] ${
                        encryptOnExport ? "active" : ""
                      }`}
                    >
                      EYPT 加密
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleExportRob()}
                    className="ios-btn ios-btn-success w-full"
                  >
                    <Download className="w-3.5 h-3.5" /> 下载 {action.name || "action"}.rob
                  </button>
                </div>

                <div className="ios-card p-2.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold">一键安全审计</span>
                    <button
                      type="button"
                      onClick={() => void handleAuditNow()}
                      className="ios-btn ios-btn-pill !px-2 !py-0.5 !text-[10px]"
                    >
                      重新审计
                    </button>
                  </div>
                  {safety ? (
                    <>
                      <div className="flex items-center gap-1.5 text-[11px]">
                        {safety.safe ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold text-[var(--accent-2)] bg-[var(--accent-2-soft)]">
                            <CheckCircle2 className="w-3 h-3" /> safe
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold text-[var(--danger)] bg-[var(--danger-soft)]">
                            <ShieldAlert className="w-3 h-3" /> unsafe
                          </span>
                        )}
                        <span className="text-[var(--muted)]">
                          错误 <b className="font-mono text-[var(--danger)]">{safety.errorCount}</b>
                          {" / "}警告{" "}
                          <b className="font-mono text-[var(--warn)]">
                            {safety.warningCount}
                          </b>
                        </span>
                      </div>
                      <div className="max-h-40 overflow-y-auto space-y-1">
                        {safety.issues.slice(0, 20).map((iss, i) => (
                          <div
                            key={i}
                            className="text-[10px] px-2 py-1 rounded-lg bg-[var(--fill)]"
                            style={{
                              color:
                                iss.severity === "error"
                                  ? "var(--danger)"
                                  : iss.severity === "warning"
                                  ? "var(--warn)"
                                  : "var(--muted)",
                            }}
                          >
                            {iss.message}
                          </div>
                        ))}
                        {safety.issues.length === 0 && (
                          <div className="text-[10px] text-[var(--tertiary)]">
                            无问题条目
                          </div>
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="text-[11px] text-[var(--muted)] flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-[var(--warn)]" />
                      尚未获取审计报告
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </aside>
      ) : (
        <button
          type="button"
          onClick={() => setLeftOpen(true)}
          className="absolute top-16 left-3 z-20 ios-glass rounded-full px-2.5 py-1.5 flex items-center gap-1.5 text-[var(--muted)] hover:text-[var(--text)]"
        >
          <ChevronRight className="w-3.5 h-3.5" />
          <span className="text-[11px] font-medium">动作库</span>
        </button>
      )}

      {/* ===== Right floating glass panel ===== */}
      {rightOpen ? (
        <aside
          className="absolute top-16 right-3 bottom-[118px] z-20 ios-glass rounded-2xl flex flex-col overflow-hidden"
          style={{ width: 316 }}
        >
          <div className="flex items-center justify-between px-3 py-2 border-b ios-divider shrink-0">
            <span className="text-[11px] font-semibold tracking-wide text-[var(--muted)]">
              关节 / 烧录 / 示教
            </span>
            <button
              type="button"
              className="ios-btn ios-btn-pill !p-1.5"
              title="收起右栏"
              onClick={() => setRightOpen(false)}
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="px-3 pt-2 shrink-0">
            <div className="ios-seg w-full">
              {(
                [
                  { id: "joints", label: "16 关节" },
                  { id: "hardware", label: "烧录/直连" },
                  { id: "teaching", label: "示教/零位" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setRightTab(t.id);
                    sound.click(1150);
                  }}
                  className={`ios-seg-btn flex-1 !px-1 !text-[11px] ${
                    rightTab === t.id ? "active" : ""
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2.5 space-y-2.5">
            {rightTab === "joints" && (
              <>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      updateCurrentFrame((f) => ({
                        ...f,
                        pose: [...NEUTRAL_POSE],
                      }));
                      sound.click(600);
                    }}
                    className="ios-btn ios-btn-warn w-full"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> 本帧回立正
                  </button>
                  <button
                    type="button"
                    title="按 mirror_id 左右镜像本帧姿态（立正姿态镜像后不变）"
                    onClick={handleMirrorPose}
                    className="ios-btn w-full"
                  >
                    <Repeat className="w-3.5 h-3.5" /> 左右镜像
                  </button>
                </div>
                <div className="text-[10px] text-[var(--tertiary)]">
                  原始 0..1000 → 真实 0°–240°（0.24°/unit）· 按电机方向换算
                </div>

                {JOINT_GROUPS.map((g) => {
                  const servos = servoMap.servos.filter(
                    (s) => s.id >= g.from && s.id <= g.to
                  );
                  return (
                    <div key={g.key} className="space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--muted)]">
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ background: g.color }}
                        />
                        {g.label}
                        <span className="font-mono text-[10px] text-[var(--tertiary)]">
                          ID{g.from}-{g.to}
                        </span>
                      </div>
                      {servos.map((s) => {
                        const val = currentFrame.pose[s.channel] ?? s.neutral;
                        const dirSign = s.sim_direction_sign ?? s.direction_sign;
                        const angleDeg = (
                          (val - s.neutral) *
                          0.24 *
                          dirSign
                        ).toFixed(1);
                        const focused = focusedChannel === s.channel;
                        return (
                          <div
                            key={s.id}
                            onMouseEnter={() => setFocusedChannel(s.channel)}
                            className="ios-card px-2.5 py-1.5 space-y-1"
                            style={
                              focused
                                ? { borderColor: "var(--accent)" }
                                : undefined
                            }
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-full bg-[var(--fill)] text-[var(--muted)]">
                                  ID{s.id}
                                </span>
                                <span className="text-[11px] font-medium truncate text-[var(--text)]">
                                  {s.label_zh}
                                </span>
                                <span className="font-mono text-[10px] text-[var(--tertiary)]">
                                  {angleDeg}°
                                </span>
                              </div>
                              <input
                                type="number"
                                min={0}
                                max={1000}
                                value={val}
                                onChange={(e) =>
                                  updateServo(s.channel, Number(e.target.value))
                                }
                                className="ios-input !w-14 !px-1 !py-0.5 text-right font-mono"
                              />
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={1000}
                              value={val}
                              onChange={(e) =>
                                updateServo(s.channel, Number(e.target.value))
                              }
                              className="ios-slider w-full"
                            />
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </>
            )}

            {rightTab === "hardware" && (
              <>
                {!isTauriRuntime() && (
                  <div
                    className="rounded-[12px] px-2.5 py-2 text-[10px] leading-relaxed"
                    style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                  >
                    当前为 Web 预览模式：USB 串口有线播放与 MM32 USB-HID 烧录需在 Tauri 桌面应用中连接实机使用。
                  </div>
                )}
                <div className="ios-card p-2.5 space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text)]">
                    <Zap className="w-3.5 h-3.5 text-[var(--accent-2)]" />
                    ESP32 有线直连 · 实时播放
                  </div>
                  <div className="flex gap-1.5">
                    <select
                      className="ios-select flex-1 min-w-0"
                      value={wiredPort}
                      onChange={(e) => setWiredPort(e.target.value)}
                    >
                      {availablePorts.length > 0 ? (
                        availablePorts.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))
                      ) : (
                        <option value="COM5">COM5</option>
                      )}
                    </select>
                    <button
                      type="button"
                      className="ios-btn ios-btn-pill !p-1.5"
                      title="扫描串口"
                      onClick={() => void refreshPorts()}
                    >
                      <Radio className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleWiredPlay()}
                    className={`ios-btn w-full ${
                      isWiredPlaying ? "ios-btn-danger" : "ios-btn-success"
                    }`}
                  >
                    {isWiredPlaying ? (
                      <Square className="w-3.5 h-3.5" />
                    ) : (
                      <Play className="w-3.5 h-3.5" />
                    )}
                    {isWiredPlaying ? "中止实机播放" : "实机实时播放"}
                  </button>
                  <div className="text-[10px] text-[var(--tertiary)]">
                    免 Flash / 免 Wi-Fi：USB 串口直发总线帧驱动物理机器人。
                  </div>
                </div>

                <div className="ios-card p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text)]">
                      <Flame className="w-3.5 h-3.5 text-[var(--warn)]" />
                      MM32 USB-HID · 16MB Flash
                    </span>
                    <button
                      type="button"
                      onClick={() => void refreshHid()}
                      className="ios-btn ios-btn-pill !px-2 !py-0.5 !text-[10px]"
                    >
                      探测设备
                    </button>
                  </div>
                  <select
                    className="ios-select w-full"
                    value={selectedHidPath}
                    onChange={(e) => setSelectedHidPath(e.target.value)}
                  >
                    <option value="">（无设备 / 干跑模式）</option>
                    {hidCandidates.map((c) => (
                      <option key={c.path} value={c.path}>
                        {c.path}
                        {c.hiwonderHint ? " ★" : ""} {c.productName ?? ""}
                      </option>
                    ))}
                  </select>
                  <label className="flex items-center gap-2 text-[11px] text-[var(--muted)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={hidDryRun}
                      onChange={(e) => setHidDryRun(e.target.checked)}
                    />
                    仅干跑组包（安全预览，不写硬件）
                  </label>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-[var(--muted)]">组号</span>
                    <input
                      type="number"
                      min={0}
                      max={230}
                      value={burnGroupId}
                      onChange={(e) =>
                        setBurnGroupId(
                          Math.max(0, Math.min(230, Number(e.target.value) || 0))
                        )
                      }
                      className="ios-input !w-16 !px-1 !py-0.5 text-center font-mono"
                    />
                    <button
                      type="button"
                      disabled={isBurning}
                      onClick={() => void handleBurnToFlash()}
                      className="ios-btn ios-btn-warn flex-1"
                    >
                      <Flame className="w-3.5 h-3.5" />
                      {isBurning ? "烧录中..." : "烧录 Flash"}
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleEraseAction()}
                      className="ios-btn ios-btn-danger-soft !px-1 !text-[10px]"
                    >
                      <Trash2 className="w-3 h-3" /> 擦除
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRunActionGroup()}
                      className="ios-btn !px-1 !text-[10px]"
                    >
                      <Play className="w-3 h-3" /> 运行组
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleHidStop()}
                      className="ios-btn ios-btn-danger !px-1 !text-[10px]"
                    >
                      <Square className="w-3 h-3" /> 急停
                    </button>
                  </div>

                  {burnReport && (
                    <div className="ios-card p-2 flex items-start justify-between gap-2 text-[10px] text-[var(--accent-2)]">
                      <span>
                        动作组 #{burnReport.groupId}「{burnReport.actionName}」·
                        {burnReport.frameCount} 帧 · {burnReport.packetsSent} 报文
                        · {burnReport.message}
                      </span>
                      <button
                        type="button"
                        onClick={() => setBurnReport(null)}
                        className="text-[var(--muted)] hover:text-[var(--text)]"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                  {hidLog && (
                    <div className="ios-card p-2 font-mono text-[10px] text-[var(--muted)] space-y-0.5">
                      <div>
                        [{hidLog.simulatedOnly ? "DRY-RUN" : `WRITTEN ${hidLog.writtenBytes}B`}]{" "}
                        {hidLog.statusMessage}
                      </div>
                      <div className="text-[var(--tertiary)]">
                        {hidLog.packet.commandName}: {hidLog.packet.hexBytes}
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}

            {rightTab === "teaching" && (
              <>
                {!isTauriRuntime() && (
                  <div
                    className="rounded-[12px] px-2.5 py-2 text-[10px] leading-relaxed"
                    style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                  >
                    当前为 Web 预览模式：手掰卸力示教与 MM32 Flash 零位校准需在 Tauri 桌面应用中连接 USB-HID 实机使用。
                  </div>
                )}
                <div className="ios-card p-2.5 space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text)]">
                    <Hand className="w-3.5 h-3.5 text-[var(--purple)]" />
                    手掰示教
                  </div>
                  <p className="text-[10px] text-[var(--muted)] leading-relaxed">
                    一键卸力 → 用手掰好姿态 → 回读电位器写入当前帧。
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleToggleHandTeaching()}
                    className={`ios-btn w-full ${
                      isHandTeachingActive ? "ios-btn-warn" : "ios-btn-primary"
                    }`}
                  >
                    <Hand className="w-3.5 h-3.5" />
                    {isHandTeachingActive ? "已卸力 · 可手掰" : "一键卸力（掉电）"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCaptureHandPose()}
                    className="ios-btn ios-btn-success w-full"
                  >
                    <Sparkles className="w-3.5 h-3.5" /> 回读姿态并插入关键帧
                  </button>
                </div>

                <div className="ios-card p-2.5 space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text)]">
                    <Radio className="w-3.5 h-3.5 text-[var(--accent)]" />
                    16 路零位偏差校准
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleReadOffsets()}
                      className="ios-btn flex-1"
                    >
                      读取偏差
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSaveOffsets()}
                      className="ios-btn ios-btn-primary flex-1"
                    >
                      固化 Flash
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-x-2 gap-y-1">
                    {servoMap.servos.map((s) => {
                      const off = servoOffsets[s.id] ?? 0;
                      return (
                        <div key={s.id} className="flex items-center gap-1">
                          <span className="font-mono text-[9px] text-[var(--muted)] w-9 shrink-0">
                            ID{s.id}
                          </span>
                          <input
                            type="range"
                            min={-100}
                            max={100}
                            value={off}
                            className="ios-slider flex-1 min-w-0"
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              setServoOffsets((prev) => ({ ...prev, [s.id]: v }));
                              void api.hidAdjustServoOffset(
                                selectedHidPath || null,
                                s.id,
                                v,
                                hidDryRun
                              );
                            }}
                          />
                          <span className="font-mono text-[10px] text-[var(--text)] w-6 text-right">
                            {off}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        </aside>
      ) : (
        <button
          type="button"
          onClick={() => setRightOpen(true)}
          className="absolute top-16 right-3 z-20 ios-glass rounded-full px-2.5 py-1.5 flex items-center gap-1.5 text-[var(--muted)] hover:text-[var(--text)]"
        >
          <span className="text-[11px] font-medium">关节控制</span>
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>
      )}

      {/* ===== Bottom floating timeline dock ===== */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 ios-glass-strong rounded-2xl px-3.5 py-2.5 w-[min(780px,calc(100%-24px))] space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            className="ios-input !w-36 !py-1"
            value={action.name}
            onChange={(e) => setAction({ ...action, name: e.target.value })}
            placeholder="动作名称"
          />

          <button
            type="button"
            onClick={() => {
              setPlaybackPose(null);
              if (isPlaying) setIsPlaying(false);
              else {
                if (selectedFrameIdx >= action.frames.length - 1) {
                  setSelectedFrameIdx(0);
                }
                setIsPlaying(true);
              }
              sound.click(1300);
            }}
            className={`ios-btn ios-btn-pill !p-1.5 ${
              isPlaying ? "ios-btn-warn" : "ios-btn-success"
            }`}
            title={isPlaying ? "暂停播放" : "从当前帧连续播放"}
          >
            {isPlaying ? (
              <Pause className="w-3.5 h-3.5" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setPlaybackPose(null);
              setSelectedFrameIdx(0);
              sound.click(700);
            }}
            className="ios-btn ios-btn-pill !p-1.5"
            title="停止并返回第 1 帧"
          >
            <Square className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setPlaybackPose(null);
              setIsLooping((v) => !v);
            }}
            className="ios-btn ios-btn-pill !p-1.5"
            title={isLooping ? "循环播放已开启" : "单次播放"}
            style={
              isLooping
                ? { background: "var(--accent-soft)", color: "var(--accent)" }
                : undefined
            }
          >
            <Repeat className="w-3.5 h-3.5" />
          </button>

          <div className="ios-seg !p-0.5">
            {[0.5, 1, 1.5, 2].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setPlaySpeed(s)}
                className={`ios-seg-btn !px-2 !py-0.5 !text-[10px] ${
                  playSpeed === s ? "active" : ""
                }`}
              >
                {s}x
              </button>
            ))}
          </div>

          <span className="h-4 w-px bg-[var(--line)]" />
          <span className="text-[10px] text-[var(--muted)]">时长</span>
          <input
            type="number"
            min={20}
            max={5000}
            step={20}
            value={currentFrame.durationMs}
            onChange={(e) =>
              updateCurrentFrame((f) => ({
                ...f,
                durationMs: Math.max(
                  20,
                  Math.min(5000, Number(e.target.value) || 40)
                ),
              }))
            }
            className="ios-input !w-16 !px-1 !py-0.5 text-center font-mono"
          />
          <span className="text-[10px] text-[var(--muted)]">ms</span>

          <div className="flex items-center gap-0.5 ml-auto">
            <button
              type="button"
              onClick={() => addFrame(false)}
              className="ios-btn ios-btn-pill !p-1.5"
              title="插入立正关键帧"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => addFrame(true)}
              className="ios-btn ios-btn-pill !p-1.5"
              title="复制当前帧"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => deleteFrame(selectedFrameIdx)}
              className="ios-btn ios-btn-danger-soft ios-btn-pill !p-1.5"
              title="删除当前帧"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="w-full flex items-center gap-1.5 min-w-0">
            <span className="font-mono text-[10px] text-[var(--muted)] shrink-0">
              #{selectedFrameIdx + 1}/{action.frames.length} · {(totalDurationMs / 1000).toFixed(1)}s
            </span>
            {statusMsg && (
              <span
                className="truncate text-[10px] text-[var(--tertiary)] min-w-0 flex-1"
                title={statusMsg}
              >
                {statusMsg}
              </span>
            )}
            {statusMsg && (
              <button
                type="button"
                onClick={() => setStatusMsg("")}
                className="text-[var(--tertiary)] hover:text-[var(--text)]"
                title="清除提示"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        <div className="flex w-full h-8 rounded-lg overflow-x-auto overflow-y-hidden border border-[var(--line)] bg-[var(--fill)]">
          {action.frames.map((f, i) => {
            const vel = frameVelocities[i] ?? 0;
            const isCurrent = i === selectedFrameIdx;
            const pct = (f.durationMs / Math.max(1, totalDurationMs)) * 100;
            return (
              <button
                key={i}
                ref={(el) => {
                  frameBtnRefs.current[i] = el;
                }}
                type="button"
                onClick={() => {
                  setSelectedFrameIdx(i);
                  sound.click(1000 + i * 20);
                }}
                title={`第 ${i + 1} 帧 (${f.durationMs}ms) · 最大角跳变 ${vel}`}
                className={`relative h-full min-w-[34px] shrink-0 border-r border-[var(--line)] flex flex-col justify-center items-center px-1 transition-colors ${
                  isCurrent ? "" : "hover:bg-[var(--fill-hover)]"
                }`}
                style={{
                  flex: `${Math.max(1, Math.round(pct))} 0 ${
                    action.frames.length > 16 ? "36px" : `${Math.max(4, pct)}%`
                  }`,
                  background: isCurrent ? "var(--accent-soft)" : undefined,
                }}
              >
                <span
                  className={`text-[9px] font-mono leading-none ${
                    isCurrent
                      ? "text-[var(--accent)] font-bold"
                      : "text-[var(--muted)]"
                  }`}
                >
                  #{i + 1}
                </span>
                {vel > 180 && (
                  <span
                    className="absolute bottom-0 left-0 h-0.5"
                    style={{
                      width: `${Math.min(100, (vel / 450) * 100)}%`,
                      background: vel > 350 ? "var(--danger)" : "var(--warn)",
                    }}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* ===== Full-screen .rob drag & drop overlay ===== */}
      {isDragging && (
        <div className="absolute inset-0 z-50 flex items-center justify-center pointer-events-none bg-[var(--glass-strong)] backdrop-blur-xl">
          <div
            className="rounded-3xl px-12 py-9 flex flex-col items-center gap-3 border-2 border-dashed"
            style={{ borderColor: "var(--accent)", background: "var(--card)" }}
          >
            <FolderOpen className="w-10 h-10 text-[var(--accent)]" />
            <div className="text-base font-semibold text-[var(--text)]">
              释放以导入 .rob 动作文件
            </div>
            <div className="text-xs text-[var(--muted)]">
              支持 PLAIN / EYPT 加密格式 · 自动解析 ACT-40 帧
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
