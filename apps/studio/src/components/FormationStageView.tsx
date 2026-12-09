import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  ChevronLeft,
  ChevronRight,
  Eye,
  FlipHorizontal2,
  FolderOpen,
  Layers,
  Link2,
  Music,
  Pause,
  Play,
  Plus,
  Radio,
  Repeat,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Tag,
  Trash2,
  Users,
  Waves,
} from "lucide-react";
import { parseRobBuffer } from "@avorenq/tonybot-sim";
import { api, isTauriRuntime } from "../lib/tauri";
import { sound } from "../lib/sound";
import type {
  DeviceRosterItem,
  OfficialActionIndex,
} from "../types/studio";
import {
  BUILTIN_CUSTOM_CLIPS,
  buildFormationLayout,
  classifyActionQueueSafety,
  compileFormationFleetSteps,
  detectFormationCollisions,
  FORMATION_SHOW_PRESETS,
  FORMATION_STAND_POSE,
  formationCueTargets,
  makeFormationFleetProgram,
  mirrorFormationPose,
  SAFE_ROBOT_SPACING_M,
  sampleClipPose,
  type CameraPresetId,
  type FormationClip,
  type FormationCueItem,
  type FormationFleetProgram,
  type FormationLayoutId,
  type FormationRobotUnit,
  type FormationRoleGroup,
  type FormationShowPreset,
  type FormationTargetGroup,
  type StageSceneTheme,
  type WavePatternId,
} from "../types/formation";
import { FormationStage3D } from "./FormationStage3D";

export interface FormationStageViewProps {
  roster: DeviceRosterItem[];
  officialIndex: OfficialActionIndex;
  theme: "dark" | "light";
  isActive?: boolean;
  onSyncToCuePrograms: (program: FormationFleetProgram) => Promise<void>;
  onNavigateFleet: () => void;
}

const COUNT_CHOICES = [4, 5, 6, 7, 8, 9, 10] as const;

const SCENE_OPTIONS: Array<{ id: StageSceneTheme; label: string }> = [
  { id: "concert", label: "霓虹舞台" },
  { id: "lab", label: "实验室" },
  { id: "redcarpet", label: "红毯礼仪" },
  { id: "campus", label: "操场方阵" },
];

const LAYOUT_OPTIONS: Array<{ id: FormationLayoutId; label: string }> = [
  { id: "v-shape", label: "V 字雁阵" },
  { id: "line", label: "一字横排" },
  { id: "grid", label: "矩阵方阵" },
  { id: "arc", label: "半圆环抱" },
  { id: "aisle", label: "双列迎宾" },
];

const CAMERA_OPTIONS: Array<{ id: CameraPresetId; label: string }> = [
  { id: "hero45", label: "45°主镜" },
  { id: "front", label: "正面" },
  { id: "overhead", label: "俯视" },
  { id: "low", label: "低仰拍" },
  { id: "orbit", label: "环绕" },
];

const WAVE_OPTIONS: Array<{ id: WavePatternId; label: string }> = [
  { id: "sync", label: "全员齐舞" },
  { id: "center-out", label: "C位扩散" },
  { id: "left-to-right", label: "左→右人浪" },
  { id: "right-to-left", label: "右→左人浪" },
  { id: "alt-groups", label: "分组轮舞" },
];

const ROLE_GROUPS: FormationRoleGroup[] = ["C位", "左翼", "右翼", "后排"];
const TARGET_GROUPS: FormationTargetGroup[] = ["ALL", "C位", "左翼", "右翼", "后排"];

const ROLE_BADGE_COLORS: Record<FormationRoleGroup, string> = {
  "C位": "var(--accent)",
  "左翼": "var(--accent-2)",
  "右翼": "var(--warn)",
  "后排": "var(--purple)",
};

function fmtTime(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  const mm = Math.floor(s / 60);
  const ss = (s % 60).toFixed(1).padStart(4, "0");
  return `${String(mm).padStart(2, "0")}:${ss}`;
}

