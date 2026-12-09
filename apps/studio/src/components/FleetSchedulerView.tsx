import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Music2,
  OctagonAlert,
  Play,
  Plus,
  Radio,
  Save,
  Send,
  Timer,
  Trash2,
  Zap,
} from "lucide-react";
import { sound } from "../lib/sound";
import { api, isTauriRuntime } from "../lib/tauri";
import type {
  CommandSpec,
  CueProgram,
  CueRunReport,
  DeviceRosterItem,
  DiscoveredDevice,
  DispatchResult,
  DispatchTarget,
  RobotModel,
} from "../types/studio";

interface Props {
  roster: DeviceRosterItem[];
  onRosterChange: (next: DeviceRosterItem[]) => void;
  cuePrograms: CueProgram[];
  onCueProgramsChange: (next: CueProgram[]) => void;
}

export const FleetSchedulerView: React.FC<Props> = ({
  roster,
  onRosterChange,
  cuePrograms,
  onCueProgramsChange,
}) => {
  const [activeModel, setActiveModel] = useState<RobotModel>("Tonybot");
  const [commands, setCommands] = useState<CommandSpec[]>([]);
  const [cmdSearch, setCmdSearch] = useState<string>("");
  const [discovered, setDiscovered] = useState<DiscoveredDevice[]>([]);
  const [broadcastIp, setBroadcastIp] = useState<string>("255.255.255.255");
  const [manualIp, setManualIp] = useState<string>("192.168.1.100");
  const [manualAlias, setManualAlias] = useState<string>("unit-01");
  const [selectedProgramIdx, setSelectedProgramIdx] = useState<number>(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [customActionId, setCustomActionId] = useState<number>(171);
  const [customActionType, setCustomActionType] = useState<number>(2);
  const [customActionTitle, setCustomActionTitle] = useState<string>("自定义动作 171");
  const [dispatchLogs, setDispatchLogs] = useState<DispatchResult[]>([]);
  const [cueReport, setCueReport] = useState<CueRunReport | null>(null);
  const [statusMsg, setStatusMsg] = useState<string>("");
  const [delaySeconds, setDelaySeconds] = useState<number>(5);
  const [alsoDispatch, setAlsoDispatch] = useState<boolean>(true);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [scheduledLabel, setScheduledLabel] = useState<string>("");
  const [musicFile, setMusicFile] = useState<File | null>(null);
  const musicTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownTickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const musicUrlRef = useRef<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    void api
      .loadCommandsByModel(activeModel)
      .then(setCommands)
      .catch((e) => setStatusMsg(String(e)));
  }, [activeModel]);

  const activeProgram = cuePrograms[selectedProgramIdx] ?? null;

  const filteredCommands = useMemo(() => {
    const q = cmdSearch.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.titleEn.toLowerCase().includes(q) ||
        String(c.action).includes(q)
    );
  }, [commands, cmdSearch]);

  const toDispatchTargets = (modelFilter?: RobotModel): DispatchTarget[] =>
    roster
      .filter((d) => d.enabled && (!modelFilter || d.model === modelFilter))
      .map((d) => ({
        ip: d.ip,
        alias: d.alias,
        model: d.model,
        copies:
          d.lastCalibration?.recommendedPlan.copies &&
          d.lastCalibration.recommendedPlan.copies > 0
            ? d.lastCalibration.recommendedPlan.copies
            : 1,
        delayMs: d.lastCalibration?.recommendedPlan.delayMs || 50,
      }));

  const saveRosterList = async (next: DeviceRosterItem[]) => {
    onRosterChange(next);
    if (isTauriRuntime()) {
      try {
        await api.fleetSaveRoster(next);
      } catch (e) {
        setStatusMsg(`保存台账失败：${String(e)}`);
      }
    }
  };

  const handleScan = async () => {
    try {
      setBusy("UDP 9025/9027 广播扫描中...");
      const list = await api.fleetScanRobots(3500, broadcastIp || null);
      setDiscovered(list);
      setStatusMsg(`UDP 扫描完成：发现 ${list.length} 台在线设备`);
    } catch (e) {
      setStatusMsg(`扫描失败：${String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const addDiscoveredToRoster = async (dev: DiscoveredDevice) => {
    if (roster.some((r) => r.ip === dev.ip)) {
      setStatusMsg(`${dev.ip} 已在台账中`);
      return;
    }
    const item: DeviceRosterItem = {
      uid: `dev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      alias: dev.id,
      model: dev.model ?? activeModel,
      ip: dev.ip,
      esp32Id: dev.id,
      serialPortHint: null,
      groupTag: "ALL",
      enabled: true,
      lastCalibration: null,
      updatedAt: new Date().toISOString(),
    };
    await saveRosterList([...roster, item]);
  };

  const addManualRobot = async () => {
    if (!manualIp.trim()) return;
    const item: DeviceRosterItem = {
      uid: `dev-${Date.now()}`,
      alias: manualAlias.trim() || manualIp.trim(),
      model: activeModel,
      ip: manualIp.trim(),
      esp32Id: null,
      serialPortHint: null,
      groupTag: "ALL",
      enabled: true,
      lastCalibration: null,
      updatedAt: new Date().toISOString(),
    };
    await saveRosterList([...roster, item]);
  };

  const handleCalibrateAll = async () => {
    try {
      setBusy("逐机 Wi-Fi 链路校准中...");
      const next = [...roster];
      for (let i = 0; i < next.length; i++) {
        if (!next[i].enabled) continue;
        const cal = await api.fleetCalibrateDevice(next[i].ip, next[i].model, 3);
        next[i] = {
          ...next[i],
          lastCalibration: cal,
          updatedAt: new Date().toISOString(),
        };
      }
      await saveRosterList(next);
      setStatusMsg("已完成全员链路校准（已自动计算重发次数与间隔）");
    } catch (e) {
      setStatusMsg(`校准失败：${String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const handleDispatch = async (action: number, actionType: number, title: string) => {
    const targets = toDispatchTargets(activeModel);
    if (targets.length === 0) {
      setStatusMsg(`台账中没有启用的 ${activeModel} 设备`);
      return;
    }
    try {
      setBusy(`群发「${title}」...`);
      const res = await api.fleetDispatchCommand(targets, action, actionType);
      setDispatchLogs(res);
      const okCount = res.filter((r) => r.ok).length;
      setStatusMsg(`群发「${title}」完成：${okCount}/${res.length} 成功发送`);
    } catch (e) {
      setStatusMsg(`群发失败：${String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const stopUploadedMusic = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
  };

  const handleMusicFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    if (musicUrlRef.current) {
      URL.revokeObjectURL(musicUrlRef.current);
      musicUrlRef.current = null;
    }
    stopUploadedMusic();
    if (file) {
      musicUrlRef.current = URL.createObjectURL(file);
      setMusicFile(file);
      setStatusMsg(`已选择音乐：${file.name}`);
    } else {
      setMusicFile(null);
    }
  };

  const previewMusic = () => {
    if (!musicUrlRef.current) return;
    stopUploadedMusic();
    const audio = new Audio(musicUrlRef.current);
    audioRef.current = audio;
    void audio.play().catch((e) => setStatusMsg(`试听失败：${String(e)}`));
  };

  const cancelScheduledMusic = () => {
    if (musicTimerRef.current !== null) {
      clearTimeout(musicTimerRef.current);
      musicTimerRef.current = null;
    }
    if (countdownTickRef.current !== null) {
      clearInterval(countdownTickRef.current);
      countdownTickRef.current = null;
    }
    stopUploadedMusic();
    sound.stopMusic();
    setCountdown(null);
  };

  useEffect(
    () => () => {
      cancelScheduledMusic();
      if (musicUrlRef.current) URL.revokeObjectURL(musicUrlRef.current);
    },
    []
  );

  const handleSendDelayedTask = async () => {
    const secs = Math.max(1, Math.min(600, Math.floor(delaySeconds) || 0));
    cancelScheduledMusic();

    if (alsoDispatch) {
      const targets = toDispatchTargets(activeModel);
      if (targets.length === 0) {
        setStatusMsg(`台账中没有启用的 ${activeModel} 设备`);
        return;
      }
      try {
        setBusy(`发送延时任务「${customActionTitle || `动作 #${customActionId}`}」...`);
        const res = await api.fleetDispatchCommand(targets, customActionId, customActionType);
        setDispatchLogs(res);
        const okCount = res.filter((r) => r.ok).length;
        setStatusMsg(
          `任务已发送：${okCount}/${res.length} 成功，${secs} 秒后自动播放音乐`
        );
      } catch (e) {
        setStatusMsg(`任务群发失败：${String(e)}`);
        return;
      } finally {
        setBusy(null);
      }
    } else {
      setStatusMsg(`定时音乐已启动：${secs} 秒后自动播放音乐（不群发指令）`);
    }

    setScheduledLabel(alsoDispatch ? `CMD|${customActionType}|${customActionId}|$` : "仅音乐提示");
    setCountdown(secs);
    countdownTickRef.current = setInterval(() => {
      setCountdown((c) => (c === null ? null : Math.max(0, c - 1)));
    }, 1000);
    musicTimerRef.current = setTimeout(() => {
      if (musicUrlRef.current) {
        const audio = new Audio(musicUrlRef.current);
        audioRef.current = audio;
        void audio.play().catch((e) => setStatusMsg(`音乐播放失败：${String(e)}`));
      } else {
        sound.music();
      }
      setCountdown(null);
      musicTimerRef.current = null;
      if (countdownTickRef.current !== null) {
        clearInterval(countdownTickRef.current);
        countdownTickRef.current = null;
      }
      setStatusMsg(`${secs} 秒到，已自动播放音乐提示`);
    }, secs * 1000);
  };

  const handleEmergencyStop = async () => {
    cancelScheduledMusic();
    try {
      await api.fleetAbortCue();
      const targets = toDispatchTargets();
      const res = await api.fleetEmergencyStop(targets);
      setDispatchLogs(res);
      setStatusMsg(`已触发全员急停 (CMD|2|0|$)，覆盖 ${res.length} 台设备`);
    } catch (e) {
      setStatusMsg(`急停指令异常：${String(e)}`);
    }
  };

  const createNewCueProgram = async () => {
    const nextProg: CueProgram = {
      id: `cue-${Date.now()}`,
      name: `编队演出 #${cuePrograms.length + 1}`,
      model: activeModel,
      description: "多机 Cue 时间线",
      steps: [
        {
          id: `s-${Date.now()}-1`,
          label: "全员立正",
          offsetMs: 0,
          action: 0,
          actionType: 1,
          targetGroup: "ALL",
          holdMs: 1200,
        },
        {
          id: `s-${Date.now()}-2`,
          label: "打招呼/挥手",
          offsetMs: 1500,
          action: 12,
          actionType: 1,
          targetGroup: "ALL",
          holdMs: 2500,
        },
      ],
      updatedAt: new Date().toISOString(),
    };
    const nextList = [...cuePrograms, nextProg];
    onCueProgramsChange(nextList);
    setSelectedProgramIdx(nextList.length - 1);
    if (isTauriRuntime()) {
      await api.fleetSaveCuePrograms(nextList);
    }
  };

  const savePrograms = async (nextList: CueProgram[]) => {
    onCueProgramsChange(nextList);
    if (isTauriRuntime()) {
      await api.fleetSaveCuePrograms(nextList);
    }
  };

  const handlePlayCue = async () => {
    if (!activeProgram) return;
    try {
      setBusy(`执行演出「${activeProgram.name}」...`);
      const rep = await api.fleetPlayCueProgram(activeProgram, roster);
      setCueReport(rep);
      setStatusMsg(
        `演出「${rep.programName}」${rep.aborted ? "已中止" : "完成"}，执行 ${rep.executedSteps.length} 步 (${rep.totalElapsedMs}ms)`
      );
    } catch (e) {
      setStatusMsg(`演出失败：${String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-3 h-full">
      {/* Top Bar */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1.5 text-emerald-400 font-semibold text-sm">
            <Radio className="w-4 h-4" /> 模块 3 · 群控调度中心 (UDP 9025/9027)
          </span>
          {(["Tonybot", "MechDog", "LeArm"] as RobotModel[]).map((m) => (
            <button
              key={m}
              onClick={() => setActiveModel(m)}
              className={`px-3 py-1 rounded-lg text-xs font-medium border ${
                activeModel === m
                  ? "bg-sky-600/30 border-sky-500 text-sky-200"
                  : "bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200"
              }`}
            >
              {m}
            </button>
          ))}
          {busy && (
            <span className="text-xs px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 animate-pulse">
              {busy}
            </span>
          )}
        </div>

        <button
          onClick={handleEmergencyStop}
          className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shadow-lg shadow-rose-950/60"
        >
          <OctagonAlert className="w-4 h-4" /> 全员急停 / 0号立正
        </button>
      </div>

      {statusMsg && (
        <div className="text-xs px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-300">
          {statusMsg}
        </div>
      )}

      {/* 3-Column Fleet Workspace */}
      <div className="grid grid-cols-12 gap-3 flex-1 min-h-0">
        {/* Column 1: Discovery & Roster */}
        <div className="col-span-12 lg:col-span-4 rounded-xl border border-slate-800 bg-slate-900/70 p-3 flex flex-col gap-3 min-h-0">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-200">设备台账与链路校准</span>
            <div className="flex gap-1.5">
              <button
                onClick={handleScan}
                disabled={!!busy}
                className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium"
              >
                UDP 扫描
              </button>
              <button
                onClick={handleCalibrateAll}
                disabled={!!busy || roster.length === 0}
                className="px-2.5 py-1 rounded bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-amber-300 text-xs flex items-center gap-1"
              >
                <Activity className="w-3.5 h-3.5" /> 校准全员
              </button>
            </div>
          </div>

          <div className="flex gap-1.5 text-xs">
            <input
              value={broadcastIp}
              onChange={(e) => setBroadcastIp(e.target.value)}
              placeholder="广播 IP (255.255.255.255)"
              className="flex-1 rounded bg-slate-950 border border-slate-700 px-2 py-1 font-mono text-slate-200"
            />
          </div>

          {discovered.length > 0 && (
            <div className="rounded-lg border border-sky-800/50 bg-sky-950/20 p-2 space-y-1">
              <div className="text-[11px] text-sky-300 font-semibold">
                局域网发现 ({discovered.length})
              </div>
              {discovered.map((d) => (
                <div
                  key={d.ip}
                  className="flex items-center justify-between text-xs py-1 border-t border-sky-900/40"
                >
                  <span className="font-mono text-slate-200">
                    {d.id} · {d.ip} ({d.rttMs}ms)
                  </span>
                  <button
                    onClick={() => addDiscoveredToRoster(d)}
                    className="px-2 py-0.5 rounded bg-sky-600/40 text-sky-100"
                  >
                    +入网
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Manual add */}
          <div className="flex gap-1.5 text-xs">
            <input
              value={manualAlias}
              onChange={(e) => setManualAlias(e.target.value)}
              placeholder="别名"
              className="w-24 rounded bg-slate-950 border border-slate-700 px-2 py-1 text-slate-100"
            />
            <input
              value={manualIp}
              onChange={(e) => setManualIp(e.target.value)}
              placeholder="机器人 IP"
              className="flex-1 rounded bg-slate-950 border border-slate-700 px-2 py-1 font-mono text-slate-100"
            />
            <button
              onClick={addManualRobot}
              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
            {roster.map((item, idx) => (
              <div
                key={item.uid}
                className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 text-xs space-y-1.5"
              >
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-2 font-semibold text-slate-100">
                    <input
                      type="checkbox"
                      checked={item.enabled}
                      onChange={(e) => {
                        const next = roster.map((r, i) =>
                          i === idx ? { ...r, enabled: e.target.checked } : r
                        );
                        void saveRosterList(next);
                      }}
                    />
                    <span>{item.alias}</span>
                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-800 text-sky-300">
                      {item.model}
                    </span>
                  </label>
                  <button
                    onClick={() => void saveRosterList(roster.filter((_, i) => i !== idx))}
                    className="text-slate-500 hover:text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex items-center justify-between text-slate-400 font-mono">
                  <span>{item.ip}</span>
                  <input
                    value={item.groupTag}
                    onChange={(e) => {
                      const next = roster.map((r, i) =>
                        i === idx ? { ...r, groupTag: e.target.value } : r
                      );
                      void saveRosterList(next);
                    }}
                    className="w-20 rounded bg-slate-900 border border-slate-800 px-1.5 py-0.5 text-center text-[11px] text-slate-200"
                    title="分组标签 (如 front / back / ALL)"
                  />
                </div>
                {item.lastCalibration && (
                  <div className="text-[11px] text-slate-400 flex justify-between">
                    <span>
                      链路: <b className="text-emerald-300">{item.lastCalibration.status}</b>{" "}
                      ({item.lastCalibration.medianRttMs ?? "-"}ms)
                    </span>
                    <span>
                      策略: {item.lastCalibration.recommendedPlan.copies}x /{" "}
                      {item.lastCalibration.recommendedPlan.delayMs}ms
                    </span>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Column 2: Instant Dispatch Catalog */}
        <div className="col-span-12 lg:col-span-4 rounded-xl border border-slate-800 bg-slate-900/70 p-3 flex flex-col gap-2 min-h-0">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-sky-400 flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5" /> 即时群发控制台 ({activeModel})
            </span>
            <span className="text-[11px] text-slate-500">{commands.length} 条内置指令</span>
          </div>
          {/* Custom Action Number Dispatch Bar */}
          <div className="rounded-lg bg-slate-950/90 border border-sky-900/50 p-2 flex flex-col gap-1.5 shrink-0">
            <div className="text-[11px] font-semibold text-sky-300 flex items-center justify-between">
              <span className="flex items-center gap-1">
                <Zap className="w-3 h-3 text-sky-400" /> 自定义编号直发
              </span>
              <span className="text-[10px] text-slate-400 font-mono">
                CMD|{customActionType}|{customActionId}|$
              </span>
            </div>
            <div className="grid grid-cols-12 gap-1.5 text-xs">
              <div className="col-span-5 flex items-center gap-1">
                <span className="text-slate-400 text-[11px] shrink-0">编号:</span>
                <input
                  type="number"
                  min={0}
                  max={65535}
                  value={customActionId}
                  onChange={(e) => setCustomActionId(Math.max(0, parseInt(e.target.value) || 0))}
                  placeholder="如 171"
                  className="w-full rounded bg-slate-900 border border-slate-700 px-2 py-1 text-slate-100 font-mono text-xs"
                />
              </div>
              <div className="col-span-4 flex items-center gap-1">
                <span className="text-slate-400 text-[11px] shrink-0">类型:</span>
                <input
                  type="number"
                  min={0}
                  max={255}
                  value={customActionType}
                  onChange={(e) => setCustomActionType(Math.max(0, parseInt(e.target.value) || 0))}
                  className="w-full rounded bg-slate-900 border border-slate-700 px-2 py-1 text-slate-100 font-mono text-xs"
                />
              </div>
              <button
                onClick={() => handleDispatch(customActionId, customActionType, customActionTitle || `动作 #${customActionId}`)}
                className="col-span-3 rounded bg-sky-600 hover:bg-sky-500 text-white font-medium text-xs flex items-center justify-center gap-1 shadow transition"
                title={`群发 CMD|${customActionType}|${customActionId}|$ 到所有 ${activeModel}`}
              >
                <Zap className="w-3 h-3" /> 直发
              </button>
            </div>
            <input
              type="text"
              value={customActionTitle}
              onChange={(e) => setCustomActionTitle(e.target.value)}
              placeholder="动作备注名称（如：171号军体拳）"
              className="w-full rounded bg-slate-900/80 border border-slate-800 px-2 py-0.5 text-[11px] text-slate-300"
            />
          </div>

          {/* Delayed task: dispatch now, auto-play music after x seconds */}
          <div className="rounded-lg bg-slate-950/90 border border-amber-900/50 p-2 flex flex-col gap-1.5 shrink-0">
            <div className="text-[11px] font-semibold text-amber-300 flex items-center justify-between">
              <span className="flex items-center gap-1">
                <Timer className="w-3 h-3 text-amber-400" /> 延时任务 · 自动播放音乐
              </span>
              <span className="text-[10px] text-slate-400 font-mono">
                T+{delaySeconds}s → <Music2 className="w-3 h-3 inline" />
              </span>
            </div>
            <div className="grid grid-cols-12 gap-1.5 text-xs items-center">
              <label className="col-span-4 flex items-center gap-1 text-slate-400">
                延时
                <input
                  type="number"
                  min={1}
                  max={600}
                  value={delaySeconds}
                  onChange={(e) =>
                    setDelaySeconds(Math.max(1, Math.min(600, parseInt(e.target.value) || 1)))
                  }
                  className="w-full rounded bg-slate-900 border border-slate-700 px-1.5 py-1 text-slate-100 font-mono text-xs"
                />
                秒
              </label>
              <label className="col-span-5 flex items-center gap-1 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={alsoDispatch}
                  onChange={(e) => setAlsoDispatch(e.target.checked)}
                />
                同时群发当前动作
              </label>
              <button
                onClick={() => void handleSendDelayedTask()}
                disabled={!!busy}
                className="col-span-3 rounded bg-amber-600 hover:bg-amber-500 text-white font-medium text-xs flex items-center justify-center gap-1 py-1 disabled:opacity-50"
                title="发送任务后倒计时，到点自动播放音乐提示"
              >
                <Send className="w-3 h-3" /> 发任务
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <label className="flex items-center gap-1.5 text-slate-400 cursor-pointer min-w-0">
                <Music2 className="w-3 h-3 text-amber-400 shrink-0" />
                <input
                  type="file"
                  accept="audio/*"
                  onChange={handleMusicFileChange}
                  className="hidden"
                />
                <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 shrink-0">
                  {musicFile ? "更换音乐" : "上传音乐"}
                </span>
                <span
                  className="truncate max-w-[120px] text-slate-300"
                  title={musicFile?.name ?? "未选择时使用内置合成音"}
                >
                  {musicFile?.name ?? "未选（用合成音）"}
                </span>
              </label>
              {musicFile && (
                <button
                  onClick={previewMusic}
                  className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 shrink-0"
                  title="试听已上传的音乐"
                >
                  试听
                </button>
              )}
            </div>
            {countdown !== null && (
              <div className="flex items-center justify-between text-[11px] rounded bg-amber-950/40 border border-amber-800/50 px-2 py-1">
                <span className="text-amber-200 animate-pulse">
                  倒计时 {countdown}s · {scheduledLabel}
                </span>
                <button
                  onClick={cancelScheduledMusic}
                  className="text-slate-400 hover:text-rose-400"
                >
                  取消
                </button>
              </div>
            )}
          </div>

          <div className="text-[11px] font-semibold text-slate-400 flex items-center justify-between pt-1">
            <span>内置动作库速选</span>
            <span className="text-[10px] text-slate-500">{filteredCommands.length} 条</span>
          </div>
          <input
            value={cmdSearch}
            onChange={(e) => setCmdSearch(e.target.value)}
            placeholder="搜索动作名或编号..."
            className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-slate-100 shrink-0"
          />
          <div className="flex-1 overflow-y-auto grid grid-cols-2 gap-1.5 pr-1 content-start">
            {filteredCommands.map((cmd) => (
              <button
                key={cmd.id}
                onClick={() => handleDispatch(cmd.action, cmd.actionType, cmd.title)}
                className="text-left rounded-lg bg-slate-950/70 hover:bg-sky-600/20 border border-slate-800 hover:border-sky-500/60 px-2.5 py-2 text-xs transition"
              >
                <div className="font-medium text-slate-200 truncate">{cmd.title}</div>
                <div className="text-[11px] font-mono text-slate-500">
                  #{cmd.action} (type={cmd.actionType})
                </div>
              </button>
            ))}
          </div>
          {dispatchLogs.length > 0 && (
            <div className="rounded-lg bg-slate-950 border border-slate-800 p-2 max-h-28 overflow-y-auto text-[11px] font-mono space-y-0.5">
              {dispatchLogs.map((l, i) => (
                <div key={i} className={l.ok ? "text-emerald-300" : "text-rose-300"}>
                  {l.alias} ({l.ip}): {l.payload} ×{l.copiesSent}{" "}
                  {l.error ? `ERR: ${l.error}` : "OK"}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Column 3: Multi-Step Cue Timeline */}
        <div className="col-span-12 lg:col-span-4 rounded-xl border border-slate-800 bg-slate-900/70 p-3 flex flex-col gap-2 min-h-0">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-amber-400">多步 Cue 编队时间线</span>
            <button
              onClick={createNewCueProgram}
              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> 新建剧目
            </button>
          </div>

          {cuePrograms.length > 0 && (
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {cuePrograms.map((p, idx) => (
                <button
                  key={p.id}
                  onClick={() => setSelectedProgramIdx(idx)}
                  className={`px-2.5 py-1 rounded text-xs whitespace-nowrap border ${
                    idx === selectedProgramIdx
                      ? "bg-amber-600/20 border-amber-500/60 text-amber-200"
                      : "bg-slate-950 border-slate-800 text-slate-400"
                  }`}
                >
                  {p.name}
                </button>
              ))}
            </div>
          )}

          {activeProgram ? (
            <>
              <div className="flex items-center gap-2">
                <input
                  value={activeProgram.name}
                  onChange={(e) => {
                    const next = cuePrograms.map((p, i) =>
                      i === selectedProgramIdx ? { ...p, name: e.target.value } : p
                    );
                    onCueProgramsChange(next);
                  }}
                  className="flex-1 rounded bg-slate-950 border border-slate-700 px-2 py-1 text-xs text-slate-100"
                />
                <button
                  onClick={() => void savePrograms(cuePrograms)}
                  className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                  title="保存剧目"
                >
                  <Save className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={handlePlayCue}
                  disabled={!!busy}
                  className="flex items-center gap-1 px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                >
                  <Play className="w-3.5 h-3.5" /> 执行演出
                </button>
              </div>

              <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
                {activeProgram.steps.map((step, sIdx) => (
                  <div
                    key={step.id}
                    className="rounded-lg bg-slate-950/70 border border-slate-800 p-2 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <input
                        value={step.label}
                        onChange={(e) => {
                          const next = cuePrograms.map((p, i) =>
                            i === selectedProgramIdx
                              ? {
                                  ...p,
                                  steps: p.steps.map((s, si) =>
                                    si === sIdx ? { ...s, label: e.target.value } : s
                                  ),
                                }
                              : p
                          );
                          onCueProgramsChange(next);
                        }}
                        className="flex-1 rounded bg-slate-900 border border-slate-800 px-2 py-0.5 text-slate-100"
                      />
                      <button
                        onClick={() => {
                          const next = cuePrograms.map((p, i) =>
                            i === selectedProgramIdx
                              ? { ...p, steps: p.steps.filter((_, si) => si !== sIdx) }
                              : p
                          );
                          void savePrograms(next);
                        }}
                        className="text-slate-500 hover:text-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 font-mono text-[11px]">
                      <label className="text-slate-400">
                        偏移ms
                        <input
                          type="number"
                          step={100}
                          value={step.offsetMs}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value) || 0);
                            const next = cuePrograms.map((p, i) =>
                              i === selectedProgramIdx
                                ? {
                                    ...p,
                                    steps: p.steps.map((s, si) =>
                                      si === sIdx ? { ...s, offsetMs: val } : s
                                    ),
                                  }
                                : p
                            );
                            onCueProgramsChange(next);
                          }}
                          className="w-full rounded bg-slate-900 border border-slate-800 px-1.5 py-0.5 text-slate-100"
                        />
                      </label>
                      <label className="text-slate-400">
                        动作组#
                        <input
                          type="number"
                          value={step.action}
                          onChange={(e) => {
                            const val = Number(e.target.value) || 0;
                            const next = cuePrograms.map((p, i) =>
                              i === selectedProgramIdx
                                ? {
                                    ...p,
                                    steps: p.steps.map((s, si) =>
                                      si === sIdx ? { ...s, action: val } : s
                                    ),
                                  }
                                : p
                            );
                            onCueProgramsChange(next);
                          }}
                          className="w-full rounded bg-slate-900 border border-slate-800 px-1.5 py-0.5 text-slate-100"
                        />
                      </label>
                      <label className="text-slate-400">
                        分组/设备
                        <input
                          value={step.targetGroup}
                          onChange={(e) => {
                            const val = e.target.value;
                            const next = cuePrograms.map((p, i) =>
                              i === selectedProgramIdx
                                ? {
                                    ...p,
                                    steps: p.steps.map((s, si) =>
                                      si === sIdx ? { ...s, targetGroup: val } : s
                                    ),
                                  }
                                : p
                            );
                            onCueProgramsChange(next);
                          }}
                          className="w-full rounded bg-slate-900 border border-slate-800 px-1.5 py-0.5 text-slate-100"
                        />
                      </label>
                    </div>
                  </div>
                ))}
              </div>
              <button
                onClick={() => {
                  const lastOffset =
                    activeProgram.steps[activeProgram.steps.length - 1]?.offsetMs ?? 0;
                  const next = cuePrograms.map((p, i) =>
                    i === selectedProgramIdx
                      ? {
                          ...p,
                          steps: [
                            ...p.steps,
                            {
                              id: `s-${Date.now()}`,
                              label: "新动作节点",
                              offsetMs: lastOffset + 1500,
                              action: 0,
                              actionType: 1,
                              targetGroup: "ALL",
                              holdMs: 1200,
                            },
                          ],
                        }
                      : p
                  );
                  void savePrograms(next);
                }}
                className="w-full py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
              >
                + 追加 Cue 节点
              </button>
              {cueReport && (
                <div className="text-[11px] px-2 py-1 rounded bg-slate-950 border border-slate-800 text-slate-300">
                  最近演出: {cueReport.executedSteps.length} 步 ·{" "}
                  {cueReport.totalElapsedMs}ms{" "}
                  {cueReport.aborted ? "（已急停中断）" : "（已完成）"}
                </div>
              )}
            </>
          ) : (
            <div className="text-xs text-slate-500 py-8 text-center">
              点击上方「新建剧目」编排多台机器人的时间线 Cue 表演
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

