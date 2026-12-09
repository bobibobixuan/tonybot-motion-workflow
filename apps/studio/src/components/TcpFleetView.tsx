import React, { useEffect, useState } from "react";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  OctagonAlert,
  Play,
  Plus,
  Radio,
  Save,
  Search,
  Send,
  Trash2,
  Wifi,
} from "lucide-react";
import { api, isTauriRuntime } from "../lib/tauri";
import type {
  DeviceRosterItem,
  OfficialActionIndex,
  TcpCueProgram,
  TcpCueStep,
  TcpActionReport,
  TcpDispatchResult,
  TcpRunReport,
} from "../types/studio";

const STAND = [500, 387, 500, 593, 500, 575, 800, 724, 500, 612, 500, 406, 500, 425, 200, 275];

interface Props {
  roster: DeviceRosterItem[];
  onRosterChange: (next: DeviceRosterItem[]) => void;
  officialIndex: OfficialActionIndex;
}

const SAMPLE_CUE: TcpCueProgram = {
  id: "tcp-demo",
  name: "TCP 同步演示",
  steps: [
    {
      id: "s1",
      label: "立正",
      offsetMs: 0,
      targetGroup: "ALL",
      pose: STAND,
      durationMs: 800,
    },
    {
      id: "s2",
      label: "手臂摆动",
      offsetMs: 1000,
      targetGroup: "ALL",
      pose: [500, 387, 500, 593, 500, 575, 800, 780, 500, 612, 500, 406, 500, 425, 200, 220],
      durationMs: 500,
    },
    {
      id: "s3",
      label: "回正",
      offsetMs: 2000,
      targetGroup: "ALL",
      pose: STAND,
      durationMs: 800,
    },
  ],
};

