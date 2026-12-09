import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  ListMusic,
  OctagonAlert,
  Pencil,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Save,
  Search,
  Send,
  Settings2,
  Sparkles,
  Square,
  Timer,
  Trash2,
  Upload,
  Wifi,
  X,
  Zap,
} from "lucide-react";
import { api, isTauriRuntime } from "../lib/tauri";
import {
  buildFormationLayout,
  FORMATION_STAND_POSE,
  sampleClipPose,
  type FormationFrame,
  type FormationFleetProgram,
  type FormationLayoutId,
  type StageSceneTheme,
} from "../types/formation";
import { FormationStage3D } from "./FormationStage3D";
import type {
  CommandSpec,
  CueProgram,
  CueRunReport,
  CueStep,
  DeviceRosterItem,
  DispatchResult,
  DispatchTarget,
  OfficialActionIndex,
  RobotModel,
  SmartScanReport,
  SmartScannedDevice,
  TcpActionReport,
  TcpCueProgram,
  TcpCueStep,
  TcpDispatchResult,
  TcpRunReport,
} from "../types/studio";

export interface UnifiedFleetViewProps {
  roster: DeviceRosterItem[];
  onRosterChange: (next: DeviceRosterItem[]) => void;
  cuePrograms: CueProgram[];
  onCueProgramsChange: (next: CueProgram[]) => void;
  officialIndex: OfficialActionIndex;
  theme?: "dark" | "light";
  onOpenFormation?: () => void;
  formationHandoff?: FormationFleetProgram;
}

type Protocol = "tcp" | "udp";
type StageMode = "instant" | "cue";

type FleetPreviewCue = {
  offsetMs: number;
  holdMs: number;
  targetGroup: string;
  targetUids?: string[];
  frames: FormationFrame[];
  repeat: number;
};

interface SegOption {
  value: string;
  label: string;
  icon?: React.ReactNode;
}

const Segmented: React.FC<{
  options: SegOption[];
  value: string;
  onChange: (value: string) => void;
}> = ({ options, value, onChange }) => (
  <div className="ios-seg shrink-0">
    {options.map((option) => (
      <button
        key={option.value}
        type="button"
        className={`ios-seg-btn ${value === option.value ? "active" : ""}`}
        onClick={() => onChange(option.value)}
      >
        {option.icon}
        {option.label}
      </button>
    ))}
  </div>
);

const QUICK_TILES: Array<{ num: number; label: string; actionType: number }> = [
  { num: 0, label: "立正", actionType: 1 },
  { num: 9, label: "挥手", actionType: 1 },
  { num: 10, label: "鞠躬", actionType: 1 },
  { num: 1, label: "前进", actionType: 1 },
  { num: 2, label: "后退", actionType: 1 },
  { num: 17, label: "大鹏展翅", actionType: 1 },
  { num: 7, label: "俯卧撑", actionType: 1 },
  { num: 8, label: "仰卧起坐", actionType: 1 },
  { num: 159, label: "自制舞蹈", actionType: 1 },
];

const STAND_POSE = [500, 387, 500, 593, 500, 575, 800, 724, 500, 612, 500, 406, 500, 425, 200, 275];

const DEFAULT_TCP_CUE: TcpCueProgram = {
  id: "tcp-realtime-demo",
  name: "TCP 同步演示",
  steps: [
    { id: "tcp-s1", label: "立正", offsetMs: 0, targetGroup: "ALL", pose: STAND_POSE, durationMs: 800, actionGroup: 0, repeat: 1 },
    { id: "tcp-s2", label: "挥手", offsetMs: 1200, targetGroup: "ALL", pose: STAND_POSE, durationMs: 900, actionGroup: 9, repeat: 1 },
    { id: "tcp-s3", label: "鞠躬", offsetMs: 2600, targetGroup: "ALL", pose: STAND_POSE, durationMs: 900, actionGroup: 10, repeat: 1 },
  ],
};

const MODELS: RobotModel[] = ["Tonybot", "LeArm", "MechDog"];
const QUICK_GROUPS = ["ALL", "A组", "B组", "C组"];

const PREVIEW_EXTRA_COMMANDS: Record<Exclude<RobotModel, "Tonybot">, CommandSpec[]> = {
  MechDog: [
    { id: 1, model: "MechDog", title: "立正", titleEn: "Stand", titleTw: "立正", action: 0, actionType: 1 },
    { id: 2, model: "MechDog", title: "前进小跑", titleEn: "Trot Forward", titleTw: "前進小跑", action: 1, actionType: 1 },
    { id: 3, model: "MechDog", title: "后退", titleEn: "Walk Back", titleTw: "後退", action: 2, actionType: 1 },
    { id: 4, model: "MechDog", title: "打招呼", titleEn: "Wave Hello", titleTw: "打招呼", action: 5, actionType: 2 },
    { id: 5, model: "MechDog", title: "趴下休息", titleEn: "Lie Down", titleTw: "趴下休息", action: 6, actionType: 2 },
    { id: 6, model: "MechDog", title: "伸懒腰", titleEn: "Stretch", titleTw: "伸懶腰", action: 8, actionType: 2 },
  ],
  LeArm: [
    { id: 1, model: "LeArm", title: "回中归位", titleEn: "Home", titleTw: "回中歸位", action: 0, actionType: 1 },
    { id: 2, model: "LeArm", title: "前伸抓取", titleEn: "Grab Forward", titleTw: "前伸抓取", action: 1, actionType: 1 },
    { id: 3, model: "LeArm", title: "左侧搬运", titleEn: "Move Left", titleTw: "左側搬運", action: 2, actionType: 1 },
    { id: 4, model: "LeArm", title: "右侧放置", titleEn: "Place Right", titleTw: "右側放置", action: 3, actionType: 1 },
    { id: 5, model: "LeArm", title: "鞠躬致意", titleEn: "Bow", titleTw: "鞠躬致意", action: 4, actionType: 1 },
  ],
};

/** 反馈条语义：异常文案用 AlertTriangle + warn/danger，正常结果用 CheckCircle2 + accent-2。 */
const feedbackTone = (text: string): { abnormal: boolean; color: string } => {
  if (/失败|错误|未找到|无法|异常|不支持|离线/.test(text)) {
    return { abnormal: true, color: /失败|错误/.test(text) ? "var(--danger)" : "var(--warn)" };
  }
  return { abnormal: false, color: "var(--accent-2)" };
};

const GroupQuickPills: React.FC<{ value: string; onPick: (group: string) => void }> = ({
  value,
  onPick,
}) => (
  <div className="flex flex-wrap items-center gap-1">
    <span className="text-[10px]" style={{ color: "var(--tertiary)" }}>快捷分组</span>
    {QUICK_GROUPS.map((g) => (
      <button
        key={g}
        type="button"
        className={`ios-btn ios-btn-pill text-[10px] px-2 py-0.5 ${value === g ? "ios-btn-primary" : ""}`}
        onClick={() => onPick(g)}
      >
        {g}
      </button>
    ))}
  </div>
);