export const FormationStageView: React.FC<FormationStageViewProps> = ({
  roster,
  officialIndex,
  theme,
  isActive = true,
  onSyncToCuePrograms,
  onNavigateFleet,
}) => {
  // ---- Stage & Formation state -------------------------------------------
  const [robotCount, setRobotCount] = useState<number>(5);
  const [layout, setLayout] = useState<FormationLayoutId>("v-shape");
  const [spacing, setSpacing] = useState<number>(0.62);
  const [sceneTheme, setSceneTheme] = useState<StageSceneTheme>("concert");
  const [cameraPreset, setCameraPreset] = useState<CameraPresetId>("hero45");
  const [frameRevision, setFrameRevision] = useState(0);
  const [showSafetyRings, setShowSafetyRings] = useState<boolean>(true);
  const [showLabels, setShowLabels] = useState<boolean>(true);

  const [units, setUnits] = useState<FormationRobotUnit[]>(() =>
    buildFormationLayout(5, "v-shape", 0.62)
  );
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);

  // ---- Clips & Timeline Cue state ----------------------------------------
  const [clips, setClips] = useState<Record<string, FormationClip>>({});
  const [cues, setCues] = useState<FormationCueItem[]>([
    {
      id: "cue-init-1",
      startMs: 0,
      targetGroup: "ALL",
      clipId: "custom-kemusan",
      wavePattern: "center-out",
      waveStepMs: 180,
      mirrorRightWing: true,
      repeat: 1,
    },
  ]);
  const [selectedCueId, setSelectedCueId] = useState<string | null>("cue-init-1");
  const [activePresetId, setActivePresetId] = useState<string>("preset-kemusan-v5");

  // ---- Playback & Audio state --------------------------------------------
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [isLooping, setIsLooping] = useState<boolean>(true);
  const [playSpeed, setPlaySpeed] = useState<number>(1.0);
  const [playheadMs, setPlayheadMs] = useState<number>(0);
  const playheadRef = useRef<number>(0);
  const presetRequestRef = useRef(0);
  const posesRef = useRef<Record<string, number[]>>({});

  const [musicName, setMusicName] = useState<string>("");
  const [musicUrl, setMusicUrl] = useState<string>("");
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const musicInputRef = useRef<HTMLInputElement | null>(null);
  const robInputRef = useRef<HTMLInputElement | null>(null);

  // ---- UI Panel state ----------------------------------------------------
  const [leftOpen, setLeftOpen] = useState<boolean>(true);
  const [rightOpen, setRightOpen] = useState<boolean>(true);
  const [leftTab, setLeftTab] = useState<"scene" | "units">("scene");
  const [rightTab, setRightTab] = useState<"clips" | "wave">("clips");
  const [officialQuery, setOfficialQuery] = useState<string>("");
  const [statusMsg, setStatusMsg] = useState<string>(
    "已载入「5 机 V 阵 · 《科目三》人浪秀」，拖拽机器人可自由调整站位"
  );
  const [dispatching, setDispatching] = useState<boolean>(false);
  const [fleetProtocol, setFleetProtocol] = useState<FormationFleetProgram["protocol"]>("udp");
  const [fleetConfirmed, setFleetConfirmed] = useState(false);
  const [savingProgram, setSavingProgram] = useState(false);
  const isDesktop = isTauriRuntime();

  // ---- Loaders for built-in custom .rob and official JSON actions --------
  const loadCustomClip = useCallback(
    async (spec: (typeof BUILTIN_CUSTOM_CLIPS)[number]): Promise<FormationClip | null> => {
      try {
        const res = await fetch(`/tonybot-custom/${encodeURIComponent(spec.robFile)}`);
        if (!res.ok) return null;
        const buf = new Uint8Array(await res.arrayBuffer());
        const parsed = parseRobBuffer(buf);
        const frames = parsed.frames.map((f) => ({
          durationMs: Math.max(40, Math.round(f.durationMs ?? f.duration)),
          pose: Array.from(f.pose),
        }));
        const totalDurationMs = frames.reduce((s, f) => s + f.durationMs, 0);
        const clip: FormationClip = {
          id: spec.id,
          name: spec.name,
          source: "custom",
          robFile: spec.robFile,
          frames,
          totalDurationMs,
          safetyTag: spec.safetyTag,
          safetyNote: spec.safetyNote,
        };
        setClips((prev) => ({ ...prev, [clip.id]: clip }));
        return clip;
      } catch {
        return null;
      }
    },
    []
  );

  const loadOfficialClip = useCallback(
    async (slug: string, name: string, actionId: number): Promise<FormationClip | null> => {
      const clipId = `official-${actionId}`;
      try {
        let frames: Array<{ durationMs: number; pose: number[] }> = [];
        if (isTauriRuntime()) {
          const act = await api.robLoadOfficialAction(slug);
          frames = act.frames.map((f) => ({
            durationMs: Math.max(40, f.duration),
            pose: f.pose,
          }));
        } else {
          const res = await fetch(
            `/tonybot-data/official-actions/actions/${encodeURIComponent(slug)}.json`
          );
          if (!res.ok) return null;
          const doc = (await res.json()) as {
            frames: Array<{ duration?: number; durationMs?: number; pose: number[] }>;
          };
          frames = (doc.frames ?? []).map((f) => ({
            durationMs: Math.max(40, Math.round(f.durationMs ?? f.duration ?? 200)),
            pose: f.pose,
          }));
        }
        const totalDurationMs = frames.reduce((s, f) => s + f.durationMs, 0);
        const safety = classifyActionQueueSafety(name, actionId);
        const clip: FormationClip = {
          id: clipId,
          name,
          source: "official",
          actionId,
          slug,
          frames,
          totalDurationMs,
          ...safety,
        };
        setClips((prev) => ({ ...prev, [clip.id]: clip }));
        return clip;
      } catch {
        return null;
      }
    },
    []
  );

  // Preload the 4 featured custom actions + #9 Wave on mount
  useEffect(() => {
    void Promise.all(BUILTIN_CUSTOM_CLIPS.map((spec) => loadCustomClip(spec)));
    const waveMeta = officialIndex.actions.find((a) => a.id === 9);
    if (waveMeta) {
      void loadOfficialClip(waveMeta.slug, waveMeta.name, waveMeta.id);
    }
  }, [loadCustomClip, loadOfficialClip, officialIndex.actions]);

  // Cleanup audio ObjectURL on unmount
  useEffect(() => {
    return () => {
      if (musicUrl) URL.revokeObjectURL(musicUrl);
    };
  }, [musicUrl]);

  // ---- Derived Safety & Timeline Metrics ---------------------------------
  const collisions = useMemo(() => detectFormationCollisions(units), [units]);
  const fleetSteps = useMemo(
    () => compileFormationFleetSteps(units, cues, clips, roster),
    [units, cues, clips, roster]
  );
  useEffect(() => setFleetConfirmed(false), [fleetSteps, fleetProtocol]);

  const queueWarnings = useMemo(() => {
    const list: string[] = [];
    if (collisions.length > 0) {
      list.push(
        `${collisions.length} 组机位间距过近（< ${Math.round(SAFE_ROBOT_SPACING_M * 100)} cm），展开手臂可能互碰`
      );
    }
    for (const cue of cues) {
      const clip = clips[cue.clipId];
      if (!clip) continue;
      if (clip.safetyTag === "head-hazard") {
        list.push(`《${clip.name}》含高危倒立头颈冲击，严禁带头直上真机！`);
      } else if (clip.safetyTag === "displacement-risk") {
        list.push(`《${clip.name}》含明显位移/大摆幅，紧密队列需扩大间距 ≥ 0.65m`);
      }
    }
    return list;
  }, [collisions, cues, clips]);

  const plannedCues = useMemo(
    () => cues.map((cue) => ({ cue, targets: formationCueTargets(cue, units) })),
    [cues, units]
  );
  const timelineEndMs = useMemo(() => {
    let maxEnd = 0;
    for (const { cue, targets } of plannedCues) {
      const clip = clips[cue.clipId];
      const clipDur = (clip?.totalDurationMs ?? 4000) * Math.max(1, cue.repeat);
      for (const { startMs } of targets) maxEnd = Math.max(maxEnd, startMs + clipDur);
    }
    return maxEnd;
  }, [plannedCues, clips]);
  const totalTimelineMs = Math.max(6000, timelineEndMs + 500);

  // ---- Compute 60fps poses for every robot on stage ----------------------
  const evaluatePosesAt = useCallback(
    (timeMs: number) => {
      const next: Record<string, number[]> = {};
      for (const unit of units) {
        let activePose: number[] = [...FORMATION_STAND_POSE];
        let activeStart = -1;
        for (const { cue, targets } of plannedCues) {
          const clip = clips[cue.clipId];
          if (!clip || clip.frames.length === 0) continue;
          const target = targets.find((entry) => entry.unit.id === unit.id);
          if (!target || target.startMs < activeStart) continue;
          const localMs = timeMs - target.startMs;
          const cueDur = clip.totalDurationMs * Math.max(1, cue.repeat);
          if (localMs >= 0 && localMs <= cueDur + 200) {
            const pose = sampleClipPose(clip.frames, localMs, cue.repeat);
            activePose = target.mirror ? mirrorFormationPose(pose) : pose;
            activeStart = target.startMs;
          }
        }
        next[unit.id] = activePose;
      }
      posesRef.current = next;
    },
    [units, plannedCues, clips]
  );

  // Keep poses updated whenever paused / scrubbing / editing
  useEffect(() => {
    evaluatePosesAt(playheadRef.current);
  }, [evaluatePosesAt, playheadMs]);

  // 60fps Master Timeline Playback Loop (synchronized with optional MP3 audio)
  useEffect(() => {
    if (!isPlaying || !isActive) return;
    let rafId = 0;
    let lastTs = performance.now();
    let lastUiSync = lastTs;

    if (audioRef.current && musicUrl) {
      audioRef.current.playbackRate = playSpeed;
      audioRef.current.currentTime = playheadRef.current / 1000;
      void audioRef.current.play().catch(() => {});
    }

    const tick = (now: number) => {
      rafId = window.requestAnimationFrame(tick);
      const dt = (now - lastTs) * playSpeed;
      lastTs = now;
      let nextMs = playheadRef.current + dt;
      if (nextMs >= totalTimelineMs) {
        if (isLooping) {
          nextMs = 0;
          if (audioRef.current && musicUrl) {
            audioRef.current.currentTime = 0;
            void audioRef.current.play().catch(() => {});
          }
        } else {
          nextMs = totalTimelineMs;
          setPlayheadMs(nextMs);
          setIsPlaying(false);
          audioRef.current?.pause();
        }
      }
      playheadRef.current = nextMs;
      evaluatePosesAt(nextMs);
      if (now - lastUiSync >= 50) {
        lastUiSync = now;
        setPlayheadMs(nextMs);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      audioRef.current?.pause();
    };
  }, [isPlaying, isActive, isLooping, playSpeed, totalTimelineMs, evaluatePosesAt, musicUrl]);

  // ---- Formation & Preset Actions ----------------------------------------
  const applyLayoutChange = (
    nextCount: number,
    nextLayout: FormationLayoutId,
    nextSpacing: number
  ) => {
    setRobotCount(nextCount);
    setLayout(nextLayout);
    setSpacing(nextSpacing);
    setUnits((prev) => buildFormationLayout(nextCount, nextLayout, nextSpacing, prev));
  };

  const applyPreset = async (preset: FormationShowPreset) => {
    const request = ++presetRequestRef.current;
    sound.ping();
    setActivePresetId(preset.id);
    setSceneTheme(preset.scene);
    setCameraPreset(preset.camera);
    setFrameRevision((revision) => revision + 1);
    applyLayoutChange(preset.robotCount, preset.layout, preset.spacingMeters);

    // Ensure preset clip is loaded
    let ready = clips[preset.primaryClipId];
    if (!ready) {
      const custom = BUILTIN_CUSTOM_CLIPS.find((c) => c.id === preset.primaryClipId);
      if (custom) {
        ready = (await loadCustomClip(custom)) ?? ready;
      } else if (preset.primaryClipId.startsWith("official-")) {
        const aid = Number(preset.primaryClipId.replace("official-", ""));
        let meta = officialIndex.actions.find((a) => a.id === aid);
        if (!meta && !officialIndex.actions.length) {
          try {
            const response = await fetch("/tonybot-data/official-actions/index.json");
            if (response.ok) {
              const index = (await response.json()) as OfficialActionIndex;
              meta = index.actions.find((action) => action.id === aid);
            }
          } catch {
            // The preset keeps its load failure message if the catalogue is unavailable.
          }
        }
        if (meta) ready = (await loadOfficialClip(meta.slug, meta.name, meta.id)) ?? ready;
      }
    }
    if (request !== presetRequestRef.current) return;
    if (!ready?.frames.length) {
      setStatusMsg(`《${preset.title}》的动作加载失败，请稍后重试。`);
      return;
    }

    const cueId = `cue-${Date.now()}`;
    setCues([
      {
        id: cueId,
        startMs: 0,
        targetGroup: "ALL",
        clipId: preset.primaryClipId,
        wavePattern: preset.wavePattern,
        waveStepMs: preset.waveStepMs,
        mirrorRightWing: preset.mirrorRightWing,
        repeat: 1,
      },
    ]);
    setSelectedCueId(cueId);
    playheadRef.current = 0;
    setPlayheadMs(0);
    setIsPlaying(true);
    setStatusMsg(`已切换剧本「${preset.title}」`);
  };

  const handleMoveUnit = useCallback((unitId: string, x: number, z: number) => {
    setUnits((prev) =>
      prev.map((u) => (u.id === unitId ? { ...u, x, z } : u))
    );
  }, []);

  const updateUnit = (unitId: string, patch: Partial<FormationRobotUnit>) => {
    setUnits((prev) =>
      prev.map((u) => (u.id === unitId ? { ...u, ...patch } : u))
    );
  };

  const autoBindFromRoster = () => {
    const enabled = roster.filter((r) => r.enabled && r.model === "Tonybot");
    if (enabled.length === 0) {
      setStatusMsg("多机群控台账为空：请先在「多机群控」扫描或添加机器人");
      return;
    }
    setUnits((prev) => prev.map((u, idx) => {
      const real = enabled[idx];
      return real
        ? {
            ...u,
            name: real.alias,
            linkedRobotId: real.uid,
            linkedIp: real.ip,
          }
        : { ...u, linkedRobotId: undefined, linkedIp: undefined };
    }));
    sound.success();
    setStatusMsg(`已自动绑定 ${Math.min(enabled.length, units.length)} 台 Tonybot`);
  };

  const appendCueToTimeline = (clip: FormationClip) => {
    sound.click(1200);
    const refCue = cues.find((c) => c.id === selectedCueId) ?? cues[cues.length - 1];
    const nextCue: FormationCueItem = {
      id: `cue-${Date.now()}`,
      startMs: cues.length === 0 ? 0 : timelineEndMs + 300,
      targetGroup: "ALL",
      clipId: clip.id,
      wavePattern: refCue?.wavePattern ?? "center-out",
      waveStepMs: refCue?.waveStepMs ?? 160,
      mirrorRightWing: refCue?.mirrorRightWing ?? true,
      repeat: 1,
    };
    setCues((prev) => [...prev, nextCue]);
    setSelectedCueId(nextCue.id);
    setStatusMsg(`已将《${clip.name}》排入时间轴 @ ${fmtTime(nextCue.startMs)}`);
  };

  const handleUploadRob = async (file: File) => {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const parsed = parseRobBuffer(bytes);
      const name = file.name.replace(/\.rob$/i, "");
      const frames = parsed.frames.map((f) => ({
        durationMs: Math.max(40, Math.round(f.durationMs ?? f.duration)),
        pose: Array.from(f.pose),
      }));
      const totalDurationMs = frames.reduce((s, f) => s + f.durationMs, 0);
      const safety = classifyActionQueueSafety(name);
      const clip: FormationClip = {
        id: `upload-${Date.now()}`,
        name,
        source: "uploaded",
        frames,
        totalDurationMs,
        ...safety,
      };
      setClips((prev) => ({ ...prev, [clip.id]: clip }));
      appendCueToTimeline(clip);
      sound.success();
    } catch (e) {
      setStatusMsg(`解析本地 .rob 失败：${String(e)}`);
    }
  };

  const handleSyncToFleet = async () => {
    if (fleetSteps.error || savingProgram) return;
    setSavingProgram(true);
    try {
      const show = makeFormationFleetProgram(fleetProtocol, fleetSteps.steps, units.length);
      await onSyncToCuePrograms(show);
      sound.success();
    } catch (error) {
      setStatusMsg(`保存群控节目单失败：${String(error)}`);
    } finally {
      setSavingProgram(false);
    }
  };

  const startStagePreview = () => {
    playheadRef.current = 0;
    setPlayheadMs(0);
    if (audioRef.current) audioRef.current.currentTime = 0;
    setIsPlaying(true);
  };

  const handleLiveDispatch = async () => {
    if (dispatching) return;
    if (!isDesktop) {
      startStagePreview();
      return;
    }
    if (!fleetConfirmed || fleetSteps.error) return;
    setDispatching(true);
    const show = makeFormationFleetProgram(fleetProtocol, fleetSteps.steps, units.length);
    try {
      const uids = new Set(fleetSteps.steps.flatMap((step) => step.targetUids ?? []));
      const targets = roster.filter((robot) => uids.has(robot.uid));
      const run = show.protocol === "udp"
        ? api.fleetPlayCueProgram(show.program, targets)
        : api.fleetTcpPlayCue(show.program, [], targets);
      setPlaySpeed(1);
      setIsLooping(false);
      startStagePreview();
      setStatusMsg(`正在通过 ${show.protocol.toUpperCase()} 向 ${targets.length} 台绑定设备发送节目指令`);
      const report = await run;
      const executed = "steps" in report ? report.steps : report.executedSteps;
      if (report.aborted) {
        setIsPlaying(false);
        setStatusMsg(`节目已中止（执行到第 ${executed.length} 步），请检查设备状态。`);
      } else {
        sound.success();
        setStatusMsg(`已完成发送 ${executed.length} 个编排节点，设备实际动作以现场为准。`);
      }
    } catch (error) {
      setIsPlaying(false);
      setStatusMsg(`下发失败：${String(error)}`);
    } finally {
      setDispatching(false);
    }
  };

  const stopLiveShow = async () => {
    setIsPlaying(false);
    try {
      await api.fleetAbortCue();
      setStatusMsg("已请求中止群控节目");
    } catch (error) {
      setStatusMsg(`中止请求失败：${String(error)}`);
    }
  };

  const selectedUnit = useMemo(
    () => units.find((u) => u.id === selectedUnitId) ?? null,
    [units, selectedUnitId]
  );

  const selectedCue = useMemo(
    () => cues.find((c) => c.id === selectedCueId) ?? cues[0] ?? null,
    [cues, selectedCueId]
  );

  const filteredOfficial = useMemo(() => {
    const q = officialQuery.trim().toLowerCase();
    const list = officialIndex.actions.filter(
      (a) => !q || a.name.toLowerCase().includes(q) || String(a.id).includes(q)
    );
    return list.slice(0, 60);
  }, [officialIndex.actions, officialQuery]);

  const updateSelectedCue = (patch: Partial<FormationCueItem>) => {
    if (!selectedCue) return;
    setCues((prev) =>
      prev.map((c) => (c.id === selectedCue.id ? { ...c, ...patch } : c))
    );
  };

  return (
    <div className="relative h-full w-full overflow-hidden">
      {/* Hidden audio & file pickers */}
      {musicUrl && <audio ref={audioRef} src={musicUrl} className="hidden" />}
      <input
        ref={musicInputRef}
        type="file"
        accept="audio/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          if (musicUrl) URL.revokeObjectURL(musicUrl);
          setMusicUrl(URL.createObjectURL(f));
          setMusicName(f.name);
          setStatusMsg(`已加载伴奏音乐：${f.name}`);
          e.target.value = "";
        }}
      />
      <input
        ref={robInputRef}
        type="file"
        accept=".rob"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleUploadRob(f);
          e.target.value = "";
        }}
      />

      {/* ===== Full-bleed 3D Multi-Robot Formation Stage ===== */}
      <FormationStage3D
        units={units}
        posesRef={posesRef}
        sceneTheme={sceneTheme}
        cameraPreset={cameraPreset}
        frameRevision={frameRevision}
        frameInsets={{
          left: leftOpen ? 312 : 18,
          right: rightOpen ? 330 : 18,
          top: 66,
          bottom: 136,
        }}
        appTheme={theme}
        selectedUnitId={selectedUnitId}
        collisions={collisions}
        showSafetyRings={showSafetyRings}
        showLabels={showLabels}
        isActive={isActive}
        onSelectUnit={(id) => {
          setSelectedUnitId(id);
          if (id) setLeftTab("units");
        }}
        onMoveUnit={handleMoveUnit}
      />

      {/* ===== Top Floating Control Capsule ===== */}
      <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 ios-glass-strong rounded-full px-2.5 py-1.5 flex items-center gap-2 w-max max-w-[96vw] overflow-x-auto">
        {/* Robot count quick switcher (4..10) */}
        <div className="flex items-center gap-1 shrink-0">
          <Users className="w-3.5 h-3.5 text-[var(--accent)]" />
          <div className="ios-seg">
            {COUNT_CHOICES.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => {
                  sound.click(1100);
                  applyLayoutChange(n, layout, spacing);
                }}
                className={`ios-seg-btn !px-2 !py-0.5 !text-[11px] font-mono ${
                  robotCount === n ? "active" : ""
                }`}
              >
                {n}台
              </button>
            ))}
          </div>
        </div>

        <span className="h-4 w-px bg-[var(--line)] shrink-0" />

        {/* Stage scene switcher */}
        <div className="ios-seg shrink-0">
          {SCENE_OPTIONS.map((sc) => (
            <button
              key={sc.id}
              type="button"
              onClick={() => {
                sound.click(1200);
                setSceneTheme(sc.id);
              }}
              className={`ios-seg-btn !px-2.5 !py-0.5 !text-[11px] ${
                sceneTheme === sc.id ? "active" : ""
              }`}
            >
              {sc.label}
            </button>
          ))}
        </div>

        <span className="h-4 w-px bg-[var(--line)] shrink-0" />

        {/* Camera preset pills */}
        <div className="flex items-center gap-1 shrink-0">
          <Camera className="w-3.5 h-3.5 text-[var(--muted)]" />
          {CAMERA_OPTIONS.map((cam) => (
            <button
              key={cam.id}
              type="button"
              title="右键拖动平移，滚轮缩放，再次点击此镜头回正"
              onClick={() => {
                sound.click(1050);
                setCameraPreset(cam.id);
                setFrameRevision((revision) => revision + 1);
              }}
              className={`ios-btn ios-btn-pill !px-2 !py-0.5 !text-[10px] ${
                cameraPreset === cam.id ? "ios-btn-primary" : ""
              }`}
            >
              {cam.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="ios-btn ios-btn-pill !px-2 !py-0.5 !text-[10px] shrink-0"
          onClick={() => {
            const showPanels = !leftOpen && !rightOpen;
            setLeftOpen(showPanels);
            setRightOpen(showPanels);
          }}
        >
          <Eye className="w-3.5 h-3.5" />
          {leftOpen || rightOpen ? "宽幅预演" : "显示面板"}
        </button>

        <span className="h-4 w-px bg-[var(--line)] shrink-0" />

        {/* Safety rings & labels toggles */}
        <button
          type="button"
          title="显示臂展防撞安全圈 (直径 48cm)"
          onClick={() => setShowSafetyRings((v) => !v)}
          className="ios-btn ios-btn-pill !p-1.5 shrink-0"
          style={
            showSafetyRings
              ? { background: "var(--accent-soft)", color: "var(--accent)" }
              : undefined
          }
        >
          <Layers className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          title="显示机器人头顶角色/IP 标签"
          onClick={() => setShowLabels((v) => !v)}
          className="ios-btn ios-btn-pill !p-1.5 shrink-0"
          style={
            showLabels
              ? { background: "var(--accent-soft)", color: "var(--accent)" }
              : undefined
          }
        >
          <Tag className="w-3.5 h-3.5" />
        </button>

        {/* Live Formation Safety Badge */}
        <span
          className="rounded-full px-2.5 py-0.5 text-[10px] font-semibold flex items-center gap-1 shrink-0"
          style={{
            background:
              collisions.length > 0
                ? "var(--danger)"
                : queueWarnings.length > 0
                ? "var(--warn-soft)"
                : "var(--success-soft)",
            color:
              collisions.length > 0
                ? "#fff"
                : queueWarnings.length > 0
                ? "var(--warn)"
                : "var(--accent-2)",
          }}
          title={queueWarnings.join("；") || "相邻机位中心间距不小于 48 cm"}
        >
          {collisions.length > 0 ? (
            <>
              <AlertTriangle className="w-3 h-3" />
              防撞告警 ({collisions.length}对)
            </>
          ) : queueWarnings.length > 0 ? (
            <>
              <AlertTriangle className="w-3 h-3" />
              队列提示 ({queueWarnings.length})
            </>
          ) : (
            <>
              <ShieldCheck className="w-3 h-3" />
              站位间距通过
            </>
          )}
        </span>
      </div>

      {/* ===== Left Floating Panel: Presets, Layouts & Unit Roster ===== */}
      {!leftOpen ? (
        <button
          type="button"
          onClick={() => setLeftOpen(true)}
          className="absolute top-16 left-3 z-20 ios-glass-strong ios-btn ios-btn-pill !px-2.5 !py-1.5 text-xs"
        >
          <ChevronRight className="w-3.5 h-3.5" />
          场景阵型
        </button>
      ) : (
        <aside className="absolute top-16 bottom-[126px] left-3 z-20 w-[288px] ios-glass rounded-[20px] flex flex-col overflow-hidden">
          <div className="px-3 pt-3 pb-2 border-b ios-divider space-y-2 shrink-0">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
                场景与阵型
              </div>
              <button
                type="button"
                onClick={() => setLeftOpen(false)}
                className="ios-btn ios-btn-pill !p-1"
                title="收起左侧面板"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="ios-seg w-full">
              <button
                type="button"
                onClick={() => setLeftTab("scene")}
                className={`ios-seg-btn flex-1 ${leftTab === "scene" ? "active" : ""}`}
              >
                剧本阵型
              </button>
              <button
                type="button"
                onClick={() => setLeftTab("units")}
                className={`ios-seg-btn flex-1 ${leftTab === "units" ? "active" : ""}`}
              >
                机位 ({units.length})
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-3 min-h-0">
            {leftTab === "scene" ? (
              <>
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-[var(--muted)]">
                    一键舞台剧本（4–10 台）
                  </div>
                  {FORMATION_SHOW_PRESETS.map((p) => {
                    const active = activePresetId === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => void applyPreset(p)}
                        className="w-full text-left ios-card ios-card-interactive p-2.5 space-y-0.5"
                        style={
                          active
                            ? {
                                borderColor: "var(--accent)",
                                background: "var(--accent-soft)",
                              }
                            : undefined
                        }
                      >
                        <div className="text-[11px] font-semibold text-[var(--text)]">
                          {p.title}
                        </div>
                        <div className="text-[10px] text-[var(--muted)] leading-snug">
                          {p.subtitle}
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="ios-card p-2.5 space-y-2.5">
                  <div className="text-[11px] font-medium text-[var(--muted)]">
                    阵型几何模板
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {LAYOUT_OPTIONS.map((lo) => (
                      <button
                        key={lo.id}
                        type="button"
                        onClick={() => {
                          sound.click(1100);
                          applyLayoutChange(robotCount, lo.id, spacing);
                        }}
                        className={`ios-btn !text-[11px] !py-1.5 ${
                          layout === lo.id ? "ios-btn-primary" : ""
                        }`}
                      >
                        {lo.label}
                      </button>
                    ))}
                  </div>

                  <div className="space-y-1 pt-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[var(--muted)]">安全站距</span>
                      <span
                        className="font-mono font-semibold"
                        style={{
                          color:
                            spacing < SAFE_ROBOT_SPACING_M
                              ? "var(--danger)"
                              : "var(--accent-2)",
                        }}
                      >
                        {spacing.toFixed(2)} m
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.4}
                      max={1.1}
                      step={0.02}
                      value={spacing}
                      onChange={(e) =>
                        applyLayoutChange(robotCount, layout, Number(e.target.value))
                      }
                      className="w-full accent-[var(--accent)]"
                    />
                    <div className="text-[10px] text-[var(--tertiary)]">
                      Tonybot 展臂约 0.42m，建议站距 ≥ 0.52m；也可直接在 3D 地板拖拽任意机器人
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={autoBindFromRoster}
                  className="ios-btn ios-btn-primary w-full !text-xs"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  从群控台账绑定 ({roster.filter((r) => r.enabled && r.model === "Tonybot").length} 台)
                </button>

                {selectedUnit && (
                  <div
                    className="ios-card p-2.5 space-y-2"
                    style={{ borderColor: "var(--accent)" }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold">
                        选中：{selectedUnit.name}
                      </span>
                      <span className="text-[10px] font-mono text-[var(--muted)]">
                        ({selectedUnit.x.toFixed(2)}, {selectedUnit.z.toFixed(2)}) m
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-1">
                      {ROLE_GROUPS.map((g) => (
                        <button
                          key={g}
                          type="button"
                          onClick={() => updateUnit(selectedUnit.id, { groupTag: g })}
                          className={`ios-btn !px-1.5 !py-1 !text-[10px] ${
                            selectedUnit.groupTag === g ? "ios-btn-primary" : ""
                          }`}
                        >
                          {g}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[var(--muted)]">左右对称镜像</span>
                      <button
                        type="button"
                        onClick={() =>
                          updateUnit(selectedUnit.id, {
                            mirrorPose: !selectedUnit.mirrorPose,
                          })
                        }
                        className={`ios-btn ios-btn-pill !px-2.5 !py-0.5 !text-[10px] ${
                          selectedUnit.mirrorPose ? "ios-btn-primary" : ""
                        }`}
                      >
                        <FlipHorizontal2 className="w-3 h-3" />
                        {selectedUnit.mirrorPose ? "已开启" : "未开启"}
                      </button>
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10px] text-[var(--muted)]">
                        <span>朝向偏航角</span>
                        <span className="font-mono">{selectedUnit.yawDeg}°</span>
                      </div>
                      <input
                        type="range"
                        min={-180}
                        max={180}
                        step={5}
                        value={selectedUnit.yawDeg}
                        onChange={(e) =>
                          updateUnit(selectedUnit.id, {
                            yawDeg: Number(e.target.value),
                          })
                        }
                        className="w-full accent-[var(--accent)]"
                      />
                    </div>
                    {roster.length > 0 && (
                      <select
                        className="ios-select w-full !text-[11px]"
                        value={selectedUnit.linkedRobotId ?? ""}
                        onChange={(e) => {
                          const real = roster.find((r) => r.uid === e.target.value);
                          updateUnit(selectedUnit.id, {
                            linkedRobotId: real?.uid,
                            linkedIp: real?.ip,
                            name: real?.alias ?? `Tony-${String(selectedUnit.slotIndex + 1).padStart(2, "0")}`,
                          });
                        }}
                      >
                        <option value="">未绑定真机 IP（纯 3D 虚拟演练）</option>
                        {roster.filter((r) => r.model === "Tonybot" && r.enabled).map((r) => (
                          <option key={r.uid} value={r.uid}>
                            {r.alias} · {r.ip} ({r.groupTag})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}

                <div className="space-y-1.5">
                  {units.map((u) => {
                    const active = selectedUnitId === u.id;
                    const colliding = collisions.some(
                      (c) => c.aId === u.id || c.bId === u.id
                    );
                    return (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => setSelectedUnitId(u.id)}
                        className="w-full ios-card ios-card-interactive px-2.5 py-2 flex items-center justify-between gap-2 text-left"
                        style={
                          active
                            ? {
                                borderColor: "var(--accent)",
                                background: "var(--accent-soft)",
                              }
                            : colliding
                            ? { borderColor: "var(--danger)" }
                            : undefined
                        }
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ background: ROLE_BADGE_COLORS[u.groupTag] }}
                            />
                            <span className="text-xs font-medium truncate">
                              {u.name}
                            </span>
                            {u.mirrorPose && (
                              <span className="text-[9px] px-1 rounded bg-[var(--fill)] text-[var(--muted)]">
                                镜像
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] font-mono text-[var(--tertiary)] truncate">
                            {u.linkedIp ?? `(${u.x.toFixed(2)}, ${u.z.toFixed(2)})m · ${u.yawDeg}°`}
                          </div>
                        </div>
                        <span
                          className="text-[10px] px-1.5 py-0.5 rounded-full shrink-0"
                          style={{
                            background: "var(--fill)",
                            color: ROLE_BADGE_COLORS[u.groupTag],
                          }}
                        >
                          {u.groupTag}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </aside>
      )}

      {/* ===== Right Floating Panel: Choreography, Wave & Fleet Sync ===== */}
      {!rightOpen ? (
        <button
          type="button"
          onClick={() => setRightOpen(true)}
          className="absolute top-16 right-3 z-20 ios-glass-strong ios-btn ios-btn-pill !px-2.5 !py-1.5 text-xs"
        >
          编舞下发
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>
      ) : (
        <aside className="absolute top-16 bottom-[126px] right-3 z-20 w-[306px] ios-glass rounded-[20px] flex flex-col overflow-hidden">
          <div className="px-3 pt-3 pb-2 border-b ios-divider space-y-2 shrink-0">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Waves className="w-3.5 h-3.5 text-[var(--accent-2)]" />
                编舞 · 波浪 · 下发
              </div>
              <button
                type="button"
                onClick={() => setRightOpen(false)}
                className="ios-btn ios-btn-pill !p-1"
                title="收起右侧面板"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="ios-seg w-full">
              <button
                type="button"
                onClick={() => setRightTab("clips")}
                className={`ios-seg-btn flex-1 ${rightTab === "clips" ? "active" : ""}`}
              >
                动作排入
              </button>
              <button
                type="button"
                onClick={() => setRightTab("wave")}
                className={`ios-seg-btn flex-1 ${rightTab === "wave" ? "active" : ""}`}
              >
                波浪与群控
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-3 min-h-0">
            {rightTab === "clips" ? (
              <>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-[var(--muted)]">
                      巧劲原创舞库（推荐队列）
                    </span>
                    <button
                      type="button"
                      onClick={() => robInputRef.current?.click()}
                      className="ios-btn !px-2 !py-0.5 !text-[10px]"
                    >
                      <FolderOpen className="w-3 h-3" />
                      导入 .rob
                    </button>
                  </div>
                  {BUILTIN_CUSTOM_CLIPS.map((spec) => {
                    const loaded = clips[spec.id];
                    return (
                      <div
                        key={spec.id}
                        className="ios-card p-2 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-[11px] font-semibold truncate">
                            {spec.name}
                          </div>
                          <div className="text-[10px] text-[var(--tertiary)] truncate">
                            {loaded
                              ? `${loaded.frames.length} 帧 · ${(loaded.totalDurationMs / 1000).toFixed(1)}s · 队列友好`
                              : "加载中..."}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={!loaded}
                          onClick={() => loaded && appendCueToTimeline(loaded)}
                          className="ios-btn ios-btn-primary !px-2 !py-1 !text-[10px] shrink-0"
                        >
                          <Plus className="w-3 h-3" />
                          排入
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-[var(--muted)]">
                    官方动作库 ({officialIndex.actions.length})
                  </div>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[var(--tertiary)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      className="ios-input w-full !pl-8 !text-xs"
                      placeholder="搜官方动作（如 挥手 / 鞠躬 / 捶胸）"
                      value={officialQuery}
                      onChange={(e) => setOfficialQuery(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    {filteredOfficial.map((item) => {
                      const safety = classifyActionQueueSafety(item.name, item.id);
                      const tagColor =
                        safety.safetyTag === "queue-safe"
                          ? "var(--accent-2)"
                          : safety.safetyTag === "displacement-risk"
                          ? "var(--warn)"
                          : safety.safetyTag === "head-hazard"
                          ? "var(--danger)"
                          : "var(--tertiary)";
                      const tagText =
                        safety.safetyTag === "queue-safe"
                          ? "队列稳"
                          : safety.safetyTag === "displacement-risk"
                          ? "含位移"
                          : safety.safetyTag === "head-hazard"
                          ? "高危"
                          : "常规";
                      return (
                        <div
                          key={item.slug}
                          className="ios-card px-2 py-1.5 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] truncate">
                                {item.name}
                              </span>
                              <span
                                className="text-[9px] px-1.5 py-0 rounded-full shrink-0"
                                style={{
                                  background: "var(--fill)",
                                  color: tagColor,
                                }}
                              >
                                {tagText}
                              </span>
                            </div>
                            <div className="text-[10px] text-[var(--tertiary)] font-mono">
                              #{item.id} · {(item.total_duration / 1000).toFixed(1)}s
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              const existing = clips[`official-${item.id}`];
                              const clip =
                                existing ??
                                (await loadOfficialClip(item.slug, item.name, item.id));
                              if (clip) appendCueToTimeline(clip);
                            }}
                            className="ios-btn !px-2 !py-0.5 !text-[10px] shrink-0"
                          >
                            <Plus className="w-3 h-3" />
                            排入
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            ) : (
              <>
                {selectedCue ? (
                  <div className="ios-card p-2.5 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold truncate">
                        当前段：{clips[selectedCue.clipId]?.name ?? selectedCue.clipId}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setCues((prev) => prev.filter((c) => c.id !== selectedCue.id));
                          setSelectedCueId(null);
                        }}
                        className="ios-btn ios-btn-danger !p-1"
                        title="删除该时间段"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>

                    <div className="space-y-1">
                      <div className="text-[10px] text-[var(--muted)]">目标角色分组</div>
                      <div className="grid grid-cols-5 gap-1">
                        {TARGET_GROUPS.map((g) => (
                          <button
                            key={g}
                            type="button"
                            onClick={() => updateSelectedCue({ targetGroup: g })}
                            className={`ios-btn !px-1 !py-1 !text-[10px] ${
                              selectedCue.targetGroup === g ? "ios-btn-primary" : ""
                            }`}
                          >
                            {g}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="text-[10px] text-[var(--muted)]">人浪 / 错拍模式</div>
                      <div className="grid grid-cols-2 gap-1">
                        {WAVE_OPTIONS.map((w) => (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() => updateSelectedCue({ wavePattern: w.id })}
                            className={`ios-btn !py-1 !text-[10px] ${
                              selectedCue.wavePattern === w.id ? "ios-btn-primary" : ""
                            }`}
                          >
                            {w.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {selectedCue.wavePattern !== "sync" && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-[var(--muted)]">相邻错拍延迟</span>
                          <span className="font-mono text-[var(--accent)]">
                            +{selectedCue.waveStepMs} ms
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={450}
                          step={20}
                          value={selectedCue.waveStepMs}
                          onChange={(e) =>
                            updateSelectedCue({ waveStepMs: Number(e.target.value) })
                          }
                          className="w-full accent-[var(--accent)]"
                        />
                      </div>
                    )}

                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[var(--muted)]">右翼自动对称镜像</span>
                      <button
                        type="button"
                        onClick={() =>
                          updateSelectedCue({
                            mirrorRightWing: !selectedCue.mirrorRightWing,
                          })
                        }
                        className={`ios-btn ios-btn-pill !px-2.5 !py-0.5 !text-[10px] ${
                          selectedCue.mirrorRightWing ? "ios-btn-primary" : ""
                        }`}
                      >
                        <FlipHorizontal2 className="w-3 h-3" />
                        {selectedCue.mirrorRightWing ? "开启" : "关闭"}
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-[10px] text-[var(--muted)] space-y-1">
                        <span>起始时间 (ms)</span>
                        <input
                          type="number"
                          min={0}
                          step={200}
                          className="ios-input w-full !text-xs font-mono"
                          value={selectedCue.startMs}
                          onChange={(e) =>
                            updateSelectedCue({
                              startMs: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                        />
                      </label>
                      <label className="text-[10px] text-[var(--muted)] space-y-1">
                        <span>循环遍数 ×</span>
                        <input
                          type="number"
                          min={1}
                          max={6}
                          className="ios-input w-full !text-xs font-mono"
                          value={selectedCue.repeat}
                          onChange={(e) =>
                            updateSelectedCue({
                              repeat: Math.max(1, Math.min(6, Number(e.target.value) || 1)),
                            })
                          }
                        />
                      </label>
                    </div>
                  </div>
                ) : (
                  <div className="ios-card p-3 text-center text-xs text-[var(--muted)]">
                    请先在底部时间轴点击一段动作，或从左侧排入动作
                  </div>
                )}

                {/* Music Sync */}
                <div className="ios-card p-2.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                      <Music className="w-3.5 h-3.5 text-[var(--purple)]" />
                      伴奏音乐同轴播放
                    </div>
                    <button
                      type="button"
                      onClick={() => musicInputRef.current?.click()}
                      className="ios-btn !px-2 !py-0.5 !text-[10px]"
                    >
                      选择音频
                    </button>
                  </div>
                  <div className="text-[10px] text-[var(--tertiary)] truncate">
                    {musicName || "未选择伴奏（MP3 / WAV）"}
                  </div>
                </div>

                {/* Live Fleet Dispatch & Sync */}
                <div className="ios-card p-2.5 space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                    <Radio className="w-3.5 h-3.5 text-[var(--accent-2)]" />
                    虚实联动 · 真机群控下发
                  </div>
                  <select
                    aria-label="真机群控协议"
                    className="ios-select w-full !text-[11px]"
                    value={fleetProtocol}
                    disabled={dispatching}
                    onChange={(e) => setFleetProtocol(e.target.value === "tcp" ? "tcp" : "udp")}
                  >
                    <option value="udp">UDP 9027 · 板载动作组</option>
                    <option value="tcp">TCP 9028 · 板载动作组</option>
                  </select>
                  {fleetSteps.error && <p className="text-[11px] text-[var(--warn)]">{fleetSteps.error}</p>}
                  {isDesktop && !fleetSteps.error && (
                    <label className="flex items-start gap-2 text-[11px]">
                      <input type="checkbox" checked={fleetConfirmed}
                        onChange={(e) => setFleetConfirmed(e.target.checked)} />
                      已核对现场站位、通信协议及各机板载动作编号
                    </label>
                  )}
                  <button
                    type="button"
                    disabled={!dispatching && (isDesktop ? !!fleetSteps.error || !fleetConfirmed : cues.length === 0)}
                    onClick={() => void (dispatching ? stopLiveShow() : handleLiveDispatch())}
                    className={`ios-btn w-full !text-xs font-semibold ${dispatching ? "ios-btn-danger" : "ios-btn-success"}`}
                  >
                    {dispatching ? <Square className="w-3.5 h-3.5" /> : <Send className="w-3.5 h-3.5" />}
                    {dispatching ? "中止真机节目" : isDesktop ? "真机开演并播放预览" : "播放 3D 预演"}
                  </button>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      disabled={!!fleetSteps.error || dispatching || savingProgram}
                      onClick={() => void handleSyncToFleet()}
                      className="ios-btn !text-[11px]"
                    >
                      写入群控节目单
                    </button>
                    <button
                      type="button"
                      onClick={onNavigateFleet}
                      className="ios-btn !text-[11px]"
                    >
                      <Eye className="w-3 h-3" />
                      前往多机群控
                    </button>
                  </div>
                </div>

                {queueWarnings.length > 0 && (
                  <div
                    className="ios-card p-2.5 space-y-1 text-[10px]"
                    style={{
                      borderColor: "var(--warn)",
                      background: "var(--warn-soft)",
                      color: "var(--warn)",
                    }}
                  >
                    <div className="font-semibold flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" />
                      多机队列安全提示
                    </div>
                    {queueWarnings.map((w, idx) => (
                      <div key={idx}>• {w}</div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </aside>
      )}

      {/* ===== Bottom Floating Multi-Track Choreography Timeline ===== */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 w-[min(920px,96vw)] ios-glass-strong rounded-[20px] px-3.5 py-2.5 space-y-2">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                sound.click(1200);
                setIsPlaying((p) => !p);
              }}
              className="ios-btn ios-btn-success ios-btn-pill !p-2"
              title={isPlaying ? "暂停阵列" : "播放阵列"}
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
                playheadRef.current = 0;
                setPlayheadMs(0);
                if (audioRef.current) {
                  audioRef.current.pause();
                  audioRef.current.currentTime = 0;
                }
              }}
              className="ios-btn ios-btn-pill !p-2"
              title="停止并回到 00:00"
            >
              <Square className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setIsLooping((l) => !l)}
              className={`ios-btn ios-btn-pill !p-2 ${isLooping ? "ios-btn-primary" : ""}`}
              title="循环排练"
            >
              <Repeat className="w-3.5 h-3.5" />
            </button>

            <div className="ios-seg ml-1">
              {[0.5, 0.75, 1, 1.25].map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => setPlaySpeed(sp)}
                  className={`ios-seg-btn !px-2 !py-0.5 !text-[10px] font-mono ${
                    playSpeed === sp ? "active" : ""
                  }`}
                >
                  {sp}x
                </button>
              ))}
            </div>

            <span className="text-[11px] font-mono text-[var(--muted)] ml-1.5 tabular-nums">
              {fmtTime(playheadMs)} / {fmtTime(totalTimelineMs)}
            </span>
          </div>

          <div className="text-[11px] text-[var(--muted)] truncate max-w-[380px]">
            {statusMsg}
          </div>
        </div>

        {/* Scrubbable progress + multi-cue pills */}
        <div className="space-y-1.5">
          <input
            type="range"
            min={0}
            max={totalTimelineMs}
            step={40}
            value={Math.min(playheadMs, totalTimelineMs)}
            onChange={(e) => {
              const v = Number(e.target.value);
              playheadRef.current = v;
              setPlayheadMs(v);
              if (audioRef.current && musicUrl) {
                audioRef.current.currentTime = v / 1000;
              }
            }}
            className="w-full h-1.5 accent-[var(--accent)] cursor-pointer"
          />

          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {cues.length === 0 ? (
              <span className="text-[11px] text-[var(--tertiary)]">
                时间轴为空，从右侧「动作排入」添加舞蹈片段
              </span>
            ) : (
              cues.map((cue, idx) => {
                const clip = clips[cue.clipId];
                const active = selectedCueId === cue.id;
                const waveLabel =
                  WAVE_OPTIONS.find((w) => w.id === cue.wavePattern)?.label ?? "齐舞";
                return (
                  <button
                    key={cue.id}
                    type="button"
                    onClick={() => {
                      setSelectedCueId(cue.id);
                      setRightTab("wave");
                    }}
                    className="shrink-0 rounded-xl px-2.5 py-1 text-[11px] flex items-center gap-1.5 border transition-colors"
                    style={{
                      borderColor: active ? "var(--accent)" : "var(--line)",
                      background: active ? "var(--accent-soft)" : "var(--fill)",
                      color: active ? "var(--accent)" : "var(--text)",
                    }}
                  >
                    <span className="font-mono text-[10px] opacity-70">#{idx + 1}</span>
                    <span className="font-semibold">
                      {clip?.name ?? cue.clipId}
                    </span>
                    <span className="text-[10px] opacity-75">
                      {cue.targetGroup} · {waveLabel}
                      {cue.wavePattern !== "sync" ? ` +${cue.waveStepMs}ms` : ""}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