export const TcpFleetView: React.FC<Props> = ({ roster, onRosterChange, officialIndex }) => {
  const enabled = roster.filter((r) => r.enabled);
  const [selected, setSelected] = useState<string[]>(enabled.map((r) => r.uid));
  const [poseText, setPoseText] = useState<string>(JSON.stringify(STAND));
  const [duration, setDuration] = useState<number>(500);
  const [results, setResults] = useState<TcpDispatchResult[]>([]);
  const [actionReports, setActionReports] = useState<TcpActionReport[]>([]);
  const [report, setReport] = useState<TcpRunReport | null>(null);
  const [macs, setMacs] = useState<Record<string, string>>({});
  const [online, setOnline] = useState<Record<string, boolean>>({});
  const [rtt, setRtt] = useState<Record<string, number>>({});
  const [lastCheck, setLastCheck] = useState<number>(0);
  const [cue, setCue] = useState<TcpCueProgram>(() => {
    try {
      const saved = localStorage.getItem("hw-tcp-cue");
      return saved ? JSON.parse(saved) : SAMPLE_CUE;
    } catch {
      return SAMPLE_CUE;
    }
  });
  const [actionSearch, setActionSearch] = useState<string>("");
  const [newRobot, setNewRobot] = useState({ alias: "", ip: "", group: "ALL" });

  const saveRoster = async (next: DeviceRosterItem[]) => {
    onRosterChange(next);
    if (isTauriRuntime()) {
      try {
        await api.fleetSaveRoster(next);
      } catch (e) {
        setMsg(`保存台账失败：${String(e)}`);
      }
    }
  };

  const saveCue = (next: TcpCueProgram) => {
    setCue(next);
    try {
      localStorage.setItem("hw-tcp-cue", JSON.stringify(next));
    } catch {
      /* localStorage unavailable */
    }
  };

  const updateRobot = (uid: string, patch: Partial<DeviceRosterItem>) =>
    saveRoster(roster.map((r) => (r.uid === uid ? { ...r, ...patch } : r)));

  const addRobot = () => {
    if (!newRobot.alias.trim() || !newRobot.ip.trim()) return;
    void saveRoster([
      ...roster,
      {
        uid: `dev-${Date.now()}`,
        alias: newRobot.alias.trim(),
        ip: newRobot.ip.trim(),
        model: "Tonybot",
        esp32Id: null,
        serialPortHint: null,
        groupTag: newRobot.group.trim() || "ALL",
        enabled: true,
        lastCalibration: null,
        updatedAt: new Date().toISOString(),
      },
    ]);
    setNewRobot({ alias: "", ip: "", group: "ALL" });
  };

  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string>("");
  useEffect(() => {
    const valid = enabled.map((r) => r.uid);
    setSelected((prev) => {
      const kept = prev.filter((uid) => valid.includes(uid));
      return kept.length ? kept : valid;
    });
  }, [roster]);
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    const check = async () => {
      await Promise.all(
        enabled.map(async (r) => {
          let ok = false;
          const t0 = performance.now();
          try {
            ok = (await api.fleetTcpStatus(r.ip)) !== null;
          } catch {
            ok = false;
          }
          const ms = Math.round(performance.now() - t0);
          // Update each robot independently so one offline unit cannot make
          // all the others appear offline while we wait for the slowest.
          if (active) {
            setOnline((prev) => ({ ...prev, [r.uid]: ok }));
            setRtt((prev) => ({ ...prev, [r.uid]: ok ? ms : -1 }));
          }
        })
      );
      if (active) setLastCheck(Date.now());
    };
    void check();
    const timer = setInterval(check, 2500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [roster]);

  const [actionGroup, setActionGroup] = useState<number>(0);
  const [repeat, setRepeat] = useState<number>(1);

  const targets = (): [string, string][] =>
    enabled
      .filter((r) => selected.includes(r.uid))
      .map((r) => [r.ip, r.alias]);

  const requireBackend = (): boolean => {
    if (!isTauriRuntime()) {
      setMsg("请在 Tauri 桌面应用中操作原生命令");
      return false;
    }
    if (targets().length === 0) {
      setMsg("请至少选择一台机器人");
      return false;
    }
    return true;
  };

  const handlePing = async () => {
    if (!requireBackend()) return;
    setBusy("握手探测中...");
    try {
      const next: Record<string, string> = {};
      const failed: string[] = [];
      for (const r of enabled.filter((x) => selected.includes(x.uid))) {
        try {
          next[r.alias] = await api.fleetTcpPing(r.ip);
        } catch {
          failed.push(r.alias);
        }
      }
      setMacs(next);
      setMsg(`握手成功 ${Object.keys(next).length} 台${failed.length ? `；失败 ${failed.join(",")}` : ""}`);
    } catch (e) {
      setMsg(`握手失败：${String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const handleDiscover = async () => {
    if (!isTauriRuntime()) return;
    setBusy("UDP 发现中...");
    try {
      const found = await api.fleetTcpDiscover(1800, roster.map((r) => r.ip));
      const byMac = new Map(found.map((d) => [d.mac.toUpperCase(), d.ip]));
      let changed = 0;
      const next = roster.map((r) => {
        const mac = (r.esp32Id || "").toUpperCase();
        const ip = byMac.get(mac);
        if (ip && ip !== r.ip) {
          changed++;
          return { ...r, ip };
        }
        return r;
      });
      if (changed) {
        await saveRoster(next);
      }
      setMsg(found.length
        ? `发现 ${found.length} 台：${found.map((d) => `${d.mac.slice(-4)}@${d.ip}`).join(", ")}；更新 ${changed} 个 IP`
        : "未发现在线机器人（确认已上电且连同一 WiFi）");
    } catch (e) {
      setMsg(`发现失败：${String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const handleSend = async () => {
    if (!requireBackend()) return;
    try {
      const pose = JSON.parse(poseText) as number[];
      if (!Array.isArray(pose) || pose.length !== 16) {
        setMsg("姿态必须是 16 个 0-1000 的整数");
        return;
      }
      setBusy("下发姿态中...");
      setResults(await api.fleetTcpSendPose(targets(), pose, duration));
      setMsg("姿态已下发，等待 ACK 完成");
    } catch (e) {
      setMsg(`下发失败：${String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const handlePlay = async () => {
    if (!requireBackend()) return;
    if (!cue.steps.length) {
      setMsg("cue 必须包含至少一个步骤");
      return;
    }
    const rosterTuples = enabled
      .filter((r) => selected.includes(r.uid))
      .map((r) => [r.ip, r.alias, r.groupTag] as [string, string, string]);
    setBusy(`时间线播放中：${cue.name}（${cue.steps.length} 步）...`);
    try {
      setReport(await api.fleetTcpPlayCue(cue, rosterTuples));
      setMsg(`cue「${cue.name}」播放完成`);
    } catch (e) {
      setMsg(`播放失败：${String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const updateStep = (idx: number, patch: Partial<TcpCueStep>) =>
    saveCue({ ...cue, steps: cue.steps.map((s, i) => (i === idx ? { ...s, ...patch } : s)) });

  const addStep = () =>
    saveCue({
      ...cue,
      steps: [
        ...cue.steps,
        {
          id: `s${Date.now()}`,
          label: `步骤 ${cue.steps.length + 1}`,
          offsetMs: cue.steps.length * 1200,
          targetGroup: "ALL",
          pose: [...STAND],
          durationMs: 500,
          actionGroup: 0,
          repeat: 1,
        },
      ],
    });

  const removeStep = (idx: number) =>
    saveCue({ ...cue, steps: cue.steps.filter((_, i) => i !== idx) });

  const moveStep = (idx: number, dir: -1 | 1) => {
    const next = [...cue.steps];
    const j = idx + dir;
    if (j < 0 || j >= next.length) return;
    [next[idx], next[j]] = [next[j], next[idx]];
    saveCue({ ...cue, steps: next });
  };

  const handleAbort = async () => {
    if (!isTauriRuntime()) return;
    try {
      await api.fleetAbortCue();
      setMsg("已触发急停（全员回立正）");
    } catch (e) {
      setMsg(`急停失败：${String(e)}`);
    }
  };

  const handleEstop = async () => {
    if (!requireBackend()) return;
    try {
      setResults(await api.fleetTcpEmergencyStop(targets()));
      setMsg("全员急停已下发");
    } catch (e) {
      setMsg(`急停失败：${String(e)}`);
    }
  };

  const handlePlayStored = async () => {
    if (!requireBackend()) return;
    try {
      const tgt = targets();
      setBusy(`播放板载动作组 #${actionGroup} × ${repeat} → ${tgt.length} 台，正在确认执行...`);
      const res = await api.fleetTcpRunActionProbed(tgt, actionGroup, repeat, 12000);
      setActionReports(res);
      const confirmed = res.filter((r) => r.ackOk && r.motionDetected).length;
      setMsg(`组 #${actionGroup} × ${repeat} → ${tgt.map((t) => t[1]).join(",")} | 执行确认 ${confirmed}/${res.length} | 最大Δ ${Math.max(0, ...res.map((r) => r.maxDelta)).toFixed(1)}°`);
    } catch (e) {
      setMsg(`动作组下发失败：${String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const handleStopStored = async () => {
    if (!requireBackend()) return;
    try {
      setResults(await api.fleetTcpStopAction(targets()));
      setMsg("已下发停止动作组");
    } catch (e) {
      setMsg(`停止失败：${String(e)}`);
    }
  };

  return (
    <div className="h-full overflow-auto grid grid-cols-2 gap-3 text-slate-200">
      <div className="space-y-3">
        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
          <h2 className="text-sm font-semibold flex items-center gap-2 mb-2">
            <Wifi className="w-4 h-4 text-emerald-400" /> TCP 实时机群（端口 9028）
            {lastCheck > 0 && (
              <span className="ml-auto text-xs text-slate-500">
                在线 {Object.values(online).filter(Boolean).length}/{enabled.length} · 检测于 {new Date(lastCheck).toLocaleTimeString()}
              </span>
            )}
          </h2>
          {enabled.length === 0 ? (
            <p className="text-xs text-slate-500">台账中没有启用的机器人，请先在群控调度中添加。</p>
          ) : (
            <div className="space-y-1">
              {enabled.map((r) => (
                <div key={r.uid} className="flex items-center gap-2 text-xs p-1.5 rounded hover:bg-slate-800/60">
                  <input
                    type="checkbox"
                    checked={selected.includes(r.uid)}
                    onChange={() =>
                      setSelected((prev) =>
                        prev.includes(r.uid) ? prev.filter((x) => x !== r.uid) : [...prev, r.uid]
                      )
                    }
                  />
                  <input value={r.alias} onChange={(e) => updateRobot(r.uid, { alias: e.target.value })} className="w-20 bg-slate-950 border border-slate-800 rounded px-1" />
                  <input value={r.ip} onChange={(e) => updateRobot(r.uid, { ip: e.target.value })} className="w-28 bg-slate-950 border border-slate-800 rounded px-1" />
                  <input value={r.groupTag} onChange={(e) => updateRobot(r.uid, { groupTag: e.target.value })} className="w-16 bg-slate-950 border border-slate-800 rounded px-1" title="分组" />
                  <span className={online[r.uid] === false ? "text-red-400" : "text-emerald-400"}>
                    {online[r.uid] === false ? "● 离线" : "● 在线"}
                  </span>
                  {rtt[r.uid] >= 0 && <span className="text-slate-500">{rtt[r.uid]}ms</span>}
                  {macs[r.alias] && <span className="text-emerald-400">MAC {macs[r.alias]}</span>}
                  <button onClick={() => saveRoster(roster.filter((x) => x.uid !== r.uid))} className="ml-auto text-red-400 hover:text-red-300" title="删除">
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="flex items-center gap-2 mt-2">
            <input placeholder="别名" value={newRobot.alias} onChange={(e) => setNewRobot({ ...newRobot, alias: e.target.value })} className="w-20 rounded bg-slate-950 border border-slate-800 px-1 py-1 text-xs" />
            <input placeholder="IP" value={newRobot.ip} onChange={(e) => setNewRobot({ ...newRobot, ip: e.target.value })} className="w-28 rounded bg-slate-950 border border-slate-800 px-1 py-1 text-xs" />
            <input placeholder="分组" value={newRobot.group} onChange={(e) => setNewRobot({ ...newRobot, group: e.target.value })} className="w-16 rounded bg-slate-950 border border-slate-800 px-1 py-1 text-xs" />
            <button onClick={addRobot} className="px-2 py-1 rounded bg-emerald-800 hover:bg-emerald-700 text-xs flex items-center gap-1">
              <Plus className="w-3 h-3" /> 添加
            </button>
          </div>
          <div className="flex gap-2 mt-2">
            <button onClick={handlePing} className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs flex items-center gap-1">
              <Radio className="w-3.5 h-3.5" /> 握手探测
            </button>
            <button onClick={handleDiscover} className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs">
              重新发现 IP
            </button>
            <button onClick={handleEstop} className="px-3 py-1.5 rounded bg-red-900/70 hover:bg-red-800 text-xs flex items-center gap-1">
              <OctagonAlert className="w-3.5 h-3.5" /> 全员急停
            </button>
          </div>
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
          <h2 className="text-sm font-semibold mb-2">单帧姿态下发</h2>
          <textarea
            className="w-full h-24 rounded bg-slate-950 border border-slate-800 p-2 text-xs font-mono"
            value={poseText}
            onChange={(e) => setPoseText(e.target.value)}
            spellCheck={false}
          />
          <div className="flex items-center gap-2 mt-2">
            <label className="text-xs text-slate-400">时长(ms)</label>
            <input
              type="number"
              min={20}
              max={30000}
              value={duration}
              onChange={(e) => setDuration(Number(e.target.value))}
              className="w-24 rounded bg-slate-950 border border-slate-800 p-1 text-xs"
            />
            <button onClick={handleSend} className="px-3 py-1.5 rounded bg-emerald-700 hover:bg-emerald-600 text-xs flex items-center gap-1">
              <Send className="w-3.5 h-3.5" /> 下发并等 ACK
            </button>
          </div>
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
          <h2 className="text-sm font-semibold mb-2">动作播放（板载 Flash 动作组）</h2>
          <p className="text-xs text-slate-500 mb-2">
            动作存在 MM32 舵机板的 Flash 里。这里只发组号，板子自己播放整段，不需要逐帧下发。
          </p>
          <div className="flex items-center gap-2">
            <label className="text-xs text-slate-400">动作组 #</label>
            <input
              type="number"
              min={0}
              max={230}
              value={actionGroup}
              onChange={(e) => setActionGroup(Number(e.target.value))}
              className="w-20 rounded bg-slate-950 border border-slate-800 p-1 text-xs"
            />
            <label className="text-xs text-slate-400">次数</label>
            <input
              type="number"
              min={1}
              max={255}
              value={repeat}
              onChange={(e) => setRepeat(Number(e.target.value))}
              className="w-16 rounded bg-slate-950 border border-slate-800 p-1 text-xs"
            />
          </div>
          <div className="flex gap-2 mt-2">
            <button onClick={handlePlayStored} className="px-3 py-1.5 rounded bg-sky-700 hover:bg-sky-600 text-xs flex items-center gap-1">
              <Play className="w-3.5 h-3.5" /> 播放动作组
            </button>
            <button onClick={handleStopStored} className="px-3 py-1.5 rounded bg-amber-800 hover:bg-amber-700 text-xs">
              停止动作
            </button>
          </div>
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
          <h2 className="text-sm font-semibold mb-2 flex items-center gap-2">
            <Search className="w-4 h-4 text-slate-400" /> 官方动作库（{officialIndex.total}）
          </h2>
          <input
            value={actionSearch}
            onChange={(e) => setActionSearch(e.target.value)}
            placeholder="搜索动作名 / 编号"
            className="w-full rounded bg-slate-950 border border-slate-800 px-2 py-1 text-xs mb-2"
          />
          <div className="max-h-44 overflow-auto space-y-1">
            {officialIndex.actions
              .filter((a) => {
                const q = actionSearch.trim().toLowerCase();
                return !q || a.name.toLowerCase().includes(q) || String(a.id).includes(q);
              })
              .slice(0, 40)
              .map((a) => (
                <div key={a.id} className="flex items-center gap-2 text-xs p-1 rounded hover:bg-slate-800/60">
                  <span className="w-10 text-slate-500">#{a.id}</span>
                  <span className="truncate">{a.name}</span>
                  <span className="ml-auto text-slate-500">{a.frame_count}帧/{a.total_duration}ms</span>
                  <button onClick={() => setActionGroup(a.id)} className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700">选用</button>
                  <button
                    onClick={() =>
                      saveCue({
                        ...cue,
                        steps: [
                          ...cue.steps,
                          {
                            id: `s${Date.now()}`,
                            label: a.name,
                            offsetMs: cue.steps.length * 1200,
                            targetGroup: "ALL",
                            pose: [...STAND],
                            durationMs: 500,
                            actionGroup: a.id,
                            repeat: 1,
                          },
                        ],
                      })
                    }
                    className="px-2 py-0.5 rounded bg-sky-800 hover:bg-sky-700"
                  >
                    加入cue
                  </button>
                </div>
              ))}
          </div>
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
          <div className="flex items-center gap-2 mb-2">
            <h2 className="text-sm font-semibold">Cue 时间线（可视化）</h2>
            <input
              value={cue.name}
              onChange={(e) => saveCue({ ...cue, name: e.target.value })}
              className="ml-2 rounded bg-slate-950 border border-slate-800 px-2 py-1 text-xs"
            />
            <button onClick={addStep} className="ml-auto px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs flex items-center gap-1">
              <Plus className="w-3.5 h-3.5" /> 步骤
            </button>
            <button
              onClick={() => {
                const blob = new Blob([JSON.stringify(cue, null, 2)], { type: "application/json" });
                const a = document.createElement("a");
                a.href = URL.createObjectURL(blob);
                a.download = `${cue.name || "cue"}.json`;
                a.click();
                URL.revokeObjectURL(a.href);
              }}
              className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs flex items-center gap-1"
            >
              <Save className="w-3.5 h-3.5" /> 导出
            </button>
            <button
              onClick={() => {
                const input = document.createElement("input");
                input.type = "file";
                input.accept = ".json";
                input.onchange = async () => {
                  const file = input.files?.[0];
                  if (!file) return;
                  try {
                    saveCue(JSON.parse(await file.text()) as TcpCueProgram);
                    setMsg("cue 已导入");
                  } catch (e) {
                    setMsg(`导入失败：${String(e)}`);
                  }
                };
                input.click();
              }}
              className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs"
            >
              导入
            </button>
          </div>
          <div className="max-h-72 overflow-auto">
            <table className="w-full text-xs">
              <thead className="text-slate-500 sticky top-0 bg-slate-900">
                <tr>
                  <th className="text-left">标签</th><th>目标</th><th>类型</th><th>动作组</th>
                  <th>偏移ms</th><th>时长ms</th><th>次数</th><th>操作</th>
                </tr>
              </thead>
              <tbody>
                {cue.steps.map((step, idx) => (
                  <tr key={step.id} className="border-t border-slate-800">
                    <td>
                      <input value={step.label} onChange={(e) => updateStep(idx, { label: e.target.value })} className="w-20 bg-slate-950 border border-slate-800 rounded px-1" />
                    </td>
                    <td>
                      <select value={step.targetGroup} onChange={(e) => updateStep(idx, { targetGroup: e.target.value })} className="bg-slate-950 border border-slate-800 rounded px-1">
                        <option value="ALL">ALL</option>
                        {Array.from(new Set(roster.map((r) => r.groupTag))).map((g) => <option key={g} value={g}>{g}</option>)}
                        {roster.map((r) => <option key={r.uid} value={r.alias}>{r.alias}</option>)}
                      </select>
                    </td>
                    <td>
                      <select
                        value={step.actionGroup != null ? "action" : "pose"}
                        onChange={(e) => updateStep(idx, e.target.value === "action" ? { actionGroup: 0 } : { actionGroup: null })}
                        className="bg-slate-950 border border-slate-800 rounded px-1"
                      >
                        <option value="action">动作组</option>
                        <option value="pose">姿态</option>
                      </select>
                    </td>
                    <td>
                      <input
                        type="number"
                        disabled={step.actionGroup == null}
                        value={step.actionGroup ?? 0}
                        onChange={(e) => updateStep(idx, { actionGroup: Number(e.target.value) })}
                        className="w-12 bg-slate-950 border border-slate-800 rounded px-1 disabled:opacity-40"
                      />
                    </td>
                    <td>
                      <input type="number" value={step.offsetMs} onChange={(e) => updateStep(idx, { offsetMs: Number(e.target.value) })} className="w-16 bg-slate-950 border border-slate-800 rounded px-1" />
                    </td>
                    <td>
                      <input type="number" value={step.durationMs} onChange={(e) => updateStep(idx, { durationMs: Number(e.target.value) })} className="w-14 bg-slate-950 border border-slate-800 rounded px-1" />
                    </td>
                    <td>
                      <input type="number" min={1} value={step.repeat ?? 1} onChange={(e) => updateStep(idx, { repeat: Number(e.target.value) })} className="w-10 bg-slate-950 border border-slate-800 rounded px-1" />
                    </td>
                    <td className="whitespace-nowrap">
                      <button onClick={() => moveStep(idx, -1)} className="px-1 text-slate-400 hover:text-white"><ArrowUp className="w-3 h-3 inline" /></button>
                      <button onClick={() => moveStep(idx, 1)} className="px-1 text-slate-400 hover:text-white"><ArrowDown className="w-3 h-3 inline" /></button>
                      <button onClick={() => removeStep(idx)} className="px-1 text-red-400 hover:text-red-300"><Trash2 className="w-3 h-3 inline" /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-500 mt-2">自动保存到本地浏览器。姿态类型使用下方的 16 路姿态 JSON。</p>
          <div className="flex gap-2 mt-2">
            <button onClick={handlePlay} className="px-3 py-1.5 rounded bg-sky-700 hover:bg-sky-600 text-xs flex items-center gap-1">
              <Play className="w-3.5 h-3.5" /> 播放时间线
            </button>
            <button onClick={handleAbort} className="px-3 py-1.5 rounded bg-amber-800 hover:bg-amber-700 text-xs">
              中止并急停
            </button>
          </div>
        </section>
      </div>

      <div className="space-y-3">
        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
          <h2 className="text-sm font-semibold flex items-center gap-2 mb-2">
            <Activity className="w-4 h-4 text-sky-400" /> 执行状态
          </h2>
          {busy && <p className="text-xs text-amber-300 mb-2">{busy}</p>}
          {msg && <p className="text-xs text-slate-400 mb-2">{msg}</p>}
          {results.length > 0 && (
            <table className="w-full text-xs">
              <thead className="text-slate-500">
                <tr><th className="text-left">机器人</th><th>ACK</th><th>status</th><th>pitch</th><th>roll</th></tr>
              </thead>
              <tbody>
                {results.map((r, i) => (
                  <tr key={i} className="border-t border-slate-800">
                    <td className="py-1">{r.alias} <span className="text-slate-500">{r.ip}</span></td>
                    <td className="text-center">{r.ok ? <span className="text-emerald-400">OK</span> : <span className="text-red-400">FAIL</span>}</td>
                    <td className="text-center">{r.status}</td>
                    <td className="text-center">{r.pitch.toFixed(1)}</td>
                    <td className="text-center">{r.roll.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {actionReports.length > 0 && (
            <table className="w-full text-xs mt-3">
              <thead className="text-slate-500">
                <tr><th className="text-left">机器人</th><th>ACK</th><th>运动确认</th><th>最大Δ</th><th>采样</th></tr>
              </thead>
              <tbody>
                {actionReports.map((r, i) => (
                  <tr key={i} className="border-t border-slate-800">
                    <td className="py-1">{r.alias}</td>
                    <td className="text-center">{r.ackOk ? <span className="text-emerald-400">OK</span> : <span className="text-red-400">FAIL</span>}</td>
                    <td className="text-center">{r.motionDetected ? <span className="text-emerald-400">是</span> : <span className="text-red-400">否</span>}</td>
                    <td className="text-center">{r.maxDelta.toFixed(1)}°</td>
                    <td className="text-center">{r.samples}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {report && (
            <div className="mt-3 text-xs text-slate-400">
              <p>cue: {report.programName} · 步数 {report.steps.length} · 耗时 {report.totalElapsedMs}ms · {report.aborted ? "已中止" : "完成"}</p>
              {report.steps.map((s) => (
                <p key={s.stepId} className="mt-1">
                  {s.label} @ {s.offsetMs}ms — {s.dispatches.filter((d) => d.ok).length}/{s.dispatches.length} ACK
                </p>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

export default TcpFleetView;