const formatOffset = (ms: number): string => {
  const total = Math.max(0, ms) / 1000;
  const m = Math.floor(total / 60);
  const s = Math.floor(total % 60);
  const d = Math.floor((total * 10) % 10);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${d}`;
};

const nowIso = (): string => new Date().toISOString();

export const UnifiedFleetView: React.FC<UnifiedFleetViewProps> = ({
  roster,
  onRosterChange,
  cuePrograms,
  onCueProgramsChange,
  officialIndex,
  theme = "dark",
  onOpenFormation,
  formationHandoff,
}) => {
  const [protocol, setProtocol] = useState<Protocol>(formationHandoff?.protocol ?? "tcp");
  const [stageMode, setStageMode] = useState<StageMode>(formationHandoff ? "cue" : "instant");
  const [selected, setSelected] = useState<string[]>(() =>
    roster.filter((r) => r.enabled).map((r) => r.uid)
  );
  const [groupFilter, setGroupFilter] = useState<string>("");

  const [showAdd, setShowAdd] = useState<boolean>(false);
  const [show3dPreview, setShow3dPreview] = useState<boolean>(true);
  const [previewLayout, setPreviewLayout] = useState<FormationLayoutId>("v-shape");
  const [previewScene, setPreviewScene] = useState<StageSceneTheme>("concert");
  const [previewActionLabel, setPreviewActionLabel] = useState<string>("立正待命");
  const previewFramesRef = useRef<FormationFrame[]>([]);
  const previewCuesRef = useRef<FleetPreviewCue[]>([]);
  const previewRequestRef = useRef(0);
  const fireRehearsalRef = useRef<(() => Promise<void>) | null>(null);
  const previewStartTsRef = useRef<number>(0);
  const previewPosesRef = useRef<Record<string, number[]>>({});
  const previewActionCacheRef = useRef<Record<number, FormationFrame[]>>({});
  const [newRobot, setNewRobot] = useState<{ alias: string; ip: string; model: RobotModel; group: string }>({
    alias: "",
    ip: "",
    model: "Tonybot",
    group: "ALL",
  });
  const [editingUid, setEditingUid] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    alias: string;
    ip: string;
    model: RobotModel;
    groupTag: string;
    enabled: boolean;
  } | null>(null);

  const [tcpOnline, setTcpOnline] = useState<Record<string, boolean>>({});
  const [tcpRtt, setTcpRtt] = useState<Record<string, number>>({});
  const [lastCheck, setLastCheck] = useState<number>(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string>("就绪 · 选择机器人后点一下动作磁贴即可群发");

  // 智能扫描 / Web 预览演示
  const [scanning, setScanning] = useState<boolean>(false);
  const [showScanHints, setShowScanHints] = useState<boolean>(false);
  const [scanHintsInput, setScanHintsInput] = useState<string>("");
  const [smartScanReport, setSmartScanReport] = useState<SmartScanReport | null>(null);

  const [macs, setMacs] = useState<Record<string, string>>({});
  const [tcpActionReports, setTcpActionReports] = useState<TcpActionReport[]>([]);
  const [tcpDispatchResults, setTcpDispatchResults] = useState<TcpDispatchResult[]>([]);
  const [dispatchResults, setDispatchResults] = useState<DispatchResult[]>([]);
  const [cueReport, setCueReport] = useState<CueRunReport | null>(null);
  const [tcpRunReport, setTcpRunReport] = useState<TcpRunReport | null>(null);

  const [customActionId, setCustomActionId] = useState<number>(0);
  const [customRepeat, setCustomRepeat] = useState<number>(1);
  const [customActionType, setCustomActionType] = useState<number>(1);

  const [rightModel, setRightModel] = useState<RobotModel>("Tonybot");
  const [commands, setCommands] = useState<CommandSpec[]>([]);
  const [cmdSearch, setCmdSearch] = useState<string>("");
  const [actionSearch, setActionSearch] = useState<string>("");
  const [categoryFilter, setCategoryFilter] = useState<string>("");

  const [selectedProgramIdx, setSelectedProgramIdx] = useState(() =>
    formationHandoff?.protocol === "udp"
      ? Math.max(0, cuePrograms.findIndex((show) => show.id === formationHandoff.program.id))
      : 0
  );
  const [tcpCue, setTcpCue] = useState<TcpCueProgram>(() => {
    if (formationHandoff?.protocol === "tcp") return formationHandoff.program;
    try {
      const saved = localStorage.getItem("hw-tcp-cue");
      return saved ? (JSON.parse(saved) as TcpCueProgram) : DEFAULT_TCP_CUE;
    } catch {
      return DEFAULT_TCP_CUE;
    }
  });
  const [broadcastIp, setBroadcastIp] = useState<string>("255.255.255.255");

  const [countdownSecs, setCountdownSecs] = useState<number>(3);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [rehearsing, setRehearsing] = useState<boolean>(false);
  const [syncDispatch, setSyncDispatch] = useState<boolean>(true);
  const [formationConfirmed, setFormationConfirmed] = useState(false);
  const [musicUrl, setMusicUrl] = useState<string | null>(null);
  const [hasFormationTcp, setHasFormationTcp] = useState(() => {
    try {
      return localStorage.getItem("hw-formation-tcp-cue") !== null;
    } catch {
      return false;
    }
  });
  const musicUrlRef = useRef<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rehearsalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownTickRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const [showDebug, setShowDebug] = useState<boolean>(false);
  const [poseText, setPoseText] = useState<string>(JSON.stringify(STAND_POSE));
  const [poseDuration, setPoseDuration] = useState<number>(500);

  const activeItems = useMemo(
    () => roster.filter((r) => r.enabled && selected.includes(r.uid)),
    [roster, selected]
  );

  // Build compact 3D fleet preview units synced to selected/roster robots (min 4 demo slots if empty)
  const previewUnits = useMemo(() => {
    const source = activeItems.filter((r) => r.model === "Tonybot");
    const count = Math.max(4, Math.min(10, source.length || 4));
    return buildFormationLayout(count, previewLayout, 0.58).map((u, idx) => {
      const real = source[idx];
      return real
        ? { ...u, name: real.alias, linkedRobotId: real.uid, linkedIp: real.ip }
        : u;
    });
  }, [activeItems, previewLayout]);

  const loadPreviewFrames = async (actionId: number) => {
    let frames = previewActionCacheRef.current[actionId];
    if (!frames) {
      const meta = officialIndex.actions.find((a) => a.id === actionId);
      if (meta) {
        try {
          if (isTauriRuntime()) {
            const act = await api.robLoadOfficialAction(meta.slug);
            frames = act.frames.map((f) => ({ durationMs: Math.max(40, f.duration), pose: f.pose }));
          } else {
            const res = await fetch(
              `/tonybot-data/official-actions/actions/${encodeURIComponent(meta.slug)}.json`
            );
            if (res.ok) {
              const doc = (await res.json()) as {
                frames: Array<{ duration?: number; durationMs?: number; pose: number[] }>;
              };
              frames = (doc.frames ?? []).map((f) => ({
                durationMs: Math.max(40, Math.round(f.durationMs ?? f.duration ?? 200)),
                pose: f.pose,
              }));
            }
          }
          if (frames && frames.length > 0) {
            previewActionCacheRef.current[actionId] = frames;
          }
        } catch {
          /* fallback to stand pose */
        }
      }
    }
    return frames ?? [];
  };

  const triggerFleet3dPreview = async (actionId: number, label: string) => {
    const request = ++previewRequestRef.current;
    const frames = await loadPreviewFrames(actionId);
    if (request !== previewRequestRef.current) return;
    setPreviewActionLabel(frames.length ? label : `${label} · 无 3D 帧数据`);
    previewCuesRef.current = [];
    previewFramesRef.current = frames;
    previewStartTsRef.current = performance.now();
  };

  const previewRosterByUid = useMemo(
    () => new Map(roster.map((r) => [r.uid, r])),
    [roster]
  );

  useEffect(() => {
    if (!show3dPreview) return;
    let rafId = 0;
    const step = (now: number) => {
      rafId = window.requestAnimationFrame(step);
      const cues = previewCuesRef.current;
      const elapsed = now - previewStartTsRef.current;
      const next: Record<string, number[]> = {};
      for (const u of previewUnits) {
        const robot = u.linkedRobotId ? previewRosterByUid.get(u.linkedRobotId) : undefined;
        const cue = cues.find((entry) => {
          if (elapsed < entry.offsetMs || elapsed >= entry.offsetMs + entry.holdMs) return false;
          if (entry.targetUids) return !!robot && entry.targetUids.includes(robot.uid);
          return entry.targetGroup === "ALL" || entry.targetGroup === robot?.groupTag ||
            entry.targetGroup === robot?.alias;
        });
        const frames = cue?.frames ?? previewFramesRef.current;
        next[u.id] =
          frames.length > 0
            ? sampleClipPose(frames, elapsed - (cue?.offsetMs ?? 0), cue?.repeat ?? 1)
            : [...FORMATION_STAND_POSE];
      }
      previewPosesRef.current = next;
    };
    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [show3dPreview, previewUnits, previewRosterByUid]);
  const groupTags = useMemo(
    () => Array.from(new Set(roster.map((r) => r.groupTag || "ALL"))),
    [roster]
  );
  const allGroupOptions = useMemo(
    () => Array.from(new Set(["ALL", ...groupTags, ...QUICK_GROUPS])),
    [groupTags]
  );
  const filteredRobots = useMemo(
    () => roster.filter((r) => groupFilter === "" || (r.groupTag || "ALL") === groupFilter),
    [roster, groupFilter]
  );
  const activeProgram = cuePrograms[selectedProgramIdx] ?? null;
  const exactProgram = protocol === "tcp"
    ? tcpCue.steps.some((step) => step.targetUids !== undefined)
    : activeProgram?.steps.some((step) => step.targetUids !== undefined) ?? false;
  useEffect(() => setFormationConfirmed(false), [protocol, tcpCue, activeProgram, activeItems]);
  const feedbackSemantics = feedbackTone(feedback);

  useEffect(() => {
    const valid = roster.filter((r) => r.enabled).map((r) => r.uid);
    setSelected((prev) => {
      const kept = prev.filter((uid) => valid.includes(uid));
      return kept.length > 0 ? kept : valid;
    });
  }, [roster]);

  useEffect(() => {
    if (protocol !== "tcp" || !isTauriRuntime()) return;
    let alive = true;
    const check = async () => {
      await Promise.all(
        roster
          .filter((r) => r.enabled)
          .map(async (r) => {
            const t0 = performance.now();
            let ok = false;
            try {
              ok = (await api.fleetTcpStatus(r.ip)) !== null;
            } catch {
              ok = false;
            }
            const ms = Math.round(performance.now() - t0);
            if (alive) {
              setTcpOnline((prev) => ({ ...prev, [r.uid]: ok }));
              setTcpRtt((prev) => ({ ...prev, [r.uid]: ok ? ms : -1 }));
            }
          })
      );
      if (alive) setLastCheck(Date.now());
    };
    void check();
    const timer = setInterval(() => {
      void check();
    }, 2500);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [protocol, roster]);

  useEffect(() => {
    if (!isTauriRuntime()) {
      if (rightModel === "Tonybot") {
        setCommands(
          officialIndex.actions.map((a) => ({
            id: a.id,
            model: "Tonybot",
            title: a.name,
            titleEn: a.slug,
            titleTw: a.name,
            action: a.id,
            actionType: 1,
          }))
        );
      } else {
        setCommands(PREVIEW_EXTRA_COMMANDS[rightModel]);
      }
      return;
    }
    let alive = true;
    void api
      .loadCommandsByModel(rightModel)
      .then((list) => {
        if (alive) setCommands(list);
      })
      .catch((e) => {
        if (alive) setFeedback(`加载动作表失败：${String(e)}`);
      });
    return () => {
      alive = false;
    };
  }, [rightModel, officialIndex]);

  useEffect(
    () => () => {
      if (rehearsalTimerRef.current !== null) clearTimeout(rehearsalTimerRef.current);
      if (countdownTickRef.current !== null) clearInterval(countdownTickRef.current);
      if (audioRef.current) audioRef.current.pause();
      if (musicUrlRef.current) URL.revokeObjectURL(musicUrlRef.current);
    },
    []
  );

  const clearRehearsalTimers = () => {
    if (rehearsalTimerRef.current !== null) {
      clearTimeout(rehearsalTimerRef.current);
      rehearsalTimerRef.current = null;
    }
    if (countdownTickRef.current !== null) {
      clearInterval(countdownTickRef.current);
      countdownTickRef.current = null;
    }
  };

  const saveRoster = async (next: DeviceRosterItem[]) => {
    onRosterChange(next);
    if (isTauriRuntime()) {
      try {
        await api.fleetSaveRoster(next);
      } catch (e) {
        setFeedback(`保存机群失败：${String(e)}`);
      }
    }
  };

  const commitCuePrograms = async (next: CueProgram[]) => {
    onCueProgramsChange(next);
    if (isTauriRuntime()) {
      try {
        await api.fleetSaveCuePrograms(next);
      } catch (e) {
        setFeedback(`保存节目方案失败：${String(e)}`);
      }
    }
  };

  const saveTcpCue = (next: TcpCueProgram) => {
    setTcpCue(next);
    try {
      const isFormation = next.steps.some((step) => step.targetUids !== undefined);
      localStorage.setItem(isFormation ? "hw-formation-tcp-cue" : "hw-tcp-cue", JSON.stringify(next));
      if (isFormation) setHasFormationTcp(true);
    } catch {
      /* localStorage 不可用时仅保留内存态 */
    }
  };

  const loadSavedTcpCue = (formation: boolean) => {
    try {
      const saved = localStorage.getItem(formation ? "hw-formation-tcp-cue" : "hw-tcp-cue");
      if (saved) setTcpCue(JSON.parse(saved) as TcpCueProgram);
      else if (!formation) setTcpCue(DEFAULT_TCP_CUE);
    } catch (error) {
      setFeedback(`读取 TCP 节目失败：${String(error)}`);
    }
  };

  const tcpTargets = (): [string, string][] => activeItems.map((r) => [r.ip, r.alias]);

  const udpTargets = (): DispatchTarget[] =>
    activeItems.map((r) => ({
      ip: r.ip,
      alias: r.alias,
      model: r.model,
      copies:
        r.lastCalibration && r.lastCalibration.recommendedPlan.copies > 0
          ? r.lastCalibration.recommendedPlan.copies
          : 1,
      delayMs: r.lastCalibration?.recommendedPlan.delayMs || 50,
    }));

  const requireTargets = (): boolean => {
    if (activeItems.length === 0) {
      setFeedback("请先在左侧勾选至少一台机器人");
      return false;
    }
    return true;
  };

  const runAction = async (num: number, actionType: number, label: string) => {
    if (!requireTargets()) return;
    if (!isTauriRuntime()) {
      if (protocol === "tcp") {
        setTcpActionReports(
          activeItems.map((r) => ({
            ip: r.ip,
            alias: r.alias,
            ackOk: true,
            status: 1,
            motionDetected: true,
            maxDelta: 14.6,
            samples: 18,
            error: null,
          }))
        );
      } else {
        setDispatchResults(
          activeItems.map((r) => ({
            ip: r.ip,
            alias: r.alias,
            payload: r.model === "MechDog" ? `CMD|2|${actionType}|${num}|$` : `CMD|2|${num}|$`,
            copiesSent: 1,
            ok: true,
            error: null,
          }))
        );
      }
      setFeedback(`[预览演练] 已模拟下发 ${label} 至 ${activeItems.length} 台设备（连接真机请在桌面端执行）`);
      void triggerFleet3dPreview(num, label);
      return;
    }
    void triggerFleet3dPreview(num, label);
    try {
      setBusy(`下发 ${label} ...`);
      if (protocol === "tcp") {
        const res = await api.fleetTcpRunActionProbed(tcpTargets(), num, customRepeat, 12000);
        setTcpActionReports(res);
        const confirmed = res.filter((r) => r.ackOk && r.motionDetected).length;
        const ok = res.filter((r) => r.ackOk).length;
        setFeedback(
          `✅ ${label} 已送达 ${ok}/${res.length} 台 · 动作已确认触发 ${confirmed}/${res.length}`
        );
      } else {
        const res = await api.fleetDispatchCommand(udpTargets(), num, actionType);
        setDispatchResults(res);
        const ok = res.filter((r) => r.ok).length;
        setFeedback(`✅ ${label} 已送达 ${ok}/${res.length} 台 · 广播指令已发出`);
      }
    } catch (e) {
      setFeedback(`下发失败：${String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const stopAction = async () => {
    previewRequestRef.current += 1;
    previewCuesRef.current = [];
    previewFramesRef.current = [{ durationMs: 300, pose: [...FORMATION_STAND_POSE] }];
    previewStartTsRef.current = performance.now();
    setPreviewActionLabel("已停止 · 回立正");
    if (!requireTargets()) return;
    if (!isTauriRuntime()) {
      setFeedback(`[预览演练] 已模拟指令 ${activeItems.length} 台设备停止当前动作`);
      return;
    }
    try {
      setBusy("停止动作中...");
      if (protocol === "tcp") {
        const res = await api.fleetTcpStopAction(tcpTargets());
        setTcpDispatchResults(res);
        setFeedback(`⏹ 已指令 ${res.length} 台停止当前动作`);
      } else {
        const res = await api.fleetEmergencyStop(udpTargets());
        setDispatchResults(res);
        setFeedback(`⏹ 已广播急停，覆盖 ${res.length} 台`);
      }
    } catch (e) {
      setFeedback(`停止失败：${String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const emergencyStop = async () => {
    if (!isTauriRuntime()) {
      abortRehearsal();
      setFeedback(`[预览演练] 已模拟触发机群急停（覆盖 ${activeItems.length} 台设备）`);
      return;
    }
    try {
      setBusy("全员急停中...");
      await api.fleetAbortCue();
      if (protocol === "tcp") {
        const res = await api.fleetTcpEmergencyStop(tcpTargets());
        setTcpDispatchResults(res);
      } else {
        const res = await api.fleetEmergencyStop(udpTargets());
        setDispatchResults(res);
      }
      setFeedback(`🛑 全员急停已下发，节目编排已中止`);
    } catch (e) {
      setFeedback(`急停失败：${String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  /** 将名册 IP 与用户自定义网段合并为 fleetSmartScan 的 hints。 */
  const computeScanHints = (): string[] => {
    const hints = roster.map((r) => r.ip).filter((ip) => ip.trim().length > 0);
    const custom = scanHintsInput.trim();
    if (custom) {
      custom
        .split(/[\s,;，；]+/)
        .map((part) => part.trim())
        .filter((part) => part.length > 0)
        .forEach((part) => hints.push(part));
    }
    return Array.from(new Set(hints));
  };

  /** 按 MAC（esp32Id）或 IP 在台账中匹配扫描到的设备。 */
  const findScannedMatch = (device: SmartScannedDevice): DeviceRosterItem | undefined => {
    const mac = device.mac?.toUpperCase() ?? "";
    return roster.find(
      (r) =>
        (mac.length > 0 && (r.esp32Id ?? "").toUpperCase() === mac) || r.ip === device.ip
    );
  };

  /** MAC 匹配但 IP 变化：判定为 DHCP 重新分配。 */
  const isDhcpMoved = (device: SmartScannedDevice, match: DeviceRosterItem): boolean =>
    !!device.mac &&
    !!match.esp32Id &&
    match.esp32Id.toUpperCase() === device.mac.toUpperCase() &&
    match.ip !== device.ip;

  /** 一键入库（可批量）：新增未入库设备，同时写回 DHCP 换 IP 的设备。 */
  const importScanned = (devices: SmartScannedDevice[]) => {
    const addable = devices.filter((d) => !findScannedMatch(d));
    const ipUpdates: Array<{ uid: string; ip: string }> = [];
    for (const d of devices) {
      const match = findScannedMatch(d);
      if (match && isDhcpMoved(d, match)) ipUpdates.push({ uid: match.uid, ip: d.ip });
    }
    const base = Date.now();
    const additions: DeviceRosterItem[] = addable.map((d, i) => ({
      uid: `dev-${base}-scan-${i}`,
      alias:
        d.deviceId ||
        (d.mac ? `Tonybot-${d.mac.slice(-4)}` : `Robot-${d.ip.split(".").pop() ?? "?"}`),
      model: d.model ?? "Tonybot",
      ip: d.ip,
      esp32Id: d.mac,
      serialPortHint: null,
      groupTag: "ALL",
      enabled: true,
      lastCalibration: null,
      updatedAt: nowIso(),
    }));
    const next = [...roster, ...additions].map((r) => {
      const update = ipUpdates.find((u) => u.uid === r.uid);
      return update ? { ...r, ip: update.ip, updatedAt: nowIso() } : r;
    });
    void saveRoster(next);
    setSelected((prev) => Array.from(new Set([...prev, ...additions.map((a) => a.uid)])));
    setFeedback(
      `已入库 ${additions.length} 台并自动选中${ipUpdates.length ? `，更新 ${ipUpdates.length} 个 IP` : ""}`
    );
  };

  /** 仅更新 DHCP 换 IP 设备的地址。 */
  const updateScannedIp = (device: SmartScannedDevice) => {
    const match = findScannedMatch(device);
    if (!match) return;
    const next = roster.map((r) =>
      r.uid === match.uid ? { ...r, ip: device.ip, updatedAt: nowIso() } : r
    );
    void saveRoster(next);
    setFeedback(`${match.alias} 的 IP 已更新为 ${device.ip}`);
  };

  /** Web 预览模式：载入 3 台模拟机器人，附带在线 RTT 与双协议徽章。 */
  const loadDemoFleet = () => {
    const stamp = nowIso();
    const demo: DeviceRosterItem[] = [
      { uid: "demo-a1", alias: "Tonybot-A1", ip: "192.168.1.21", model: "Tonybot", esp32Id: "AA:BB:CC:00:00:21", serialPortHint: null, groupTag: "A组", enabled: true, lastCalibration: null, updatedAt: stamp },
      { uid: "demo-a2", alias: "Tonybot-A2", ip: "192.168.1.22", model: "Tonybot", esp32Id: "AA:BB:CC:00:00:22", serialPortHint: null, groupTag: "A组", enabled: true, lastCalibration: null, updatedAt: stamp },
      { uid: "demo-b1", alias: "Tonybot-B1", ip: "192.168.1.23", model: "Tonybot", esp32Id: "AA:BB:CC:00:00:23", serialPortHint: null, groupTag: "B组", enabled: true, lastCalibration: null, updatedAt: stamp },
    ];
    const knownIps = new Set(roster.map((r) => r.ip));
    const additions = demo.filter((d) => !knownIps.has(d.ip));
    void saveRoster([...roster, ...additions]);
    setSelected((prev) => Array.from(new Set([...prev, ...additions.map((d) => d.uid)])));
    setTcpOnline((prev) => ({ ...prev, "demo-a1": true, "demo-a2": true, "demo-b1": true }));
    setTcpRtt((prev) => ({ ...prev, "demo-a1": 12, "demo-a2": 18, "demo-b1": 24 }));
    setSmartScanReport({
      devices: additions.map((d, i) => ({
        ip: d.ip,
        mac: d.esp32Id,
        deviceId: d.alias,
        model: d.model,
        supportsTcp: true,
        supportsUdp: true,
        rttMs: [12, 18, 24][i] ?? 15,
        subnet: "192.168.1.0/24",
      })),
      scannedSubnets: ["192.168.1.0/24"],
      elapsedMs: 1800,
      udpError: null,
    });
    setFeedback(
      isTauriRuntime()
        ? "已载入 3 台演示机器人用于体验编组与排练"
        : "Web 预览模式：已载入演示机群用于体验编组与排练，真机扫描请在桌面端运行"
    );
  };

  /** 智能扫描：并行 TCP 9028 握手 + UDP 9027/9025 广播/单播。 */
  const autoScan = async () => {
    if (!isTauriRuntime()) {
      loadDemoFleet();
      return;
    }
    try {
      setScanning(true);
      setBusy("扫描机群中...");
      const report = await api.fleetSmartScan(2600, computeScanHints(), broadcastIp || null);
      setSmartScanReport(report);
      setFeedback(
        `智能扫描完成：发现 ${report.devices.length} 台设备 · 覆盖 ${report.scannedSubnets.length} 个网段`
      );
    } catch (e) {
      setFeedback(`扫描失败：${String(e)}`);
    } finally {
      setScanning(false);
      setBusy(null);
    }
  };

  const addRobot = () => {
    if (!newRobot.alias.trim() || !newRobot.ip.trim()) {
      setFeedback("请填写名称与 IP");
      return;
    }
    const item: DeviceRosterItem = {
      uid: `dev-${Date.now()}`,
      alias: newRobot.alias.trim(),
      ip: newRobot.ip.trim(),
      model: newRobot.model,
      groupTag: newRobot.group.trim() || "ALL",
      esp32Id: null,
      serialPortHint: null,
      enabled: true,
      lastCalibration: null,
      updatedAt: nowIso(),
    };
    void saveRoster([...roster, item]);
    setNewRobot({ alias: "", ip: "", model: "Tonybot", group: "ALL" });
    setShowAdd(false);
    setFeedback(`已添加 ${item.alias}`);
  };

  const startEditing = (item: DeviceRosterItem) => {
    setEditingUid(item.uid);
    setEditDraft({
      alias: item.alias,
      ip: item.ip,
      model: item.model,
      groupTag: item.groupTag,
      enabled: item.enabled,
    });
  };

  const commitEditing = () => {
    if (!editingUid || !editDraft) return;
    const next = roster.map((r) =>
      r.uid === editingUid ? { ...r, ...editDraft, updatedAt: nowIso() } : r
    );
    void saveRoster(next);
    setEditingUid(null);
    setEditDraft(null);
    setFeedback("机器人信息已更新");
  };

  const calibrateDevice = async (item: DeviceRosterItem) => {
    if (!isTauriRuntime()) {
      const mockRtt = 14 + (item.alias.length % 12);
      const mockCal = {
        ip: item.ip,
        targetModel: item.model,
        probed: 3,
        replies: 3,
        replyId: item.alias,
        detectedModel: item.model,
        medianRttMs: mockRtt,
        status: "ready" as const,
        recommendedPlan: { copies: 1, delayMs: 28 },
      };
      await saveRoster(
        roster.map((r) => (r.uid === item.uid ? { ...r, lastCalibration: mockCal, updatedAt: nowIso() } : r))
      );
      setFeedback(`[预览演练] ${item.alias} 模拟校准就绪 · RTT ${mockRtt}ms`);
      return;
    }
    try {
      setBusy(`校准 ${item.alias} ...`);
      const cal = await api.fleetCalibrateDevice(item.ip, item.model, 3);
      const next = roster.map((r) =>
        r.uid === item.uid ? { ...r, lastCalibration: cal, updatedAt: nowIso() } : r
      );
      await saveRoster(next);
      setFeedback(
        `${item.alias} 校准完成：${cal.status} · RTT ${cal.medianRttMs ?? "-"}ms`
      );
    } catch (e) {
      setFeedback(`校准失败：${String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  /** UDP 模式：依次校准全部已选机器人并写回台账。 */
  const batchCalibrate = async () => {
    const targets = roster.filter((r) => r.enabled && selected.includes(r.uid));
    if (targets.length === 0) {
      setFeedback("请先勾选至少一台机器人");
      return;
    }
    if (!isTauriRuntime()) {
      const targetIds = new Set(targets.map((t) => t.uid));
      const next = roster.map((r, idx) =>
        targetIds.has(r.uid)
          ? {
              ...r,
              lastCalibration: {
                ip: r.ip,
                targetModel: r.model,
                probed: 3,
                replies: 3,
                replyId: r.alias,
                detectedModel: r.model,
                medianRttMs: 12 + idx * 4,
                status: "ready" as const,
                recommendedPlan: { copies: 1, delayMs: 26 },
              },
              updatedAt: nowIso(),
            }
          : r
      );
      await saveRoster(next);
      setFeedback(`[预览演练] 批量校准完成：${targets.length}/${targets.length} 台就绪`);
      return;
    }
    try {
      setBusy(`批量校准 ${targets.length} 台...`);
      let next = [...roster];
      let ready = 0;
      for (const item of targets) {
        const cal = await api.fleetCalibrateDevice(item.ip, item.model, 3);
        next = next.map((r) =>
          r.uid === item.uid ? { ...r, lastCalibration: cal, updatedAt: nowIso() } : r
        );
        if (cal.status === "ready") ready++;
      }
      await saveRoster(next);
      setFeedback(`批量校准完成：${ready}/${targets.length} 台就绪`);
    } catch (e) {
      setFeedback(`批量校准失败：${String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const selectAll = () =>
    setSelected((prev) =>
      Array.from(new Set([...prev, ...filteredRobots.filter((r) => r.enabled).map((r) => r.uid)]))
    );
  const clearSelection = () => setSelected([]);

  const handlePing = async () => {
    if (!requireTargets()) return;
    if (!isTauriRuntime()) {
      const next: Record<string, string> = {};
      activeItems.forEach((r, idx) => {
        next[r.alias] = r.esp32Id ?? `AABBCC0000${String(21 + idx).padStart(2, "0")}`;
      });
      setMacs(next);
      setFeedback(`[预览演练] 模拟握手成功 ${activeItems.length}/${activeItems.length} 台`);
      return;
    }
    try {
      setBusy("TCP 握手探测中...");
      const next: Record<string, string> = {};
      for (const r of activeItems) {
        try {
          next[r.alias] = await api.fleetTcpPing(r.ip);
        } catch {
          /* 单机失败不影响其余 */
        }
      }
      setMacs(next);
      setFeedback(`握手成功 ${Object.keys(next).length}/${activeItems.length} 台 · MAC 已显示`);
    } catch (e) {
      setFeedback(`握手失败：${String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const handleSendPose = async () => {
    if (!requireTargets()) return;
    try {
      const pose = JSON.parse(poseText) as number[];
      if (!Array.isArray(pose) || pose.length !== 16) {
        setFeedback("姿态必须是 16 个 0–1000 的整数");
        return;
      }
      if (!isTauriRuntime()) {
        setTcpDispatchResults(
          activeItems.map((r) => ({
            ip: r.ip,
            alias: r.alias,
            ok: true,
            status: 1,
            pitch: 0.4,
            roll: -0.2,
            error: null,
          }))
        );
        setFeedback(`[预览演练] 模拟单帧姿态已下发至 ${activeItems.length} 台设备`);
        return;
      }
      setBusy("单帧姿态下发中...");
      const res = await api.fleetTcpSendPose(tcpTargets(), pose, poseDuration);
      setTcpDispatchResults(res);
      const ok = res.filter((r) => r.ok).length;
      setFeedback(`姿态已下发：${ok}/${res.length} 台 ACK`);
    } catch (e) {
      setFeedback(`姿态下发失败：${String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const fireRehearsal = async () => {
    if (syncDispatch && exactProgram && isTauriRuntime() && !formationConfirmed) {
      setRehearsing(false);
      setFeedback("请先核对现场站位、通信协议及各机板载动作编号。");
      return;
    }
    const request = ++previewRequestRef.current;
    const previewSteps = protocol === "tcp" ? tcpCue.steps : activeProgram?.steps ?? [];
    const previewCues = await Promise.all(previewSteps.map(async (step): Promise<FleetPreviewCue> => {
      const repeat = "action" in step ? 1 : step.repeat ?? 1;
      const action = "action" in step ? step.action : step.actionGroup;
      const frames = action != null
        ? await loadPreviewFrames(action)
        : "pose" in step ? [{ durationMs: step.durationMs, pose: step.pose }] : [];
      return {
        offsetMs: step.offsetMs,
        holdMs: step.holdMs || frames.reduce((total, frame) => total + frame.durationMs, 0) * repeat,
        targetGroup: step.targetGroup,
        targetUids: step.targetUids,
        frames,
        repeat,
      };
    }));
    if (request !== previewRequestRef.current) return;
    previewFramesRef.current = [];
    previewCuesRef.current = previewCues.sort((a, b) => b.offsetMs - a.offsetMs);
    previewStartTsRef.current = performance.now();
    setPreviewActionLabel(previewCues.length ? "节目预演" : "立正待命");
    if (musicUrlRef.current) {
      const audio = new Audio(musicUrlRef.current);
      audioRef.current = audio;
      void audio.play().catch(() => {
        setFeedback("音乐播放失败，请检查音频文件或浏览器权限");
      });
    }
    if (!syncDispatch) {
      setRehearsing(false);
      setFeedback("已启动 3D 节目预演");
      return;
    }
    if (!isTauriRuntime()) {
      setRehearsing(false);
      const stepCount = protocol === "tcp" ? tcpCue.steps.length : (activeProgram?.steps.length ?? 0);
      setFeedback(
        `[预览演练] 已模拟启动排练（${stepCount} 步 · ${activeItems.length} 台，真机同步请在桌面端执行）`
      );
      return;
    }
    try {
      if (protocol === "tcp") {
        const tuples = activeItems.map(
          (r) => [r.ip, r.alias, r.groupTag] as [string, string, string]
        );
        const rep = await api.fleetTcpPlayCue(tcpCue, tuples, exactProgram ? activeItems : undefined);
        setTcpRunReport(rep);
        setFeedback(`${rep.aborted ? "排练已中止" : "发送完成"} · ${rep.programName} · ${rep.steps.length} 步`);
      } else {
        if (!activeProgram) {
          setFeedback("请先新建或选择节目方案");
          return;
        }
        const rep = await api.fleetPlayCueProgram(activeProgram, exactProgram ? activeItems : roster);
        setCueReport(rep);
        setFeedback(`${rep.aborted ? "排练已中止" : "发送完成"} · ${rep.programName} · ${rep.executedSteps.length} 步`);
      }
    } catch (e) {
      setFeedback(`排练下发失败：${String(e)}`);
    } finally {
      setRehearsing(false);
    }
  };

  fireRehearsalRef.current = fireRehearsal;
  const startRehearsal = () => {
    clearRehearsalTimers();
    setRehearsing(true);
    if (countdownSecs === 0) {
      void fireRehearsalRef.current?.();
      return;
    }
    setCountdown(countdownSecs);
    setFeedback(`倒计时 ${countdownSecs}s：时间到自动播放音乐并下发机群编排`);
    countdownTickRef.current = setInterval(() => {
      setCountdown((c) => (c === null ? null : Math.max(0, c - 1)));
    }, 1000);
    rehearsalTimerRef.current = setTimeout(() => {
      if (countdownTickRef.current !== null) {
        clearInterval(countdownTickRef.current);
        countdownTickRef.current = null;
      }
      rehearsalTimerRef.current = null;
      setCountdown(null);
      void fireRehearsalRef.current?.();
    }, countdownSecs * 1000);
  };

  const abortRehearsal = () => {
    previewRequestRef.current += 1;
    previewCuesRef.current = [];
    previewFramesRef.current = [];
    setPreviewActionLabel("立正待命");
    clearRehearsalTimers();
    setCountdown(null);
    setRehearsing(false);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    if (isTauriRuntime()) {
      void api.fleetAbortCue()
        .then(() => setFeedback("⏹ 排练已中止：音乐暂停，机群编排取消"))
        .catch((e) => setFeedback(`中止失败：${String(e)}`));
    } else {
      setFeedback("⏹ 排练已中止：音乐已暂停");
    }
  };

  const handleMusicFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    if (musicUrlRef.current) {
      URL.revokeObjectURL(musicUrlRef.current);
      musicUrlRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (file) {
      const url = URL.createObjectURL(file);
      musicUrlRef.current = url;
      setMusicUrl(url);
      setFeedback(`已载入音乐：${file.name}`);
    } else {
      setMusicUrl(null);
    }
  };

  const updateCuePrograms = (next: CueProgram[]) => onCueProgramsChange(next);

  const createProgram = () => {
    const next: CueProgram = {
      id: `cue-${Date.now()}`,
      name: `编队演出 #${cuePrograms.length + 1}`,
      model: rightModel,
      description: "多机时间线节目",
      steps: [
        { id: `s-${Date.now()}-1`, label: "全员立正", offsetMs: 0, action: 0, actionType: 1, targetGroup: "ALL", holdMs: 1200 },
        { id: `s-${Date.now()}-2`, label: "挥手问好", offsetMs: 1500, action: 9, actionType: 1, targetGroup: "ALL", holdMs: 2500 },
      ],
      updatedAt: nowIso(),
    };
    const list = [...cuePrograms, next];
    void commitCuePrograms(list);
    setSelectedProgramIdx(list.length - 1);
  };

  const addCueStep = (label: string, action: number, actionType: number) => {
    if (exactProgram) {
      setFeedback("添加阵列动作请回到「阵列场景」编辑后重新生成节目。");
      return;
    }
    if (!activeProgram) {
      setFeedback("请先新建或选择节目方案");
      return;
    }
    const step: CueStep = {
      id: `s-${Date.now()}`,
      label,
      offsetMs: activeProgram.steps.length * 1200,
      action,
      actionType,
      targetGroup: "ALL",
      holdMs: 1200,
    };
    const next = cuePrograms.map((p, i) =>
      i === selectedProgramIdx
        ? { ...p, steps: [...p.steps, step], updatedAt: nowIso() }
        : p
    );
    void commitCuePrograms(next);
    setFeedback(`已加入节目单：${label}`);
  };

  const addTcpStep = (label: string, actionGroup: number) => {
    if (exactProgram) {
      setFeedback("添加阵列动作请回到「阵列场景」编辑后重新生成节目。");
      return;
    }
    const step: TcpCueStep = {
      id: `s-${Date.now()}`,
      label,
      offsetMs: tcpCue.steps.length * 1200,
      targetGroup: "ALL",
      pose: [...STAND_POSE],
      durationMs: 500,
      actionGroup,
      repeat: 1,
    };
    saveTcpCue({ ...tcpCue, steps: [...tcpCue.steps, step] });
    setFeedback(`已加入 TCP 时间线：${label}`);
  };

  const updateStep = (idx: number, patch: Partial<CueStep>) => {
    const next = cuePrograms.map((p, i) =>
      i === selectedProgramIdx
        ? {
            ...p,
            steps: p.steps.map((s, si) => (si === idx ? { ...s, ...patch } : s)),
          }
        : p
    );
    updateCuePrograms(next);
  };

  const updateTcpStep = (idx: number, patch: Partial<TcpCueStep>) =>
    saveTcpCue({
      ...tcpCue,
      steps: tcpCue.steps.map((s, si) => (si === idx ? { ...s, ...patch } : s)),
    });

  const moveStep = (idx: number, dir: -1 | 1) => {
    const next = [...(activeProgram?.steps ?? [])];
    const j = idx + dir;
    if (j < 0 || j >= next.length || !activeProgram) return;
    [next[idx], next[j]] = [next[j], next[idx]];
    void commitCuePrograms(
      cuePrograms.map((p, i) =>
        i === selectedProgramIdx ? { ...p, steps: next, updatedAt: nowIso() } : p
      )
    );
  };

  const moveTcpStep = (idx: number, dir: -1 | 1) => {
    const next = [...tcpCue.steps];
    const j = idx + dir;
    if (j < 0 || j >= next.length) return;
    [next[idx], next[j]] = [next[j], next[idx]];
    saveTcpCue({ ...tcpCue, steps: next });
  };

  const removeStep = (idx: number) => {
    if (!activeProgram) return;
    void commitCuePrograms(
      cuePrograms.map((p, i) =>
        i === selectedProgramIdx
          ? { ...p, steps: p.steps.filter((_, si) => si !== idx), updatedAt: nowIso() }
          : p
      )
    );
  };

  const removeTcpStep = (idx: number) =>
    saveTcpCue({ ...tcpCue, steps: tcpCue.steps.filter((_, si) => si !== idx) });

  const exportTcpCue = () => {
    const blob = new Blob([JSON.stringify(tcpCue, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${tcpCue.name || "tcp-cue"}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const importTcpCue = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        saveTcpCue(JSON.parse(await file.text()) as TcpCueProgram);
        setFeedback("TCP 时间线已导入");
      } catch (e) {
        setFeedback(`导入失败：${String(e)}`);
      }
    };
    input.click();
  };

  const filteredOfficial = useMemo(() => {
    const q = actionSearch.trim().toLowerCase();
    return officialIndex.actions
      .filter((a) => (categoryFilter === "" || a.category === categoryFilter))
      .filter(
        (a) =>
          q === "" ||
          a.name.toLowerCase().includes(q) ||
          String(a.id).includes(q) ||
          a.slug.toLowerCase().includes(q)
      );
  }, [officialIndex, actionSearch, categoryFilter]);

  const filteredCommands = useMemo(() => {
    const q = cmdSearch.trim().toLowerCase();
    return commands.filter(
      (c) =>
        q === "" ||
        c.title.toLowerCase().includes(q) ||
        c.titleEn.toLowerCase().includes(q) ||
        String(c.action).includes(q)
    );
  }, [commands, cmdSearch]);

  const onlineCount =
    protocol === "tcp"
      ? roster.filter((r) => r.enabled && tcpOnline[r.uid] === true).length
      : roster.filter((r) => r.enabled && r.lastCalibration?.status === "ready").length;

  const statusDot = (uid: string, item: DeviceRosterItem) => {
    const tcpState = tcpOnline[uid];
    const ok = protocol === "tcp" ? tcpState === true : item.lastCalibration?.status === "ready";
    const rtt = protocol === "tcp" ? tcpRtt[uid] : (item.lastCalibration?.medianRttMs ?? -1);
    const label =
      protocol === "tcp"
        ? tcpState === true
          ? `${rtt >= 0 ? rtt + "ms" : "在线"}`
          : tcpState === false
            ? "离线"
            : "待检测"
        : ok
          ? `${rtt >= 0 ? rtt + "ms" : "就绪"}`
          : (item.lastCalibration?.status ?? "未校准");
    return (
      <span className="flex items-center gap-1 text-[11px]" style={{ color: ok ? "var(--accent-2)" : "var(--tertiary)" }}>
        <span
          style={{
            width: 7,
            height: 7,
            borderRadius: "50%",
            background: ok ? "var(--accent-2)" : "var(--tertiary)",
            flexShrink: 0,
          }}
        />
        {label}
      </span>
    );
  };

  return (
    <div className="h-full w-full p-3 grid grid-cols-1 lg:grid-cols-[276px_minmax(0,1fr)_296px] gap-3 overflow-hidden">
      {/* 左栏：我的机群 */}
      <div className="ios-glass rounded-[20px] flex flex-col overflow-hidden min-h-0">
        <div className="p-3 pb-2.5 shrink-0 space-y-2" style={{ borderBottom: "0.5px solid var(--line)" }}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Radio size={15} style={{ color: "var(--accent)" }} className="shrink-0" />
              <span className="text-sm font-semibold truncate">我的机群</span>
            </div>
            <span
              className="text-[11px] font-mono px-2 py-0.5 rounded-full shrink-0"
              style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
            >
              {onlineCount}/{roster.length} 在线
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <div className="flex items-center gap-1 min-w-0">
              <button
                type="button"
                className="ios-btn flex-1 min-w-0"
                onClick={() => void autoScan()}
                disabled={scanning || !!busy}
                title="智能扫描：TCP 9028 握手 + UDP 9027/9025 广播与单播"
              >
                <RefreshCw size={13} className={scanning ? "animate-spin" : ""} />
                {scanning ? "扫描中..." : "自动扫描"}
              </button>
              <button
                type="button"
                className={`ios-btn px-2 shrink-0 ${showScanHints ? "ios-btn-primary" : ""}`}
                onClick={() => setShowScanHints((v) => !v)}
                title="自定义扫描网段"
                aria-label="自定义扫描网段"
              >
                <Settings2 size={13} />
              </button>
            </div>
            <button
              type="button"
              className="ios-btn ios-btn-primary w-full"
              onClick={() => setShowAdd((v) => !v)}
            >
              <Plus size={13} />
              添加设备
            </button>
          </div>

          {showScanHints && (
            <input
              className="ios-input w-full text-[11px]"
              placeholder="可选网段，如 192.168.43 或 192.168.1.0/24"
              value={scanHintsInput}
              onChange={(e) => setScanHintsInput(e.target.value)}
            />
          )}

          {showAdd && (
            <div className="ios-card p-2.5 mt-2 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <input
                  className="ios-input"
                  placeholder="名称"
                  value={newRobot.alias}
                  onChange={(e) => setNewRobot({ ...newRobot, alias: e.target.value })}
                />
                <input
                  className="ios-input"
                  placeholder="IP 地址"
                  value={newRobot.ip}
                  onChange={(e) => setNewRobot({ ...newRobot, ip: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select
                  className="ios-select"
                  value={newRobot.model}
                  onChange={(e) => setNewRobot({ ...newRobot, model: e.target.value as RobotModel })}
                >
                  {MODELS.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
                <input
                  className="ios-input"
                  placeholder="分组（可自定义）"
                  value={newRobot.group}
                  onChange={(e) => setNewRobot({ ...newRobot, group: e.target.value })}
                />
              </div>
              <GroupQuickPills
                value={newRobot.group}
                onPick={(g) => setNewRobot({ ...newRobot, group: g })}
              />
              <div className="flex justify-end gap-1.5">
                <button type="button" className="ios-btn" onClick={() => setShowAdd(false)}>取消</button>
                <button type="button" className="ios-btn ios-btn-primary" onClick={addRobot}>确认添加</button>
              </div>
            </div>
          )}

          <div className="space-y-1.5 mt-2">
            <div className="flex items-center flex-wrap gap-1">
              <button
                type="button"
                className={`ios-btn ios-btn-pill text-[11px] px-2 py-0.5 shrink-0 ${groupFilter === "" ? "ios-btn-primary" : ""}`}
                onClick={() => setGroupFilter("")}
              >
                全部
              </button>
              {groupTags.map((g) => (
                <button
                  key={g}
                  type="button"
                  className={`ios-btn ios-btn-pill text-[11px] px-2 py-0.5 shrink-0 ${groupFilter === g ? "ios-btn-primary" : ""}`}
                  onClick={() => setGroupFilter(g)}
                >
                  {g}
                </button>
              ))}
              <div className="ml-auto flex items-center gap-1 shrink-0">
                {protocol === "udp" && (
                  <button
                    type="button"
                    className="ios-btn text-[11px] px-1.5 py-0.5"
                    onClick={() => void batchCalibrate()}
                    title="批量 RTT 校准已选设备"
                  >
                    <Activity size={11} />
                    校准
                  </button>
                )}
                <button type="button" className="ios-btn text-[11px] px-2 py-0.5" onClick={selectAll}>全选</button>
                <button type="button" className="ios-btn text-[11px] px-2 py-0.5" onClick={clearSelection}>清空</button>
              </div>
            </div>
          </div>
        </div>

        {smartScanReport && (
          <div className="ios-card p-2.5 mx-2.5 mt-2 shrink-0 space-y-2" style={{ borderColor: "var(--accent)" }}>
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[11px] font-semibold shrink-0">扫描发现</span>
                <span className="text-[10px] shrink-0 tabular-nums" style={{ color: "var(--tertiary)" }}>
                  {(smartScanReport.elapsedMs / 1000).toFixed(1)}s
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {(() => {
                  const pendingCount = smartScanReport.devices.filter((d) => {
                    const m = findScannedMatch(d);
                    return !m || isDhcpMoved(d, m);
                  }).length;
                  if (smartScanReport.devices.length > 0 && pendingCount === 0) {
                    return (
                      <span
                        className="text-[10px] px-2 py-0.5 rounded-full"
                        style={{ background: "var(--success-soft)", color: "var(--accent-2)" }}
                      >
                        已全部入库
                      </span>
                    );
                  }
                  return (
                    <button
                      type="button"
                      className="ios-btn ios-btn-success text-[10px] px-2 py-0.5"
                      onClick={() => importScanned(smartScanReport.devices)}
                      disabled={smartScanReport.devices.length === 0}
                    >
                      全部入库{pendingCount > 0 ? ` (${pendingCount})` : ""}
                    </button>
                  );
                })()}
                <button
                  type="button"
                  className="ios-btn px-1.5 py-0.5"
                  title="关闭扫描结果"
                  aria-label="关闭扫描结果"
                  onClick={() => setSmartScanReport(null)}
                >
                  <X size={12} />
                </button>
              </div>
            </div>
            {smartScanReport.scannedSubnets.length > 0 && (
              <div className="flex items-center flex-wrap gap-1">
                {smartScanReport.scannedSubnets.map((subnet) => (
                  <span
                    key={subnet}
                    className="text-[10px] font-mono px-2 py-0.5 rounded-full shrink-0"
                    style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                  >
                    {subnet}
                  </span>
                ))}
              </div>
            )}

            {smartScanReport.udpError && (
              <div
                className="text-[10px] px-2 py-1 rounded-lg leading-snug"
                style={{ background: "var(--warn-soft)", color: "var(--warn)" }}
              >
                UDP 提示：{smartScanReport.udpError}
              </div>
            )}

            <div className="space-y-1 max-h-40 overflow-y-auto pr-0.5">
              {smartScanReport.devices.length === 0 && (
                <div className="text-[11px] text-center py-1" style={{ color: "var(--tertiary)" }}>
                  未发现设备，可添加自定义网段后重试
                </div>
              )}
              {smartScanReport.devices.map((device, i) => {
                const match = findScannedMatch(device);
                const moved = match ? isDhcpMoved(device, match) : false;
                return (
                  <div
                    key={`${device.ip}-${i}`}
                    className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg"
                    style={{ background: "var(--fill)" }}
                  >
                    <div className="flex flex-col min-w-0">
                      <div className="flex items-center gap-1">
                        <span className="text-[11px] font-medium truncate">{device.ip}</span>
                        {device.supportsTcp && (
                          <span
                            className="text-[9px] font-bold px-1 rounded shrink-0"
                            style={{ background: "var(--accent-2-soft)", color: "var(--accent-2)" }}
                          >
                            TCP
                          </span>
                        )}
                        {device.supportsUdp && (
                          <span
                            className="text-[9px] font-bold px-1 rounded shrink-0"
                            style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                          >
                            UDP
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] truncate" style={{ color: "var(--tertiary)" }}>
                        {device.mac
                          ? `MAC ·${device.mac.replace(/:/g, "").slice(-4)}`
                          : (device.deviceId ?? "—")} · {device.rttMs}ms
                      </span>
                    </div>
                    <div className="shrink-0">
                      {!match ? (
                        <button
                          type="button"
                          className="ios-btn ios-btn-primary text-[10px] px-1.5 py-0.5"
                          onClick={() => importScanned([device])}
                        >
                          + 入库
                        </button>
                      ) : moved ? (
                        <button
                          type="button"
                          className="ios-btn ios-btn-warn text-[10px] px-1.5 py-0.5"
                          title="一键更新 IP"
                          onClick={() => updateScannedIp(device)}
                        >
                          DHCP 更新
                        </button>
                      ) : (
                        <span className="text-[10px]" style={{ color: "var(--accent-2)" }}>
                          已入库
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-2.5 space-y-2 min-h-0">
          {filteredRobots.length === 0 && (
            <div className="text-center text-xs py-8 space-y-2" style={{ color: "var(--tertiary)" }}>
              <div>暂无设备，点「自动扫描」或「添加」开始</div>
              {!isTauriRuntime() && (
                <button type="button" className="ios-btn ios-btn-primary" onClick={loadDemoFleet}>
                  <Play size={13} />
                  载入演示机群
                </button>
              )}
            </div>
          )}
          {filteredRobots.map((item) => {
            const isSel = selected.includes(item.uid);
            const isEditing = editingUid === item.uid && editDraft !== null;
            return (
              <div
                key={item.uid}
                className="ios-card ios-card-interactive p-2.5 cursor-pointer"
                style={isSel ? { borderColor: "var(--accent)", background: "var(--accent-soft)" } : undefined}
                onClick={() =>
                  setSelected((prev) =>
                    prev.includes(item.uid) ? prev.filter((u) => u !== item.uid) : [...prev, item.uid]
                  )
                }
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="flex items-center justify-center shrink-0"
                      style={{
                        width: 18,
                        height: 18,
                        borderRadius: 6,
                        background: isSel ? "var(--accent)" : "var(--fill)",
                        color: isSel ? "#ffffff" : "var(--muted)",
                      }}
                    >
                      {isSel ? <Check size={12} /> : <span className="text-[10px]">•</span>}
                    </span>
                    <span className="text-xs font-semibold truncate">{item.alias}</span>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="ios-btn text-[11px] px-1.5 py-1"
                      title="编辑"
                      onClick={() => (isEditing ? (setEditingUid(null), setEditDraft(null)) : startEditing(item))}
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      type="button"
                      className="ios-btn text-[11px] px-1.5 py-1"
                      title="UDP 校准"
                      onClick={() => void calibrateDevice(item)}
                    >
                      <Activity size={12} />
                    </button>
                    <button
                      type="button"
                      className="ios-btn ios-btn-danger-soft text-[11px] px-1.5 py-1"
                      title="删除"
                      onClick={() => void saveRoster(roster.filter((r) => r.uid !== item.uid))}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 mt-1.5">
                  <span className="text-[11px] truncate" style={{ color: "var(--muted)" }}>{item.ip}</span>
                  {statusDot(item.uid, item)}
                </div>

                <div className="flex items-center gap-1.5 mt-1.5">
                  <span
                    className="ios-btn ios-btn-pill text-[10px] px-2 py-0.5"
                    style={{ background: "var(--fill)", color: "var(--muted)" }}
                  >
                    {item.groupTag || "ALL"}
                  </span>
                  <span
                    className="ios-btn ios-btn-pill text-[10px] px-2 py-0.5"
                    style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                  >
                    {item.model}
                  </span>
                  {!item.enabled && (
                    <span className="text-[10px]" style={{ color: "var(--danger)" }}>已禁用</span>
                  )}
                </div>

                {isEditing && editDraft && (
                  <div className="ios-card p-2 mt-2 space-y-2" onClick={(e) => e.stopPropagation()}>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        className="ios-input"
                        value={editDraft.alias}
                        placeholder="别名"
                        onChange={(e) => setEditDraft({ ...editDraft, alias: e.target.value })}
                      />
                      <input
                        className="ios-input"
                        value={editDraft.ip}
                        placeholder="IP"
                        onChange={(e) => setEditDraft({ ...editDraft, ip: e.target.value })}
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        className="ios-select"
                        value={editDraft.model}
                        onChange={(e) => setEditDraft({ ...editDraft, model: e.target.value as RobotModel })}
                      >
                        {MODELS.map((m) => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                      <input
                        className="ios-input"
                        placeholder="分组（可自定义）"
                        value={editDraft.groupTag}
                        onChange={(e) => setEditDraft({ ...editDraft, groupTag: e.target.value })}
                      />
                    </div>
                    <GroupQuickPills
                      value={editDraft.groupTag}
                      onPick={(g) => setEditDraft({ ...editDraft, groupTag: g })}
                    />
                    <label className="flex items-center gap-1.5 text-xs" style={{ color: "var(--muted)" }}>
                      <input
                        type="checkbox"
                        checked={editDraft.enabled}
                        onChange={(e) => setEditDraft({ ...editDraft, enabled: e.target.checked })}
                      />
                      启用此设备
                    </label>
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        className="ios-btn text-[11px]"
                        onClick={() => {
                          setEditingUid(null);
                          setEditDraft(null);
                        }}
                      >
                        取消
                      </button>
                      <button type="button" className="ios-btn ios-btn-primary text-[11px]" onClick={commitEditing}>
                        保存
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 中栏：主控舞台 */}
      <div className="ios-glass rounded-[20px] flex flex-col overflow-hidden min-h-0">
        <div
          className="p-3 pb-2.5 shrink-0 flex flex-wrap items-center justify-between gap-2"
          style={{ borderBottom: "0.5px solid var(--line)" }}
        >
          <Segmented
            value={stageMode}
            onChange={(v) => setStageMode(v as StageMode)}
            options={[
              { value: "instant", label: "即时遥控", icon: <Zap size={13} /> },
              { value: "cue", label: "节目编排", icon: <ListMusic size={13} /> },
            ]}
          />
          <Segmented
            value={protocol}
            onChange={(v) => setProtocol(v as Protocol)}
            options={[
              { value: "tcp", label: "TCP 实时", icon: <Wifi size={13} /> },
              { value: "udp", label: "UDP 广播", icon: <Radio size={13} /> },
            ]}
          />
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShow3dPreview((v) => !v)}
              className={`ios-btn ios-btn-pill text-[11px] px-2.5 py-1 ${
                show3dPreview ? "ios-btn-primary" : ""
              }`}
              title="展开或收起实时 3D 阵列预览"
            >
              <Sparkles size={12} />
              3D 预览
            </button>
            {onOpenFormation && (
              <button
                type="button"
                onClick={onOpenFormation}
                className="ios-btn ios-btn-pill text-[11px] px-2.5 py-1"
                title="进入全屏「阵列场景」精细编排阵型、人浪与灯光"
              >
                阵列场景 →
              </button>
            )}
            <span className="text-xs ml-1" style={{ color: "var(--muted)" }}>
              已选 {activeItems.length} 台
            </span>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-3 min-h-0">
          {show3dPreview && (
            <div className="ios-card overflow-hidden p-0">
              <div
                className="px-3 py-1.5 flex items-center justify-between gap-2 flex-wrap text-[11px]"
                style={{ borderBottom: "0.5px solid var(--line)" }}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <Sparkles size={12} style={{ color: "var(--accent)" }} />
                  <span className="font-semibold">3D 机群同步预览</span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-[var(--fill)] text-[var(--muted)]">
                    {previewUnits.length} 台 · {previewActionLabel}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  {(
                    [
                      ["v-shape", "V阵"],
                      ["line", "横排"],
                      ["grid", "方阵"],
                    ] as const
                  ).map(([lid, lbl]) => (
                    <button
                      key={lid}
                      type="button"
                      onClick={() => setPreviewLayout(lid)}
                      className={`ios-btn ios-btn-pill !px-2 !py-0.5 !text-[10px] ${
                        previewLayout === lid ? "ios-btn-primary" : ""
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewScene((s) => (s === "concert" ? "lab" : "concert"))
                    }
                    className="ios-btn ios-btn-pill !px-2 !py-0.5 !text-[10px]"
                  >
                    {previewScene === "concert" ? "舞台" : "网格"}
                  </button>
                </div>
              </div>
              <div className="h-[210px] w-full">
                <FormationStage3D
                  units={previewUnits}
                  posesRef={previewPosesRef}
                  sceneTheme={previewScene}
                  cameraPreset="front"
                  appTheme={theme}
                  showSafetyRings={true}
                  showLabels={false}
                  compact={true}
                  isActive={show3dPreview}
                />
              </div>
            </div>
          )}
          {stageMode === "instant" ? (
            <>
              <div className="grid grid-cols-3 gap-2">
                {QUICK_TILES.map((tile) => (
                  <button
                    key={tile.num}
                    type="button"
                    className="ios-card ios-card-interactive flex flex-col items-center justify-center gap-1 py-3.5"
                    onClick={() => void runAction(tile.num, tile.actionType, `#${tile.num} ${tile.label}`)}
                  >
                    <span className="text-[11px] font-medium" style={{ color: "var(--accent)" }}>
                      #{tile.num}
                    </span>
                    <span className="text-sm font-semibold">{tile.label}</span>
                  </button>
                ))}
              </div>

              <div className="ios-card p-3 flex flex-wrap items-end gap-2">
                <label className="flex flex-col gap-1 text-[11px]" style={{ color: "var(--muted)" }}>
                  动作编号 #
                  <input
                    type="number"
                    min={0}
                    className="ios-input w-20"
                    value={customActionId}
                    onChange={(e) => setCustomActionId(Math.max(0, Number(e.target.value) || 0))}
                  />
                </label>
                {protocol === "tcp" ? (
                  <label className="flex flex-col gap-1 text-[11px]" style={{ color: "var(--muted)" }}>
                    次数 ×
                    <input
                      type="number"
                      min={1}
                      max={255}
                      className="ios-input w-20"
                      value={customRepeat}
                      onChange={(e) => setCustomRepeat(Math.max(1, Number(e.target.value) || 1))}
                    />
                  </label>
                ) : (
                  <label className="flex flex-col gap-1 text-[11px]" style={{ color: "var(--muted)" }}>
                    类型 actionType
                    <input
                      type="number"
                      min={0}
                      className="ios-input w-20"
                      value={customActionType}
                      onChange={(e) => setCustomActionType(Math.max(0, Number(e.target.value) || 0))}
                    />
                  </label>
                )}
                <button
                  type="button"
                  className="ios-btn ios-btn-primary"
                  onClick={() =>
                    void runAction(
                      customActionId,
                      customActionType,
                      `自定义动作 #${customActionId}`
                    )
                  }
                >
                  <Send size={13} />
                  立即执行
                </button>
                <button type="button" className="ios-btn ios-btn-warn" onClick={() => void stopAction()}>
                  <Square size={13} />
                  停止动作
                </button>
                <button type="button" className="ios-btn ios-btn-danger" onClick={() => void emergencyStop()}>
                  <OctagonAlert size={13} />
                  机群急停
                </button>
              </div>

              <div className="ios-card p-3 flex items-start gap-2">
                {feedbackSemantics.abnormal ? (
                  <AlertTriangle size={15} className="mt-0.5 shrink-0" style={{ color: feedbackSemantics.color }} />
                ) : (
                  <CheckCircle2 size={15} className="mt-0.5 shrink-0" style={{ color: "var(--accent-2)" }} />
                )}
                <div className="text-xs flex-1" style={{ color: feedbackSemantics.abnormal ? feedbackSemantics.color : undefined }}>
                  {busy ? (
                    <span style={{ color: "var(--warn)" }}>⏳ {busy}</span>
                  ) : (
                    <span>{feedback}</span>
                  )}
                </div>
                {lastCheck > 0 && protocol === "tcp" && (
                  <span className="text-[10px] shrink-0" style={{ color: "var(--tertiary)" }}>
                    {new Date(lastCheck).toLocaleTimeString()}
                  </span>
                )}
              </div>
            </>
          ) : (
            <>
              {/* 音乐同步与倒计时 */}
              <div className="ios-card p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold flex items-center gap-1.5">
                    <Timer size={14} style={{ color: "var(--warn)" }} />
                    音乐同步与倒计时
                  </span>
                  <span className="text-[10px]" style={{ color: "var(--tertiary)" }}>MP3 / WAV / OGG</span>
                </div>

                <div className="flex items-center gap-2">
                  <label className="ios-btn cursor-pointer shrink-0">
                    <Upload size={13} />
                    选择音乐
                    <input
                      type="file"
                      accept=".mp3,.wav,.ogg,audio/*"
                      className="hidden"
                      onChange={handleMusicFileChange}
                    />
                  </label>
                  <span className="text-[11px] truncate flex-1" style={{ color: "var(--muted)" }}>
                    {musicUrl ? "音乐已就绪，可用下方控制条试听" : "未选择音乐（时间到将无声音）"}
                  </span>
                </div>

                {musicUrl && <audio controls src={musicUrl} className="w-full" />}

                <div className="flex flex-wrap items-center gap-2">
                  <Segmented
                    value={String(countdownSecs)}
                    onChange={(v) => setCountdownSecs(Number(v))}
                    options={[0, 3, 5, 10].map((s) => ({ value: String(s), label: `${s}s` }))}
                  />
                  <label className="flex items-center gap-1.5 text-xs cursor-pointer" style={{ color: "var(--muted)" }}>
                    <input
                      type="checkbox"
                      checked={syncDispatch}
                      onChange={(e) => setSyncDispatch(e.target.checked)}
                    />
                    同步触发机群编排
                  </label>
                  {exactProgram && syncDispatch && isTauriRuntime() && (
                    <label className="flex items-center gap-2 text-xs">
                      <input type="checkbox" checked={formationConfirmed}
                        onChange={(e) => setFormationConfirmed(e.target.checked)} />
                      已核对现场站位、通信协议及各机板载动作编号
                    </label>
                  )}
                </div>

                {countdown !== null && (
                  <div
                    className="rounded-full text-center py-2 text-3xl font-bold tabular-nums"
                    style={{ background: "var(--warn-soft)", color: "var(--warn)" }}
                  >
                    {countdown}
                  </div>
                )}

                <button
                  type="button"
                  className={`w-full py-2.5 text-sm font-semibold ${rehearsing ? "ios-btn ios-btn-danger" : "ios-btn ios-btn-success"}`}
                  onClick={() => (rehearsing ? abortRehearsal() : startRehearsal())}
                >
                  {rehearsing ? (
                    <>⏹ 中止排练</>
                  ) : (
                    <>▶ 开始排练 · {countdownSecs}s 后开演</>
                  )}
                </button>
                <div
                  className="text-[11px] text-center flex items-center justify-center gap-1"
                  style={{ color: feedbackSemantics.abnormal ? feedbackSemantics.color : "var(--tertiary)" }}
                >
                  {feedbackSemantics.abnormal ? (
                    <AlertTriangle size={12} className="shrink-0" style={{ color: feedbackSemantics.color }} />
                  ) : (
                    <CheckCircle2 size={12} className="shrink-0" style={{ color: "var(--accent-2)" }} />
                  )}
                  <span>{feedback}</span>
                </div>
              </div>

              {/* 节目方案条 */}
              <div className="ios-card p-2.5 flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold shrink-0">节目方案</span>
                {protocol === "udp" ? (
                  <>
                    {cuePrograms.length > 0 && (
                      <>
                        <select
                          className="ios-select"
                          value={selectedProgramIdx}
                          onChange={(e) => setSelectedProgramIdx(Number(e.target.value))}
                        >
                          {cuePrograms.map((p, i) => (
                            <option key={p.id} value={i}>{p.name}</option>
                          ))}
                        </select>
                        <input
                          className="ios-input flex-1 min-w-[100px]"
                          value={activeProgram?.name ?? ""}
                          placeholder="方案名称"
                          onChange={(e) =>
                            updateCuePrograms(
                              cuePrograms.map((p, i) =>
                                i === selectedProgramIdx ? { ...p, name: e.target.value } : p
                              )
                            )
                          }
                        />
                      </>
                    )}
                    <button
                      type="button"
                      className={`ios-btn ${cuePrograms.length === 0 ? "ios-btn-primary" : ""}`}
                      onClick={createProgram}
                      title="新建方案"
                    >
                      <Plus size={13} />
                      {cuePrograms.length === 0 && "新建方案"}
                    </button>
                    {cuePrograms.length > 0 && (
                      <button
                        type="button"
                        className="ios-btn"
                        onClick={() => void commitCuePrograms(cuePrograms)}
                        title="保存方案"
                      >
                        <Save size={13} />
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <input
                      className="ios-input flex-1 min-w-[100px]"
                      value={tcpCue.name}
                      onChange={(e) => saveTcpCue({ ...tcpCue, name: e.target.value })}
                      placeholder="方案名称"
                    />
                    <button type="button" className="ios-btn" onClick={exportTcpCue} title="导出 JSON">
                      <Download size={13} />
                    </button>
                    <button type="button" className="ios-btn" onClick={importTcpCue} title="导入 JSON">
                      <Upload size={13} />
                    </button>
                    {hasFormationTcp && (
                      <button type="button" className="ios-btn text-xs"
                        onClick={() => loadSavedTcpCue(!exactProgram)}>
                        {exactProgram ? "打开普通节目" : "打开阵列节目"}
                      </button>
                    )}
                  </>
                )}
              </div>

              {/* 编号节目单 */}
              <div className="space-y-2">
                {protocol === "udp" ? (
                  activeProgram ? (
                    activeProgram.steps.map((step, idx) => (
                      <div key={step.id} className="ios-card p-2.5 space-y-2">
                        <div className="flex items-center gap-2">
                          <span
                            className="ios-btn ios-btn-pill text-[11px] px-2 py-0.5 shrink-0"
                            style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                          >
                            {idx + 1}
                          </span>
                          <input
                            className="ios-input flex-1 min-w-0 text-xs"
                            value={step.label}
                            onChange={(e) => updateStep(idx, { label: e.target.value })}
                          />
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button type="button" className="ios-btn px-1.5 py-1" title="上移" onClick={() => moveStep(idx, -1)}>
                              <ArrowUp size={12} />
                            </button>
                            <button type="button" className="ios-btn px-1.5 py-1" title="下移" onClick={() => moveStep(idx, 1)}>
                              <ArrowDown size={12} />
                            </button>
                            <button type="button" className="ios-btn ios-btn-danger-soft px-1.5 py-1" title="删除" onClick={() => removeStep(idx)}>
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[11px]" style={{ color: "var(--muted)" }}>
                          <span>开始</span>
                          <input
                            type="number"
                            min={0}
                            step={100}
                            className="ios-input w-20"
                            value={step.offsetMs}
                            onChange={(e) => updateStep(idx, { offsetMs: Math.max(0, Number(e.target.value) || 0) })}
                          />
                          <span className="tabular-nums" style={{ color: "var(--accent)" }}>
                            {formatOffset(step.offsetMs)}
                          </span>
                          {step.targetUids ? (
                            <span title="仅向这些绑定机位发送">
                              {step.targetUids.map((uid) => previewRosterByUid.get(uid)?.alias ?? uid).join("、")}
                            </span>
                          ) : <select
                            className="ios-select ios-btn-pill text-[11px] py-0.5"
                            value={step.targetGroup}
                            onChange={(e) => updateStep(idx, { targetGroup: e.target.value })}
                          >
                            {Array.from(new Set([...allGroupOptions, step.targetGroup])).map((g) => (
                              <option key={g} value={g}>{g}</option>
                            ))}
                          </select>}
                          <span>动作 #{step.action}</span>
                          <span>停留</span>
                          <input
                            type="number"
                            min={0}
                            className="ios-input w-16"
                            value={step.holdMs}
                            onChange={(e) => updateStep(idx, { holdMs: Math.max(0, Number(e.target.value) || 0) })}
                          />
                          <span>ms</span>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="ios-card p-4 text-center text-xs" style={{ color: "var(--tertiary)" }}>
                      点上方「新建方案」创建节目单，再从右侧「动作挑选」加入动作
                    </div>
                  )
                ) : (
                  tcpCue.steps.map((step, idx) => (
                    <div key={step.id} className="ios-card p-2.5 space-y-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="ios-btn ios-btn-pill text-[11px] px-2 py-0.5 shrink-0"
                          style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                        >
                          {idx + 1}
                        </span>
                        <input
                          className="ios-input flex-1 min-w-0 text-xs"
                          value={step.label}
                          onChange={(e) => updateTcpStep(idx, { label: e.target.value })}
                        />
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button type="button" className="ios-btn px-1.5 py-1" title="上移" onClick={() => moveTcpStep(idx, -1)}>
                            <ArrowUp size={12} />
                          </button>
                          <button type="button" className="ios-btn px-1.5 py-1" title="下移" onClick={() => moveTcpStep(idx, 1)}>
                            <ArrowDown size={12} />
                          </button>
                          <button type="button" className="ios-btn ios-btn-danger-soft px-1.5 py-1" title="删除" onClick={() => removeTcpStep(idx)}>
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px]" style={{ color: "var(--muted)" }}>
                        <span>开始</span>
                        <input
                          type="number"
                          min={0}
                          step={100}
                          className="ios-input w-20"
                          value={step.offsetMs}
                          onChange={(e) => updateTcpStep(idx, { offsetMs: Math.max(0, Number(e.target.value) || 0) })}
                        />
                        <span className="tabular-nums" style={{ color: "var(--accent)" }}>
                          {formatOffset(step.offsetMs)}
                        </span>
                        {step.targetUids ? (
                          <span title="仅向这些绑定机位发送">
                            {step.targetUids.map((uid) => previewRosterByUid.get(uid)?.alias ?? uid).join("、")}
                          </span>
                        ) : <select
                          className="ios-select ios-btn-pill text-[11px] py-0.5"
                          value={step.targetGroup}
                          onChange={(e) => updateTcpStep(idx, { targetGroup: e.target.value })}
                        >
                          {Array.from(new Set([...allGroupOptions, step.targetGroup])).map((g) => (
                            <option key={g} value={g}>{g}</option>
                          ))}
                        </select>}
                        {step.targetUids ? (
                          <span>动作 #{step.actionGroup} · {step.holdMs} ms</span>
                        ) : step.actionGroup != null ? (
                          <>
                            <span>动作 #</span>
                            <input
                              type="number"
                              min={0}
                              max={255}
                              className="ios-input w-14 text-center"
                              value={step.actionGroup}
                              onChange={(e) =>
                                updateTcpStep(idx, { actionGroup: Math.max(0, Math.min(255, Number(e.target.value) || 0)) })
                              }
                            />
                            <span>×</span>
                            <input
                              type="number"
                              min={1}
                              max={99}
                              className="ios-input w-12 text-center"
                              value={step.repeat ?? 1}
                              onChange={(e) =>
                                updateTcpStep(idx, { repeat: Math.max(1, Math.min(99, Number(e.target.value) || 1)) })
                              }
                            />
                          </>
                        ) : (
                          <span>姿态帧</span>
                        )}
                        {!step.targetUids && <>
                        <span>时长</span>
                        <input
                          type="number"
                          min={0}
                          className="ios-input w-16"
                          value={step.durationMs}
                          onChange={(e) => updateTcpStep(idx, { durationMs: Math.max(0, Number(e.target.value) || 0) })}
                        />
                        <span>ms</span>
                        </>}
                      </div>
                    </div>
                  ))
                )}

                {protocol === "udp" && activeProgram && (
                  <button
                    type="button"
                    className="ios-btn w-full"
                    onClick={() => addCueStep("新动作节点", 0, 1)}
                  >
                    <Plus size={13} />
                    追加节点
                  </button>
                )}
                {protocol === "tcp" && (
                  <button
                    type="button"
                    className="ios-btn w-full"
                    onClick={() => addTcpStep("新动作节点", 0)}
                  >
                    <Plus size={13} />
                    追加节点
                  </button>
                )}
              </div>
            </>
          )}

          {/* 高级调试抽屉 */}
          <div className="ios-card overflow-hidden">
            <button
              type="button"
              className="ios-btn w-full justify-between"
              onClick={() => setShowDebug((v) => !v)}
            >
              <span className="flex items-center gap-1.5">
                {showDebug ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                高级调试（开发者）
              </span>
              <span className="text-[10px]" style={{ color: "var(--tertiary)" }}>
                {protocol === "tcp" ? "PORT 9028" : "PORT 9027/9025"}
              </span>
            </button>

            {showDebug && (
              <div className="p-3 space-y-3" style={{ borderTop: "0.5px solid var(--line)" }}>
                {protocol === "tcp" ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="button" className="ios-btn" onClick={() => void handlePing()}>
                        <Activity size={13} />
                        TCP 握手探测
                      </button>
                      <span className="text-[11px]" style={{ color: "var(--muted)" }}>
                        MAC / 姿态 ACK / IMU pitch-roll
                      </span>
                    </div>
                    {Object.keys(macs).length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {Object.entries(macs).map(([alias, mac]) => (
                          <span
                            key={alias}
                            className="ios-btn ios-btn-pill text-[10px] px-2 py-0.5"
                            style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                          >
                            {alias}: {mac}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="space-y-2">
                      <div className="text-[11px] font-semibold" style={{ color: "var(--muted)" }}>
                        单帧 16 舵机姿态 JSON
                      </div>
                      <textarea
                        className="ios-textarea w-full h-20 font-mono text-[11px]"
                        value={poseText}
                        onChange={(e) => setPoseText(e.target.value)}
                        spellCheck={false}
                      />
                      <div className="flex items-center gap-2">
                        <span className="text-[11px]" style={{ color: "var(--muted)" }}>时长 ms</span>
                        <input
                          type="number"
                          min={20}
                          className="ios-input w-20"
                          value={poseDuration}
                          onChange={(e) => setPoseDuration(Number(e.target.value) || 500)}
                        />
                        <button type="button" className="ios-btn ios-btn-primary" onClick={() => void handleSendPose()}>
                          <Send size={13} />
                          下发姿态
                        </button>
                      </div>
                    </div>
                    {tcpDispatchResults.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[11px] font-semibold" style={{ color: "var(--muted)" }}>逐机 ACK / IMU</div>
                        {tcpDispatchResults.map((r, i) => (
                          <div
                            key={i}
                            className="flex items-center justify-between gap-2 text-[11px] px-2 py-1 rounded-lg"
                            style={{ background: "var(--fill)" }}
                          >
                            <span className="truncate">{r.alias} · {r.ip}</span>
                            <span style={{ color: r.ok ? "var(--accent-2)" : "var(--danger)" }}>
                              {r.ok ? "ACK" : "FAIL"} · status {r.status} · P {r.pitch.toFixed(1)} / R {r.roll.toFixed(1)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    {tcpActionReports.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[11px] font-semibold" style={{ color: "var(--muted)" }}>动作执行确认</div>
                        {tcpActionReports.map((r, i) => (
                          <div
                            key={i}
                            className="flex items-center justify-between gap-2 text-[11px] px-2 py-1 rounded-lg"
                            style={{ background: "var(--fill)" }}
                          >
                            <span className="truncate">{r.alias}</span>
                            <span style={{ color: r.ackOk && r.motionDetected ? "var(--accent-2)" : "var(--warn)" }}>
                              ACK {r.ackOk ? "✓" : "✗"} · 运动 {r.motionDetected ? "✓" : "✗"} · Δ {r.maxDelta.toFixed(1)}° · {r.samples} 采样
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    {tcpRunReport && (
                      <div className="text-[11px]" style={{ color: "var(--muted)" }}>
                        TCP 编排：{tcpRunReport.programName} · {tcpRunReport.steps.length} 步 · {tcpRunReport.totalElapsedMs}ms · {tcpRunReport.aborted ? "已中止" : "完成"}
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px]" style={{ color: "var(--muted)" }}>UDP 广播地址</span>
                      <input
                        className="ios-input flex-1"
                        value={broadcastIp}
                        onChange={(e) => setBroadcastIp(e.target.value)}
                        placeholder="255.255.255.255"
                      />
                    </div>
                    {dispatchResults.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[11px] font-semibold" style={{ color: "var(--muted)" }}>逐机下发明细</div>
                        {dispatchResults.map((r, i) => (
                          <div
                            key={i}
                            className="flex items-center justify-between gap-2 text-[11px] px-2 py-1 rounded-lg font-mono"
                            style={{ background: "var(--fill)" }}
                          >
                            <span className="truncate">{r.alias} · {r.ip} · {r.payload} ×{r.copiesSent}</span>
                            <span style={{ color: r.ok ? "var(--accent-2)" : "var(--danger)" }}>
                              {r.ok ? "OK" : (r.error ?? "FAIL")}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    {cueReport && (
                      <div className="text-[11px] space-y-0.5" style={{ color: "var(--muted)" }}>
                        <div>
                          UDP 编排：{cueReport.programName} · {cueReport.executedSteps.length} 步 · {cueReport.totalElapsedMs}ms · {cueReport.aborted ? "已中止" : "完成"}
                        </div>
                        {cueReport.executedSteps.map((s) => (
                          <div key={s.stepId}>
                            {formatOffset(s.offsetMs)} · {s.label} · {s.dispatches.filter((d) => d.ok).length}/{s.dispatches.length} ACK
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 右栏：动作挑选 */}
      <div className="ios-glass rounded-[20px] flex flex-col overflow-hidden min-h-0">
        <div className="p-3 pb-2 shrink-0 space-y-2" style={{ borderBottom: "0.5px solid var(--line)" }}>
          <div className="flex items-center gap-2">
            <Zap size={16} style={{ color: "var(--accent)" }} />
            <span className="text-sm font-semibold">动作挑选</span>
          </div>
          {protocol === "tcp" ? (
            <>
              <div className="flex items-center gap-1.5">
                <Search size={13} style={{ color: "var(--tertiary)" }} />
                <input
                  className="ios-input flex-1"
                  placeholder="搜索官方动作 / 编号"
                  value={actionSearch}
                  onChange={(e) => setActionSearch(e.target.value)}
                />
              </div>
              <select
                className="ios-select w-full"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
              >
                <option value="">全部分类</option>
                {officialIndex.categories.map((c) => (
                  <option key={c.key} value={c.key}>{c.name}</option>
                ))}
              </select>
            </>
          ) : (
            <>
              <Segmented
                value={rightModel}
                onChange={(v) => setRightModel(v as RobotModel)}
                options={MODELS.map((m) => ({ value: m, label: m }))}
              />
              <div className="flex items-center gap-1.5">
                <Search size={13} style={{ color: "var(--tertiary)" }} />
                <input
                  className="ios-input flex-1"
                  placeholder="搜索动作 / 编号"
                  value={cmdSearch}
                  onChange={(e) => setCmdSearch(e.target.value)}
                />
              </div>
            </>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5 min-h-0">
          {protocol === "tcp" ? (
            filteredOfficial.length === 0 ? (
              <div className="text-center text-xs py-8" style={{ color: "var(--tertiary)" }}>
                未找到匹配的官方动作
              </div>
            ) : (
            filteredOfficial.map((a) => (
              <div key={a.id} className="ios-card p-2.5 flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-medium truncate">{a.name}</div>
                  <div className="text-[10px]" style={{ color: "var(--tertiary)" }}>
                    #{a.id} · {a.frame_count} 帧 · {a.total_duration}ms
                  </div>
                </div>
                <button
                  type="button"
                  className={`ios-btn text-[11px] px-2 py-1 ${stageMode === "instant" ? "ios-btn-primary" : ""}`}
                  onClick={() =>
                    stageMode === "instant"
                      ? void runAction(a.id, 1, `#${a.id} ${a.name}`)
                      : addTcpStep(a.name, a.id)
                  }
                >
                  {stageMode === "instant" ? <><Play size={12} />执行</> : <><Plus size={12} />加入</>}
                </button>
              </div>
            ))
            )
          ) : (
            filteredCommands.length === 0 ? (
              <div className="text-center text-xs py-8" style={{ color: "var(--tertiary)" }}>
                未找到匹配的 {rightModel} 动作命令
              </div>
            ) : (
            filteredCommands.map((cmd) => (
              <div key={cmd.id} className="ios-card p-2.5 flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-medium truncate">{cmd.title}</div>
                  <div className="text-[10px]" style={{ color: "var(--tertiary)" }}>
                    #{cmd.action} · 动作组{cmd.actionType !== 1 ? ` · T${cmd.actionType}` : ""}
                  </div>
                </div>
                <button
                  type="button"
                  className={`ios-btn text-[11px] px-2 py-1 ${stageMode === "instant" ? "ios-btn-primary" : ""}`}
                  onClick={() =>
                    stageMode === "instant"
                      ? void runAction(cmd.action, cmd.actionType, cmd.title)
                      : addCueStep(cmd.title, cmd.action, cmd.actionType)
                  }
                >
                  {stageMode === "instant" ? <><Play size={12} />执行</> : <><Plus size={12} />加入</>}
                </button>
              </div>
            ))
            )
          )}
        </div>
      </div>
    </div>
  );
};

export default UnifiedFleetView;
