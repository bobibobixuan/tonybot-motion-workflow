import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCode,
  Flame,
  FlaskConical,
  FolderOpen,
  Hand,
  Pause,
  Play,
  Plus,
  Radio,
  Repeat,
  RotateCcw,
  ShieldAlert,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { motion } from "framer-motion";
import { KinematicPuppet2D } from "./KinematicPuppet2D";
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

interface Props {
  servoMap: ServoMapDocument;
  officialIndex: OfficialActionIndex;
}

const NEUTRAL_POSE = [500, 387, 500, 593, 500, 575, 800, 724, 500, 612, 500, 406, 500, 425, 200, 275];

function makeFrame(index: number, durationMs = 500, pose = [...NEUTRAL_POSE]): RobFrame {
  return {
    index,
    durationMs,
    reservedA: 0,
    reservedB: 0,
    pose,
    extraChannels: Array.from({ length: 24 }, () => [0x5555, 0, 0]),
  };
}

export const ActionStudioView: React.FC<Props> = ({ servoMap, officialIndex }) => {
  const [action, setAction] = useState<RobAction>({
    name: "custom-stand",
    tag: "PLAIN",
    headerVersion: 2,
    headerReserved: 0,
    frames: [makeFrame(0, 600)],
  });
  const [selectedFrameIdx, setSelectedFrameIdx] = useState<number>(0);
  const [safety, setSafety] = useState<SafetyReport | null>(null);
  const [encryptOnExport, setEncryptOnExport] = useState<boolean>(false);
  const [officialQuery, setOfficialQuery] = useState<string>("");
  const [spliceQueue, setSpliceQueue] = useState<SpliceSegmentInput[]>([]);
  const [showExperimentalHid, setShowExperimentalHid] = useState<boolean>(false);

  // Bundled 101 Official .rob Files State
  const [bundledRobFiles, setBundledRobFiles] = useState<string[]>([]);
  const [bundledQuery, setBundledQuery] = useState<string>("");
  const [bundledCategory, setBundledCategory] = useState<string>("ALL");
  const [activeLibTab, setActiveLibTab] = useState<"bundled_rob" | "official_json">("bundled_rob");

  // Flash Download & Hand Teaching State
  const [burnGroupId, setBurnGroupId] = useState<number>(120);
  const [burnReport, setBurnReport] = useState<FlashBurnReport | null>(null);
  const [isBurning, setIsBurning] = useState<boolean>(false);
  const [isHandTeachingActive, setIsHandTeachingActive] = useState<boolean>(false);
  const [showOffsetModal, setShowOffsetModal] = useState<boolean>(false);
  const [servoOffsets, setServoOffsets] = useState<Record<number, number>>({});

  // Experimental HID state
  const [hidCandidates, setHidCandidates] = useState<HidDeviceCandidate[]>([]);
  const [selectedHidPath, setSelectedHidPath] = useState<string>("");
  const [hidDryRun, setHidDryRun] = useState<boolean>(true);
  const [hidLog, setHidLog] = useState<HidExperimentalResult | null>(null);
  const [statusMsg, setStatusMsg] = useState<string>("");

  // Action / Dance Player state
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isLooping, setIsLooping] = useState<boolean>(false);
  const [playSpeed, setPlaySpeed] = useState<number>(1.0);
  const [showPuppet, setShowPuppet] = useState<boolean>(true);
  const [focusedChannel, setFocusedChannel] = useState<number | undefined>(undefined);
  const [isWiredPlaying, setIsWiredPlaying] = useState<boolean>(false);
  const [wiredPort, setWiredPort] = useState<string>("COM5");
  const [availablePorts, setAvailablePorts] = useState<string[]>([]);

  const elapsedBeforeCurrentMs = useMemo(() => {
    let sum = 0;
    for (let i = 0; i < selectedFrameIdx && i < action.frames.length; i++) {
      sum += action.frames[i].durationMs || 500;
    }
    return sum;
  }, [action.frames, selectedFrameIdx]);

  const frameVelocities = useMemo(() => {
    return action.frames.map((frame, idx) => {
      if (idx === 0) return 0;
      const prev = action.frames[idx - 1];
      let maxDelta = 0;
      for (let c = 0; c < 16; c++) {
        const d = Math.abs((frame.pose[c] ?? 500) - (prev.pose[c] ?? 500));
        if (d > maxDelta) maxDelta = d;
      }
      return maxDelta;
    });
  }, [action.frames]);

  const currentFrame = action.frames[selectedFrameIdx] ?? action.frames[0];

  useEffect(() => {
    if (!isTauriRuntime()) return;
    void api.robAuditAction(action).then(setSafety).catch((e) => setStatusMsg(String(e)));
  }, [action]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    void api.robListBundledActions().then(setBundledRobFiles).catch(() => {});
    void api.esp32ListPorts().then((ports) => {
      const names = ports.map((p) => p.portName);
      setAvailablePorts(names);
      const esp = ports.find((p) => p.likelyEsp32);
      if (esp) {
        setWiredPort(esp.portName);
      } else if (names.length > 0) {
        setWiredPort(names[0]);
      }
    }).catch(() => {});
  }, []);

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
      setStatusMsg("请先选择或输入 ESP32 串口 (如 COM5 或 /dev/ttyUSB0)");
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
        setStatusMsg(`有线直连播放已中止 (已执行 ${rep.framesPlayed}/${rep.totalFrames} 帧)`);
      } else {
        setStatusMsg(`[OK] 实机有线播放完成！已执行 ${rep.framesPlayed} 帧，用时 ${(rep.elapsedMs / 1000).toFixed(2)}s`);
        sound.success();
      }
    } catch (e) {
      setStatusMsg(`实机有线播放失败: ${e}`);
      sound.alert();
    } finally {
      setIsWiredPlaying(false);
    }
  };

  useEffect(() => {
    if (!isPlaying) return;
    if (action.frames.length === 0) {
      setIsPlaying(false);
      return;
    }

    const currentFrameDur = action.frames[selectedFrameIdx]?.durationMs ?? 500;
    const delay = Math.max(30, Math.round(currentFrameDur / playSpeed));

    const timer = setTimeout(() => {
      setSelectedFrameIdx((prev) => {
        if (prev + 1 < action.frames.length) {
          return prev + 1;
        } else if (isLooping) {
          return 0;
        } else {
          setIsPlaying(false);
          return prev;
        }
      });
    }, delay);

    return () => clearTimeout(timer);
  }, [
    isPlaying,
    selectedFrameIdx,
    action.frames,
    playSpeed,
    isLooping,
  ]);

  const filteredBundledRob = useMemo(() => {
    const q = bundledQuery.trim().toLowerCase();
    return bundledRobFiles.filter((f) => {
      const matchText = !q || f.toLowerCase().includes(q);
      if (!matchText) return false;
      if (bundledCategory === "DANCE") {
        return f.includes("舞") || f.includes("STYLE") || f.includes("Song") || f.includes("baby") || f.includes("苹果") || f.includes("爽");
      }
      if (bundledCategory === "FIGHT") {
        return f.includes("拳") || f.includes("踢") || f.includes("射门") || f.includes("捶胸");
      }
      if (bundledCategory === "STEP") {
        return f.includes("前") || f.includes("退") || f.includes("转") || f.includes("立正") || f.includes("滑");
      }
      if (bundledCategory === "CARRY") {
        return f.includes("抓") || f.includes("夹") || f.includes("放") || f.includes("头顶");
      }
      return true;
    });
  }, [bundledRobFiles, bundledQuery, bundledCategory]);

  const filteredOfficial = useMemo(() => {
    const q = officialQuery.trim().toLowerCase();
    const list = officialIndex.actions;
    if (!q) return list.slice(0, 40);
    return list
      .filter(
        (a) =>
          a.name.toLowerCase().includes(q) ||
          a.slug.toLowerCase().includes(q) ||
          a.category.toLowerCase().includes(q)
      )
      .slice(0, 50);
  }, [officialIndex, officialQuery]);

  const handleOpenRobFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const parsed = await api.robParseBytes(
        Array.from(buf),
        file.name.replace(/\.rob$/i, "")
      );
      setAction(parsed);
      setSelectedFrameIdx(0);
      setEncryptOnExport(parsed.tag === "EYPT");
      sound.success();
      setStatusMsg(`已加载 ${file.name}（${parsed.tag} 格式，${parsed.frames.length} 帧）`);
    } catch (err) {
      setStatusMsg(`解析 .rob 失败：${String(err)}`);
    } finally {
      e.target.value = "";
    }
  };

  const handleLoadBundledRob = async (filename: string) => {
    sound.click(900);
    try {
      const act = await api.robLoadBundledAction(filename);
      setAction(act);
      setSelectedFrameIdx(0);
      setEncryptOnExport(act.tag === "EYPT");
      sound.success();
      setStatusMsg(`已载入官方原版动作「${act.name}」（${act.tag} 格式，${act.frames.length} 帧）`);
    } catch (err) {
      setStatusMsg(`载入动作失败：${String(err)}`);
    }
  };

  const handleExportRob = async () => {
    try {
      const bytes = await api.robExportBytes(action, encryptOnExport);
      const blob = new Blob([new Uint8Array(bytes)], {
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
        `已导出 ${action.name}.rob（${encryptOnExport ? "EYPT" : "PLAIN"}，${
          action.frames.length
        } 帧）`
      );
    } catch (err) {
      setStatusMsg(`导出失败：${String(err)}`);
    }
  };

  const handleLoadOfficial = async (slug: string) => {
    try {
      const official = await api.robLoadOfficialAction(slug);
      setAction({
        name: official.name,
        tag: official.source_tag === "EYPT" ? "EYPT" : "PLAIN",
        headerVersion: 2,
        headerReserved: 0,
        frames: official.frames.map((f, idx) =>
          makeFrame(idx, f.duration, [...f.pose])
        ),
      });
      setSelectedFrameIdx(0);
      sound.success();
      setStatusMsg(`已载入官方动作「${official.name}」(${official.frame_count} 帧)`);
    } catch (err) {
      setStatusMsg(`载入官方动作失败：${String(err)}`);
    }
  };

  const handleCompileSplice = async () => {
    if (spliceQueue.length === 0) return;
    try {
      const merged = await api.robSpliceOfficial(
        `${action.name || "spliced"}-mix`,
        spliceQueue
      );
      setAction(merged);
      setSelectedFrameIdx(0);
      sound.success();
      setStatusMsg(`拼接生成 ${merged.frames.length} 帧动作`);
    } catch (err) {
      setStatusMsg(`拼接失败：${String(err)}`);
    }
  };

  const updateCurrentFrame = (updater: (f: RobFrame) => RobFrame) => {
    setAction((prev) => ({
      ...prev,
      frames: prev.frames.map((f, idx) => (idx === selectedFrameIdx ? updater(f) : f)),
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

  const addFrame = (duplicateCurrent: boolean) => {
    const basePose = duplicateCurrent && currentFrame ? [...currentFrame.pose] : [...NEUTRAL_POSE];
    const dur = duplicateCurrent && currentFrame ? currentFrame.durationMs : 500;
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
    setAction((prev) => {
      const nextFrames = prev.frames
        .filter((_, i) => i !== idx)
        .map((f, i) => ({ ...f, index: i }));
      return { ...prev, frames: nextFrames };
    });
    setSelectedFrameIdx((prev) => Math.max(0, Math.min(prev, action.frames.length - 2)));
    sound.click(700);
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

  // Hardware Flash Download (CMD 5)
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
        setStatusMsg(`[OK] 动作组 #${burnGroupId} Flash 烧录完成 (${rep.message})`);
      } else {
        setStatusMsg(`[ERR] 动作组烧录失败：${rep.message}`);
      }
    } catch (err) {
      setStatusMsg(`烧录异常：${String(err)}`);
    } finally {
      setIsBurning(false);
    }
  };

  // Hand-Teaching Mode: Unlock Servos (CMD 20)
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
      setStatusMsg(`手掰示教已开启：全部 16 舵机已卸力掉电，现在可以用手掰动机器人关节！`);
    } catch (err) {
      setStatusMsg(`开启手掰示教失败：${String(err)}`);
    }
  };

  // Hand-Teaching Mode: Capture Current Pose (CMD 21)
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
        if (it.id >= 1 && it.id <= 16) {
          capturedPose[it.id - 1] = it.position;
        }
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
      sound.success();
      setStatusMsg(`已成功捕获当前手掰姿态，并在时间轴插入第 #${insertAt + 1} 关键帧！`);
    } catch (err) {
      setStatusMsg(`捕获姿态失败：${String(err)}`);
    }
  };

  // Action Erase (CMD 8)
  const handleEraseAction = async (all: boolean) => {
    const id = all ? 255 : burnGroupId;
    const confirmPrompt = all
      ? "确定要擦除控制板 Flash 内全部 0-230 动作组吗？此操作不可逆！"
      : `确定要擦除控制板 Flash 内动作组 #${burnGroupId} 吗？`;
    if (!window.confirm(confirmPrompt)) return;
    try {
      const res = await api.hidEraseActionGroup(selectedHidPath || null, id, hidDryRun);
      setHidLog(res);
      sound.ping();
      setStatusMsg(`动作组擦除命令已发送：${res.statusMessage}`);
    } catch (err) {
      setStatusMsg(`擦除动作组失败：${String(err)}`);
    }
  };

  // Servo Offset Read & Save (CMD 22 & 23)
  const handleReadOffsets = async () => {
    try {
      const allServos = Array.from({ length: 16 }, (_, i) => i + 1);
      const items = await api.hidReadServoOffsets(selectedHidPath || null, allServos, hidDryRun);
      const map: Record<number, number> = {};
      items.forEach((it) => {
        map[it.id] = it.offset;
      });
      setServoOffsets(map);
      sound.success();
      setStatusMsg("成功读取舵机 Flash 硬件零位偏差");
    } catch (err) {
      setStatusMsg(`读取偏差失败：${String(err)}`);
    }
  };

  const handleSaveOffsets = async () => {
    try {
      const allServos = Array.from({ length: 16 }, (_, i) => i + 1);
      const res = await api.hidSaveServoOffsets(selectedHidPath || null, allServos, hidDryRun);
      setHidLog(res);
      sound.success();
      setStatusMsg("零位偏差已固化写入 MM32 控制板 Flash (CMD 22)");
    } catch (err) {
      setStatusMsg(`固化偏差失败：${String(err)}`);
    }
  };

  const totalDurationMs = action.frames.reduce((sum, f) => sum + f.durationMs, 0);

  return (
    <div className="flex flex-col gap-3 h-full">
      {/* Top Toolbar */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-1.5 text-amber-400 font-semibold text-sm mr-2">
            <Sliders className="w-4 h-4" /> 模块 2 · 动作工作室 (.rob / ACT-40)
          </span>
          <label className="cursor-pointer flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200">
            <FolderOpen className="w-3.5 h-3.5" /> 打开 .rob
            <input type="file" accept=".rob" onChange={handleOpenRobFile} className="hidden" />
          </label>
          <input
            value={action.name}
            onChange={(e) => setAction({ ...action, name: e.target.value })}
            className="w-40 rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-slate-100"
            placeholder="动作名称"
          />
          <label className="flex items-center gap-1.5 text-xs text-slate-300 px-2">
            <input
              type="checkbox"
              checked={encryptOnExport}
              onChange={(e) => setEncryptOnExport(e.target.checked)}
            />
            <span>EYPT TEA-32 加密</span>
          </label>
          <button
            onClick={handleExportRob}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
          >
            <Download className="w-3.5 h-3.5" /> 导出 .rob
          </button>
        </div>

        <div className="flex items-center gap-2">
          {safety && (
            <span
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${
                safety.safe
                  ? "bg-emerald-950/60 border-emerald-700/60 text-emerald-300"
                  : "bg-rose-950/60 border-rose-700/60 text-rose-300"
              }`}
            >
              {safety.safe ? (
                <CheckCircle2 className="w-3.5 h-3.5" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5" />
              )}
              {action.frames.length}/510 帧 · {(totalDurationMs / 1000).toFixed(2)}s · 错误{" "}
              {safety.errorCount} / 警告 {safety.warningCount}
            </span>
          )}
          <button
            onClick={() => {
              const next = !showExperimentalHid;
              setShowExperimentalHid(next);
              if (next) void refreshHid();
            }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium ${
              showExperimentalHid
                ? "bg-purple-600/30 border-purple-400 text-purple-200"
                : "bg-purple-950/40 hover:bg-purple-900/40 border-purple-700/50 text-purple-300"
            }`}
          >
            <FlaskConical className="w-3.5 h-3.5" /> 原厂硬件通信与 Flash 烧录 (0x55 0x55)
          </button>
        </div>
      </div>

      {/* Burn Report Banner (when available) */}
      {burnReport && (
        <div className="rounded-xl border border-emerald-700/70 bg-emerald-950/40 p-3 flex items-center justify-between gap-3 text-xs text-emerald-200">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <div>
              <span className="font-semibold">Flash 烧录报告：</span>
              <span>
                动作组 #{burnReport.groupId}「{burnReport.actionName}」| {burnReport.frameCount} 关键帧
                | 5 阶段分包已全部完成，共发送 {burnReport.packetsSent} 帧报文！
              </span>
            </div>
          </div>
          <button
            onClick={() => setBurnReport(null)}
            className="p-1 text-emerald-400 hover:text-emerald-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {statusMsg && (
        <div className="text-xs px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-300">
          {statusMsg}
        </div>
      )}

      {/* Main 3-Column Studio Grid */}
      <div className="grid grid-cols-12 gap-3 flex-1 min-h-0">
        {/* Column 1: Keyframes + Safety */}
        <div className="col-span-12 lg:col-span-3 flex flex-col gap-3 min-h-0">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 flex flex-col flex-1 min-h-0">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-slate-300">关键帧序列</span>
              <div className="flex gap-1">
                <button
                  onClick={() => addFrame(false)}
                  className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                  title="插入立正关键帧"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => addFrame(true)}
                  className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-sky-300"
                  title="复制当前帧"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto space-y-1 pr-1">
              {action.frames.map((frame, idx) => (
                <div
                  key={idx}
                  onClick={() => setSelectedFrameIdx(idx)}
                  className={`flex items-center justify-between px-2.5 py-2 rounded-lg cursor-pointer text-xs border ${
                    idx === selectedFrameIdx
                      ? "bg-sky-600/20 border-sky-500/60 text-sky-100"
                      : "bg-slate-950/60 border-slate-800/80 text-slate-300 hover:border-slate-700"
                  }`}
                >
                  <div>
                    <span className="font-mono font-semibold">#{idx + 1}</span>
                    <span className="text-slate-400 ml-2">{frame.durationMs} ms</span>
                  </div>
                  <button
                    onClick={(ev) => {
                      ev.stopPropagation();
                      deleteFrame(idx);
                    }}
                    className="p-1 text-slate-500 hover:text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {safety && safety.issues.length > 0 && (
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 max-h-44 overflow-y-auto space-y-1.5">
              <div className="text-xs font-semibold text-amber-300 flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" /> 安全审计报告 ({safety.issues.length})
              </div>
              {safety.issues.slice(0, 12).map((iss, i) => (
                <div
                  key={i}
                  className={`text-xs px-2 py-1 rounded border ${
                    iss.severity === "error"
                      ? "bg-rose-950/40 border-rose-800/60 text-rose-300"
                      : "bg-amber-950/40 border-amber-800/60 text-amber-200"
                  }`}
                >
                  {iss.message}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Column 2: 16-Channel Joint Sliders & Dance Timeline Player */}
        <div className="col-span-12 lg:col-span-6 rounded-xl border border-slate-800 bg-slate-900/70 p-3 flex flex-col min-h-0 gap-2">
          {/* Continuous Action / Dance Player Bar */}
          <div className="rounded-lg bg-slate-950/90 border border-emerald-900/50 p-2.5 flex flex-col gap-2 shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-emerald-400 flex items-center gap-1.5">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      isPlaying ? "bg-emerald-400 animate-pulse" : "bg-slate-600"
                    }`}
                  />
                  舞蹈时序播放器
                </span>
                <span className="text-[11px] font-mono text-slate-400">
                  第 {selectedFrameIdx + 1} / {action.frames.length} 帧
                  {" "}({((elapsedBeforeCurrentMs + (currentFrame?.durationMs ?? 0)) / 1000).toFixed(1)}s / {(totalDurationMs / 1000).toFixed(1)}s)
                </span>
              </div>

              {/* Playback Buttons */}
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => {
                    if (isPlaying) {
                      setIsPlaying(false);
                    } else {
                      if (selectedFrameIdx >= action.frames.length - 1) {
                        setSelectedFrameIdx(0);
                      }
                      setIsPlaying(true);
                    }
                  }}
                  className={`flex items-center gap-1 px-3 py-1 rounded text-xs font-medium transition ${
                    isPlaying
                      ? "bg-amber-600 hover:bg-amber-500 text-white"
                      : "bg-emerald-600 hover:bg-emerald-500 text-white"
                  }`}
                  title={isPlaying ? "暂停播放" : "从当前帧开始播放"}
                >
                  {isPlaying ? (
                    <>
                      <Pause className="w-3.5 h-3.5" /> 暂停
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" /> 连续播放
                    </>
                  )}
                </button>

                <button
                  onClick={() => {
                    setIsPlaying(false);
                    setSelectedFrameIdx(0);
                  }}
                  className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
                  title="停止并返回第 1 帧"
                >
                  <Square className="w-3.5 h-3.5" />
                </button>

                <button
                  onClick={() => setIsLooping(!isLooping)}
                  className={`p-1 rounded transition ${
                    isLooping
                      ? "bg-sky-600/30 border border-sky-500 text-sky-200"
                      : "bg-slate-800 text-slate-400 hover:text-slate-200"
                  }`}
                  title={isLooping ? "循环播放已开启" : "单次播放"}
                >
                  <Repeat className="w-3.5 h-3.5" />
                </button>

                <div className="flex items-center gap-0.5 bg-slate-900 border border-slate-800 rounded p-0.5 text-[10px]">
                  {[0.5, 1.0, 1.5, 2.0].map((s) => (
                    <button
                      key={s}
                      onClick={() => setPlaySpeed(s)}
                      className={`px-1.5 py-0.5 rounded ${
                        playSpeed === s
                          ? "bg-slate-700 text-slate-100 font-semibold"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {s}x
                    </button>
                  ))}
                </div>

                <div className="h-4 w-px bg-slate-800 mx-1" />

                {/* Real-device Wired Serial Live Playback */}
                <div className="flex items-center gap-1.5">
                  <select
                    value={wiredPort}
                    onChange={(e) => setWiredPort(e.target.value)}
                    className="bg-slate-900 border border-slate-700 text-slate-200 text-[10px] rounded px-1.5 py-0.5 focus:outline-none focus:border-sky-500"
                    title="选择 ESP32 串口 (Cable 1)"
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
                    onClick={handleWiredPlay}
                    className={`flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium transition shadow-sm ${
                      isWiredPlaying
                        ? "bg-rose-600 hover:bg-rose-500 text-white animate-pulse"
                        : "bg-emerald-600 hover:bg-emerald-500 text-white"
                    }`}
                    title="免 Flash / 免 Wi-Fi：直接通过 ESP32 串口 REPL 发送 55B 总线帧驱动物理机器人执行"
                  >
                    {isWiredPlaying ? (
                      <>
                        <Square className="w-3 h-3" />
                        <span>中止实机</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3 h-3 fill-current" />
                        <span>实机有线连播</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>

            {/* DAW-grade Dope Sheet Timeline Scrubber */}
            <div className="space-y-1">
              <div className="w-full bg-slate-900/90 h-6 rounded-lg overflow-hidden border border-slate-800 flex relative">
                {action.frames.map((f, i) => {
                  const vel = frameVelocities[i] ?? 0;
                  const isCurrent = i === selectedFrameIdx;
                  return (
                    <div
                      key={i}
                      style={{ width: `${Math.max(2, (f.durationMs / Math.max(1, totalDurationMs)) * 100)}%` }}
                      className={`h-full transition-all border-r border-slate-950/50 flex flex-col justify-between p-0.5 cursor-pointer select-none group relative ${
                        isCurrent
                          ? "bg-gradient-to-b from-sky-500/30 to-emerald-500/20 shadow-inner"
                          : i < selectedFrameIdx
                          ? "bg-slate-800/60 hover:bg-slate-700/60"
                          : "bg-slate-950/60 hover:bg-slate-800/60"
                      }`}
                      onClick={() => {
                        setSelectedFrameIdx(i);
                        sound.click(1000 + i * 20);
                      }}
                      title={`第 ${i + 1} 帧 (${f.durationMs}ms) · 最大角跳变: ${vel}`}
                    >
                      <div className="flex items-center justify-between text-[9px] font-mono leading-none">
                        <span className={isCurrent ? "text-sky-300 font-bold" : "text-slate-400"}>
                          #{i + 1}
                        </span>
                        <span className="text-[8px] opacity-70">◆</span>
                      </div>
                      <div className="w-full bg-slate-950/80 h-1 rounded-full overflow-hidden flex items-end">
                        <div
                          style={{ width: `${Math.min(100, (vel / 450) * 100)}%` }}
                          className={`h-full ${
                            vel > 350
                              ? "bg-rose-500"
                              : vel > 180
                              ? "bg-amber-400"
                              : "bg-emerald-400/80"
                          }`}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Flash Burning & Hand-Teaching Quick Action Bar */}
          <div className="rounded-lg bg-slate-950/80 border border-slate-800 p-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-400">动作号:</span>
              <input
                type="number"
                min={0}
                max={230}
                value={burnGroupId}
                onChange={(e) => setBurnGroupId(Math.max(0, Math.min(230, Number(e.target.value) || 0)))}
                className="w-14 rounded bg-slate-900 border border-slate-700 px-1.5 py-0.5 text-xs font-mono text-amber-300 text-center"
              />
              <button
                onClick={handleBurnToFlash}
                disabled={isBurning}
                className="flex items-center gap-1 px-2.5 py-1 rounded bg-amber-600/30 hover:bg-amber-600/40 border border-amber-500/60 text-amber-200 text-xs font-semibold transition cursor-pointer"
                title="固化写入底层 MM32F103 控制板 16MB Flash (CMD 5)"
              >
                <Flame className="w-3.5 h-3.5 text-amber-400" />
                <span>{isBurning ? "正在烧录..." : "烧录到 Flash (CMD 5)"}</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                onClick={handleToggleHandTeaching}
                className={`flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium border transition cursor-pointer ${
                  isHandTeachingActive
                    ? "bg-indigo-600/30 border-indigo-400 text-indigo-200 shadow-[0_0_10px_rgba(99,102,241,0.3)]"
                    : "bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200"
                }`}
                title="全部舵机卸载扭矩，支持物理手掰摆姿态"
              >
                <Hand className="w-3.5 h-3.5 text-indigo-400" />
                <span>手掰示教 (掉电)</span>
              </button>

              <button
                onClick={handleCaptureHandPose}
                className="flex items-center gap-1 px-2.5 py-1 rounded bg-purple-600/30 hover:bg-purple-600/40 border border-purple-500/60 text-purple-200 text-xs font-medium transition cursor-pointer"
                title="读取全部 16 舵机实际电位器物理角度并新增一帧 (CMD 21)"
              >
                <Sparkles className="w-3.5 h-3.5 text-purple-400" />
                <span>姿态捕获 (加帧)</span>
              </button>

              <button
                onClick={() => handleEraseAction(false)}
                className="p-1 rounded bg-slate-800 hover:bg-rose-950/60 border border-slate-700 hover:border-rose-700/60 text-slate-400 hover:text-rose-300 text-xs transition"
                title="擦除当前动作号 Flash 数据 (CMD 8)"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>

              <button
                onClick={() => {
                  setShowOffsetModal(true);
                  void handleReadOffsets();
                }}
                className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-xs"
                title="舵机硬件零位偏差校准 (CMD 22/23)"
              >
                <Radio className="w-3.5 h-3.5 text-cyan-400" />
                <span>零位校准</span>
              </button>
            </div>
          </div>

          {currentFrame && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800 shrink-0">
                <div className="flex items-center gap-3">
                  <span className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse" />
                    第 {selectedFrameIdx + 1} 帧 · 16 关节精密仪表
                  </span>
                  <div className="flex items-center gap-1.5 text-xs">
                    <span className="text-slate-400">帧耗时(ms):</span>
                    <input
                      type="number"
                      min={20}
                      max={5000}
                      step={20}
                      value={currentFrame.durationMs}
                      onChange={(e) =>
                        updateCurrentFrame((f) => ({
                          ...f,
                          durationMs: Math.max(20, Math.min(5000, Number(e.target.value) || 40)),
                        }))
                      }
                      className="w-20 rounded bg-slate-950 border border-slate-700 px-2 py-0.5 font-mono text-slate-100 text-xs"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setShowPuppet(!showPuppet)}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded text-xs transition cursor-pointer ${
                      showPuppet
                        ? "bg-sky-600/30 text-sky-200 border border-sky-500/50 shadow-[0_0_10px_rgba(56,189,248,0.2)]"
                        : "bg-slate-800 text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {showPuppet ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    <span>2D 骨骼透视</span>
                  </button>

                  <button
                    onClick={() => {
                      updateCurrentFrame((f) => ({ ...f, pose: [...NEUTRAL_POSE] }));
                      sound.click(600);
                    }}
                    className="flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 transition cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> 本帧回立正
                  </button>
                </div>
              </div>

              {/* Main Joint Canvas: 2D Silhouette + Precision Sliders */}
              <div className="flex-1 min-h-0 flex gap-3 overflow-hidden">
                {showPuppet && (
                  <motion.div
                    initial={{ opacity: 0, width: 0 }}
                    animate={{ opacity: 1, width: "230px" }}
                    exit={{ opacity: 0, width: 0 }}
                    className="shrink-0 rounded-xl bg-slate-950/80 border border-slate-800 flex flex-col justify-between overflow-hidden shadow-inner"
                  >
                    <KinematicPuppet2D
                      pose={currentFrame.pose}
                      servoMap={servoMap}
                      selectedServoChannel={focusedChannel}
                      onSelectServo={(ch) => {
                        setFocusedChannel(ch);
                        sound.click(1400);
                      }}
                      className="w-full h-full"
                    />
                  </motion.div>
                )}

                {/* 16 Precision Servo Energy Gauges */}
                <div className="flex-1 min-h-0 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-2 pr-1 content-start">
                  {servoMap.servos.map((s) => {
                    const val = currentFrame.pose[s.channel] ?? s.neutral;
                    const angleDeg = (((val - s.neutral) / 500) * 90 * s.direction_sign).toFixed(1);
                    const isFocused = focusedChannel === s.channel;
                    const isExtreme = val < 50 || val > 950;

                    const groupColor =
                      s.group === "r_arm"
                        ? "text-sky-400 border-sky-900/40"
                        : s.group === "l_arm"
                        ? "text-purple-400 border-purple-900/40"
                        : s.group === "r_leg"
                        ? "text-emerald-400 border-emerald-900/40"
                        : "text-amber-400 border-amber-900/40";

                    return (
                      <div
                        key={s.id}
                        onMouseEnter={() => setFocusedChannel(s.channel)}
                        className={`rounded-lg bg-slate-950/80 border px-2.5 py-1.5 space-y-1 transition-all ${
                          isFocused
                            ? "border-sky-400 shadow-[0_0_12px_rgba(56,189,248,0.25)] ring-1 ring-sky-400/50"
                            : isExtreme
                            ? "border-rose-700/80 bg-rose-950/20"
                            : "border-slate-800/80 hover:border-slate-700"
                        }`}
                      >
                        <div className="flex items-center justify-between text-xs">
                          <div className="flex items-center gap-1.5 truncate">
                            <span className={`font-mono font-bold text-xs ${groupColor}`}>
                              ID{s.id}
                            </span>
                            <span className="text-slate-200 font-medium text-xs">{s.label_zh}</span>
                            <span className="text-[10px] text-slate-500 font-mono">({angleDeg}°)</span>
                          </div>
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min={0}
                              max={1000}
                              value={val}
                              onChange={(e) => updateServo(s.channel, Number(e.target.value))}
                              className="w-14 rounded bg-slate-900 border border-slate-700 px-1 py-0.5 text-right font-mono text-slate-100 text-xs"
                            />
                            <button
                              onClick={() => updateServo(s.channel, s.neutral)}
                              className="text-[10px] text-slate-500 hover:text-sky-400 px-1 py-0.5 rounded hover:bg-slate-800"
                              title="复位至立正 500"
                            >
                              500
                            </button>
                          </div>
                        </div>

                        {/* Precision Bi-directional Slider */}
                        <div className="space-y-0.5">
                          <input
                            type="range"
                            min={0}
                            max={1000}
                            value={val}
                            onChange={(e) => updateServo(s.channel, Number(e.target.value))}
                            className="w-full accent-sky-400 h-1.5 cursor-pointer"
                          />
                          <div className="w-full bg-slate-900 h-1 rounded-full overflow-hidden relative flex">
                            <div className="w-1/2 h-full flex justify-end">
                              {val < s.neutral && (
                                <div
                                  style={{ width: `${((s.neutral - val) / 500) * 100}%` }}
                                  className="h-full bg-sky-500 rounded-l"
                                />
                              )}
                            </div>
                            <div className="w-px bg-slate-700 h-full z-10" />
                            <div className="w-1/2 h-full">
                              {val > s.neutral && (
                                <div
                                  style={{ width: `${((val - s.neutral) / 500) * 100}%` }}
                                  className="h-full bg-emerald-500 rounded-r"
                                />
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Column 3: Bundled .rob & Official Library */}
        <div className="col-span-12 lg:col-span-3 rounded-xl border border-slate-800 bg-slate-900/70 p-3 flex flex-col gap-2 min-h-0">
          {/* Tab Switcher */}
          <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-lg border border-slate-800 text-xs font-medium">
            <button
              onClick={() => setActiveLibTab("bundled_rob")}
              className={`flex-1 py-1 rounded text-center transition ${
                activeLibTab === "bundled_rob"
                  ? "bg-emerald-600/30 text-emerald-300 font-semibold border border-emerald-500/50 shadow-inner"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              官方原版 .rob ({bundledRobFiles.length})
            </button>
            <button
              onClick={() => setActiveLibTab("official_json")}
              className={`flex-1 py-1 rounded text-center transition ${
                activeLibTab === "official_json"
                  ? "bg-sky-600/30 text-sky-300 font-semibold border border-sky-500/50 shadow-inner"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              官方 JSON ({officialIndex.total})
            </button>
          </div>

          {activeLibTab === "bundled_rob" ? (
            <>
              {/* Category Filter Pills */}
              <div className="flex flex-wrap gap-1 text-[11px]">
                {[
                  { id: "ALL", label: "全部" },
                  { id: "DANCE", label: "舞蹈" },
                  { id: "STEP", label: "步态" },
                  { id: "FIGHT", label: "搏击" },
                  { id: "CARRY", label: "搬运" },
                ].map((cat) => (
                  <button
                    key={cat.id}
                    onClick={() => setBundledCategory(cat.id)}
                    className={`px-2 py-0.5 rounded border transition ${
                      bundledCategory === cat.id
                        ? "bg-emerald-600/30 border-emerald-500 text-emerald-200 font-semibold"
                        : "bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              <input
                value={bundledQuery}
                onChange={(e) => setBundledQuery(e.target.value)}
                placeholder="搜索 101 原版动作 (如 151, 咏春, 江南)..."
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-slate-100"
              />

              <div className="flex-1 overflow-y-auto space-y-1 pr-1 min-h-[200px]">
                {filteredBundledRob.map((filename) => (
                  <div
                    key={filename}
                    className="flex items-center justify-between rounded-lg bg-slate-950/60 border border-slate-800 hover:border-slate-700 px-2.5 py-1.5 text-xs group"
                  >
                    <div className="truncate mr-2 flex items-center gap-1.5">
                      <FileCode className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span className="text-slate-200 truncate">{filename.replace(/\.rob$/i, "")}</span>
                    </div>
                    <button
                      onClick={() => handleLoadBundledRob(filename)}
                      className="px-2 py-1 rounded bg-slate-800 group-hover:bg-emerald-600 group-hover:text-white text-slate-300 text-xs shrink-0 transition"
                      title="直接载入到时间轴"
                    >
                      载入
                    </button>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <>
              <input
                value={officialQuery}
                onChange={(e) => setOfficialQuery(e.target.value)}
                placeholder="搜索 200+ Tonybot 官方动作..."
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-slate-100"
              />
              <div className="flex-1 overflow-y-auto space-y-1 pr-1 min-h-[150px]">
                {filteredOfficial.map((item) => (
                  <div
                    key={item.slug}
                    className="flex items-center justify-between rounded-lg bg-slate-950/60 border border-slate-800 px-2.5 py-1.5 text-xs"
                  >
                    <div className="truncate mr-2">
                      <div className="text-slate-200 truncate">{item.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {item.category} · {item.frame_count}帧
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => handleLoadOfficial(item.slug)}
                        className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-sky-300"
                        title="直接打开"
                      >
                        载入
                      </button>
                      <button
                        onClick={() =>
                          setSpliceQueue((q) => [
                            ...q,
                            { actionSlug: item.slug, repeat: 1, speedScale: 1.0 },
                          ])
                        }
                        className="px-2 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300"
                        title="加入拼接队列"
                      >
                        +拼
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="border-t border-slate-800 pt-2 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-300">
                    拼接编排队列 ({spliceQueue.length})
                  </span>
                  {spliceQueue.length > 0 && (
                    <button
                      onClick={() => setSpliceQueue([])}
                      className="text-slate-500 hover:text-rose-400"
                    >
                      清空
                    </button>
                  )}
                </div>
                {spliceQueue.length > 0 && (
                  <div className="max-h-28 overflow-y-auto space-y-1">
                    {spliceQueue.map((seg, i) => (
                      <div
                        key={i}
                        className="flex items-center justify-between text-[11px] bg-slate-950 border border-slate-800 rounded px-2 py-1"
                      >
                        <span className="truncate">{seg.actionSlug}</span>
                        <div className="flex items-center gap-1">
                          <span>x{seg.repeat}</span>
                          <button
                            onClick={() =>
                              setSpliceQueue((q) => q.filter((_, idx) => idx !== i))
                            }
                            className="text-rose-400"
                          >
                            删
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <button
                  onClick={handleCompileSplice}
                  disabled={spliceQueue.length === 0}
                  className="w-full py-1.5 rounded-lg bg-emerald-600 disabled:bg-slate-800 disabled:text-slate-500 hover:bg-emerald-500 text-white text-xs font-semibold"
                >
                  编译拼接为当前动作
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Servo Zero-Point Offset Calibration Modal */}
      {showOffsetModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-2xl bg-slate-950 border border-slate-800 p-4 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <div className="flex items-center gap-2 text-cyan-400 font-semibold text-sm">
                <Radio className="w-4 h-4" />
                <span>舵机硬件零位偏差校准中心 (Flash Deviation)</span>
              </div>
              <button
                onClick={() => setShowOffsetModal(false)}
                className="p-1 text-slate-400 hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              通过 USB-HID 直接读取或固化写入 MM32 控制板 Flash 内保存的各关节硬件出厂微调偏差（范围 -128 到 127）。
            </p>

            <div className="grid grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-1">
              {servoMap.servos.map((s) => {
                const off = servoOffsets[s.id] ?? 0;
                return (
                  <div
                    key={s.id}
                    className="flex items-center justify-between bg-slate-900 border border-slate-800 rounded px-2.5 py-1 text-xs"
                  >
                    <span className="font-mono text-slate-300">
                      ID{s.id} {s.label_zh}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={-100}
                        max={100}
                        value={off}
                        onChange={(e) => {
                          const val = Math.max(-100, Math.min(100, Number(e.target.value) || 0));
                          setServoOffsets((prev) => ({ ...prev, [s.id]: val }));
                          void api.hidAdjustServoOffset(
                            selectedHidPath || null,
                            s.id,
                            val,
                            hidDryRun
                          );
                        }}
                        className="w-14 rounded bg-slate-950 border border-slate-700 px-1 py-0.5 text-center font-mono text-cyan-300 text-xs"
                      />
                      <button
                        onClick={() => {
                          setServoOffsets((prev) => ({ ...prev, [s.id]: 0 }));
                          void api.hidAdjustServoOffset(selectedHidPath || null, s.id, 0, hidDryRun);
                        }}
                        className="text-[10px] text-slate-500 hover:text-slate-300 px-1"
                        title="复位偏差为 0"
                      >
                        0
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-800">
              <button
                onClick={handleReadOffsets}
                className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs"
              >
                从 Flash 回读偏差 (CMD 23)
              </button>
              <div className="flex gap-2">
                <button
                  onClick={() => setShowOffsetModal(false)}
                  className="px-3 py-1.5 rounded bg-slate-900 hover:bg-slate-800 text-slate-400 text-xs"
                >
                  取消
                </button>
                <button
                  onClick={() => {
                    void handleSaveOffsets();
                    setShowOffsetModal(false);
                  }}
                  className="px-4 py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold"
                >
                  固化写入 Flash (CMD 22)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Collapsible Experimental USB-HID Lab */}
      {showExperimentalHid && (
        <div className="rounded-xl border border-purple-700/60 bg-purple-950/20 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-purple-200 font-semibold">
              <FlaskConical className="w-4 h-4 text-purple-400" />
              <span>原厂硬件通信与 Flash 烧录 (MM32F103 · 0x0483:0x5750)</span>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <label className="flex items-center gap-1.5 text-purple-200">
                <input
                  type="checkbox"
                  checked={hidDryRun}
                  onChange={(e) => setHidDryRun(e.target.checked)}
                />
                <span>仅干跑组包（安全预览，不写硬件）</span>
              </label>
              <button
                onClick={refreshHid}
                className="px-2.5 py-1 rounded bg-purple-800/50 hover:bg-purple-700/50 text-purple-100"
              >
                刷新 HID 设备
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={selectedHidPath}
              onChange={(e) => setSelectedHidPath(e.target.value)}
              className="rounded bg-slate-950 border border-purple-800/60 px-2.5 py-1.5 text-slate-100"
            >
              <option value="">（无设备 / 干跑模式）</option>
              {hidCandidates.map((c) => (
                <option key={c.path} value={c.path}>
                  {c.path} {c.hiwonderHint ? "★" : ""} {c.productName ?? ""}
                </option>
              ))}
            </select>
            <button
              onClick={async () => {
                const pairs: Array<[number, number]> = currentFrame.pose.map((pos, ch) => [ch + 1, pos]);
                const res = await api.hidExperimentalSend(
                  selectedHidPath || null,
                  currentFrame.durationMs,
                  pairs,
                  hidDryRun
                );
                setHidLog(res);
              }}
              className="px-3 py-1.5 rounded bg-purple-600 hover:bg-purple-500 text-white font-medium"
            >
              实时驱动 16 舵机 (0x03)
            </button>
            <button
              onClick={handleToggleHandTeaching}
              className="px-3 py-1.5 rounded bg-indigo-700/60 hover:bg-indigo-600/70 text-white"
            >
              卸载扭矩 · 手掰示教 (0x14)
            </button>
            <button
              onClick={handleCaptureHandPose}
              className="px-3 py-1.5 rounded bg-purple-700/60 hover:bg-purple-600/70 text-white"
            >
              回读姿态 · 捕获关键帧 (0x15)
            </button>
            <button
              onClick={async () => {
                const res = await api.hidExperimentalStop(selectedHidPath || null, hidDryRun);
                setHidLog(res);
              }}
              className="px-3 py-1.5 rounded bg-rose-700/60 hover:bg-rose-600/70 text-white"
            >
              急停动作组 (0x07)
            </button>
          </div>

          {hidLog && (
            <div className="rounded bg-slate-950 border border-purple-900/60 p-2 text-xs font-mono text-purple-200 space-y-1">
              <div>
                [{hidLog.simulatedOnly ? "DRY-RUN" : `WRITTEN ${hidLog.writtenBytes}B`}]{" "}
                {hidLog.statusMessage}
              </div>
              <div className="text-slate-400">
                {hidLog.packet.commandName}: {hidLog.packet.hexBytes}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
