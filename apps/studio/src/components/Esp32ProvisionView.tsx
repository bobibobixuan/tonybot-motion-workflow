import React, { useEffect, useState } from "react";
import {
  Cpu,
  Download,
  Play,
  RefreshCw,
  Save,
  Square,
  Terminal,
  Trash2,
  Upload,
  Wifi,
} from "lucide-react";
import { api, isTauriRuntime } from "../lib/tauri";
import type {
  Esp32Config,
  Esp32Profile,
  RobotModel,
  SerialPortInfoDto,
  SerialProbeResult,
  SerialUploadReport,
} from "../types/studio";

interface Props {
  profiles: Esp32Profile[];
  onProfilesChange: (next: Esp32Profile[]) => void;
  onSyncRobotToFleet: (esp32Id: string, portHint: string, model: RobotModel) => void;
}

const DEFAULT_CONFIG: Esp32Config = {
  profileName: "tonybot-stage-01",
  robotModel: "Tonybot",
  wifiSsid: "hiwonder1",
  wifiPassword: "hiwonder",
  blePrefix: "tonybot",
  startupAction: 0,
  prependAction19: true,
  waitStopTimeoutMs: 50000,
  wifiConnectWaitS: 2,
};

const BAUD_RATES = [9600, 57600, 115200, 460800, 921600];

export const Esp32ProvisionView: React.FC<Props> = ({
  profiles,
  onProfilesChange,
  onSyncRobotToFleet,
}) => {
  const [ports, setPorts] = useState<SerialPortInfoDto[]>([]);
  const [selectedPort, setSelectedPort] = useState<string>("");
  const [baudRate, setBaudRate] = useState<number>(115200);
  const [config, setConfig] = useState<Esp32Config>(DEFAULT_CONFIG);
  const [scriptText, setScriptText] = useState<string>("");
  const [autoResetAfter, setAutoResetAfter] = useState<boolean>(true);
  const [remotePath, setRemotePath] = useState<string>("main.py");
  const [probe, setProbe] = useState<SerialProbeResult | null>(null);
  const [lastUpload, setLastUpload] = useState<SerialUploadReport | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [log, setLog] = useState<string>("准备就绪：连接 ESP32 USB 串口即可探针读取 MicroPython REPL。\n");

  const appendLog = (msg: string) => {
    setLog((prev) => `${prev}[${new Date().toLocaleTimeString()}] ${msg}\n`);
  };

  const refreshPorts = async () => {
    if (!isTauriRuntime()) {
      appendLog("提示：纯浏览器预览无法枚举物理串口，请在 Tauri 桌面运行时扫描。");
      return;
    }
    try {
      setBusy("扫描串口...");
      const list = await api.esp32ListPorts();
      setPorts(list);
      if (list.length > 0 && !list.some((p) => p.portName === selectedPort)) {
        const preferred = list.find((p) => p.likelyEsp32) ?? list[0];
        setSelectedPort(preferred.portName);
      }
      appendLog(`发现 ${list.length} 个串口设备。`);
    } catch (e) {
      appendLog(`扫描串口失败：${String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const regenerateScript = async (cfg: Esp32Config) => {
    if (!isTauriRuntime()) {
      const fallback = `# Preview mode (${cfg.profileName})\nWIFI_NAME = '${cfg.wifiSsid}'\nWIFI_PASSWORD = '${cfg.wifiPassword}'\nBLE_NAME = '${cfg.blePrefix}'`;
      setScriptText(fallback);
      return;
    }
    try {
      const rendered = await api.esp32RenderMainPy(cfg);
      setScriptText(rendered);
    } catch (e) {
      appendLog(`模板生成失败：${String(e)}`);
    }
  };

  useEffect(() => {
    void regenerateScript(config);
  }, [config]);

  useEffect(() => {
    void refreshPorts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleProbe = async (resetFirst: boolean) => {
    if (!selectedPort) return appendLog("请先选择一个 ESP32 串口。");
    try {
      setBusy(resetFirst ? "硬复位并同步 REPL..." : "探针检测 REPL...");
      const res = await api.esp32Probe(selectedPort, baudRate, resetFirst);
      setProbe(res);
      appendLog(
        `探针结果 (${res.portName}): REPL=${res.replReady}, platform=${res.platform ?? "?"}, UID=${res.uniqueIdHex ?? "?"}, 文件数=${res.files.length}`
      );
      if (res.transcript) appendLog(res.transcript.trim());
    } catch (e) {
      appendLog(`探针失败：${String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const handleUpload = async () => {
    if (!selectedPort) return appendLog("请先选择一个 ESP32 串口。");
    try {
      setBusy(`写入 ${remotePath} 并校验...`);
      const rep = await api.esp32UploadFile(
        selectedPort,
        baudRate,
        remotePath,
        scriptText,
        autoResetAfter
      );
      setLastUpload(rep);
      appendLog(
        `写入 ${rep.remotePath}: 本地 ${rep.bytesWritten}B, 设备 ${rep.remoteBytes}B, 校验=${rep.verifiedMatch ? "PASS" : "MISMATCH"}`
      );
    } catch (e) {
      appendLog(`写入失败：${String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const handleReadRemote = async (name: string) => {
    if (!selectedPort) return;
    try {
      setBusy(`读取 ${name}...`);
      const content = await api.esp32ReadFile(selectedPort, baudRate, name);
      setRemotePath(name);
      setScriptText(content);
      appendLog(`已从 ESP32 读取 ${name} (${content.length} 字符)。`);
    } catch (e) {
      appendLog(`读取 ${name} 失败：${String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const handleRunRemote = async (name: string) => {
    if (!selectedPort) return;
    try {
      setBusy(`执行 ${name}...`);
      const out = await api.esp32RunFile(selectedPort, baudRate, name);
      appendLog(`触发执行 ${name}:\n${out}`);
    } catch (e) {
      appendLog(`执行失败：${String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const handleDeleteRemote = async (name: string) => {
    if (!selectedPort) return;
    try {
      setBusy(`删除 ${name}...`);
      await api.esp32DeleteFile(selectedPort, baudRate, name);
      appendLog(`已删除设备文件 ${name}`);
      await handleProbe(false);
    } catch (e) {
      appendLog(`删除失败：${String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const handleStop = async () => {
    if (!selectedPort) return;
    try {
      setBusy("发送 Ctrl-C 中断...");
      const transcript = await api.esp32StopExecution(selectedPort, baudRate);
      appendLog(`已中断回到 REPL:\n${transcript.trim()}`);
    } catch (e) {
      appendLog(`中断失败：${String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const handleSaveProfile = async () => {
    try {
      const profile: Esp32Profile = {
        id: config.profileName || `esp-${Date.now()}`,
        config,
        notes: `${config.robotModel} · ${config.wifiSsid}`,
        updatedAt: new Date().toISOString(),
      };
      const updated = await api.esp32SaveProfile(profile);
      onProfilesChange(updated);
      appendLog(`已保存配网模板「${profile.id}」。`);
    } catch (e) {
      appendLog(`保存模板失败：${String(e)}`);
    }
  };

  return (
    <div className="grid grid-cols-12 gap-4 h-full">
      {/* Left Config & Hardware Controls */}
      <div className="col-span-12 lg:col-span-5 flex flex-col gap-4 overflow-y-auto pr-1">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sky-400 font-semibold">
              <Cpu className="w-4 h-4" />
              <span>模块 1 · ESP32 串口与配网写入 (替代 Python Editor)</span>
            </div>
            {busy && (
              <span className="text-xs px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 animate-pulse">
                {busy}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            ESP32 负责连接 Wi-Fi 并在 9025/9027 端口接收群控 UDP 指令，通过串口/内部总线转发动作组号到底层舵机小板（<code className="text-slate-300">.rob</code> 文件留在舵机小板，不烧录进 ESP32）。
          </p>

          {/* Port & Baud */}
          <div className="grid grid-cols-12 gap-2 items-end">
            <div className="col-span-7">
              <label className="block text-xs text-slate-400 mb-1">USB 串口</label>
              <select
                value={selectedPort}
                onChange={(e) => setSelectedPort(e.target.value)}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-2 text-sm text-slate-100"
              >
                {ports.length === 0 && <option value="">（未检测到可用串口）</option>}
                {ports.map((p) => (
                  <option key={p.portName} value={p.portName}>
                    {p.portName} {p.likelyEsp32 ? "★ ESP32/UART" : ""} {p.product ? `(${p.product})` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-span-3">
              <label className="block text-xs text-slate-400 mb-1">波特率</label>
              <select
                value={baudRate}
                onChange={(e) => setBaudRate(Number(e.target.value))}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2 py-2 text-sm text-slate-100"
              >
                {BAUD_RATES.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-span-2">
              <button
                onClick={refreshPorts}
                disabled={!!busy}
                className="w-full flex items-center justify-center rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 py-2 text-slate-200"
                title="刷新串口列表"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <button
              onClick={() => handleProbe(false)}
              disabled={!!busy}
              className="px-3 py-1.5 rounded-lg bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/40 text-sky-300 text-xs font-medium"
            >
              探针连接 (Ctrl-C)
            </button>
            <button
              onClick={() => handleProbe(true)}
              disabled={!!busy}
              className="px-3 py-1.5 rounded-lg bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-amber-300 text-xs font-medium"
            >
              DTR/RTS 硬复位探针
            </button>
            <button
              onClick={handleStop}
              disabled={!!busy}
              className="px-3 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-rose-300 text-xs font-medium flex items-center gap-1"
            >
              <Square className="w-3 h-3" /> 中断脚本
            </button>
            {probe?.uniqueIdHex && (
              <button
                onClick={() =>
                  onSyncRobotToFleet(
                    `${config.blePrefix}_${probe.uniqueIdHex!.slice(-2).toUpperCase()}`,
                    selectedPort,
                    config.robotModel
                  )
                }
                className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-medium"
              >
                导入群控台账 ({probe.uniqueIdHex.slice(-4)})
              </button>
            )}
          </div>
        </div>

        {/* Wi-Fi & Firmware Parameters */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-emerald-400 font-semibold text-sm">
              <Wifi className="w-4 h-4" />
              <span>main.py 配网参数模板（基于实机 main(1).py）</span>
            </div>
            <button
              onClick={handleSaveProfile}
              className="flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 border border-slate-700"
            >
              <Save className="w-3.5 h-3.5" /> 保存方案
            </button>
          </div>

          {profiles.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {profiles.map((p) => (
                <button
                  key={p.id}
                  onClick={() => setConfig(p.config)}
                  className="text-xs px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300"
                >
                  {p.config.profileName}
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <label className="block text-xs text-slate-400 mb-1">配置方案名</label>
              <input
                value={config.profileName}
                onChange={(e) => setConfig({ ...config, profileName: e.target.value })}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">目标机型</label>
              <select
                value={config.robotModel}
                onChange={(e) =>
                  setConfig({ ...config, robotModel: e.target.value as RobotModel })
                }
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-slate-100"
              >
                <option value="Tonybot">Tonybot（实机验证模板）</option>
                <option value="MechDog">MechDog</option>
                <option value="LeArm">LeArm</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Wi-Fi SSID</label>
              <input
                value={config.wifiSsid}
                onChange={(e) => setConfig({ ...config, wifiSsid: e.target.value })}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Wi-Fi 密码</label>
              <input
                value={config.wifiPassword}
                onChange={(e) => setConfig({ ...config, wifiPassword: e.target.value })}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">设备 ID / 蓝牙前缀</label>
              <input
                value={config.blePrefix}
                onChange={(e) => setConfig({ ...config, blePrefix: e.target.value })}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">上电初始动作组 (留空跳过)</label>
              <input
                type="number"
                value={config.startupAction ?? ""}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    startupAction: e.target.value === "" ? null : Number(e.target.value),
                  })
                }
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-slate-100"
              />
            </div>
          </div>

          <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-800">
            <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={config.prependAction19}
                onChange={(e) => setConfig({ ...config, prependAction19: e.target.checked })}
                className="rounded border-slate-700 bg-slate-950"
              />
              <span>兼容原版起手（执行动作前先 runActionGroup(19, 1)）</span>
            </label>
          </div>
        </div>

        {/* ESP32 Remote File List */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>ESP32 内部文件列表 {probe?.platform ? `(${probe.platform})` : ""}</span>
            <span>{probe ? `${probe.files.length} 个文件` : "未探针"}</span>
          </div>
          {probe && probe.files.length > 0 ? (
            <div className="divide-y divide-slate-800 max-h-40 overflow-y-auto">
              {probe.files.map((fname) => (
                <div key={fname} className="flex items-center justify-between py-1.5 text-xs">
                  <span className="font-mono text-slate-200">{fname}</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => handleReadRemote(fname)}
                      className="p-1 rounded hover:bg-slate-800 text-sky-400"
                      title="读取到编辑器"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleRunRemote(fname)}
                      className="p-1 rounded hover:bg-slate-800 text-emerald-400"
                      title="在 ESP32 上运行"
                    >
                      <Play className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleDeleteRemote(fname)}
                      className="p-1 rounded hover:bg-slate-800 text-rose-400"
                      title="删除文件"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-xs text-slate-500 py-2">点击「探针连接」刷新 ESP32 文件目录</div>
          )}
        </div>
      </div>

      {/* Right Code Preview & Serial Transcript */}
      <div className="col-span-12 lg:col-span-7 flex flex-col gap-3 min-h-0">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 flex flex-col flex-1 min-h-[340px]">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-400">目标文件名:</span>
              <input
                value={remotePath}
                onChange={(e) => setRemotePath(e.target.value)}
                className="w-36 rounded bg-slate-950 border border-slate-700 px-2 py-1 text-xs font-mono text-slate-100"
              />
              <label className="flex items-center gap-1.5 text-xs text-slate-300 ml-2">
                <input
                  type="checkbox"
                  checked={autoResetAfter}
                  onChange={(e) => setAutoResetAfter(e.target.checked)}
                />
                <span>写入校验后重启 ESP32</span>
              </label>
            </div>
            <button
              onClick={handleUpload}
              disabled={!!busy}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow-sm"
            >
              <Upload className="w-3.5 h-3.5" /> 写入并校验 ({scriptText.length} chars)
            </button>
          </div>
          <textarea
            value={scriptText}
            onChange={(e) => setScriptText(e.target.value)}
            spellCheck={false}
            className="flex-1 w-full rounded-lg bg-slate-950 border border-slate-800 p-3 font-mono text-xs text-emerald-200 leading-relaxed resize-none focus:outline-none focus:border-sky-500"
          />
          {lastUpload && (
            <div
              className={`mt-2 text-xs px-3 py-1.5 rounded-lg border ${
                lastUpload.verifiedMatch
                  ? "bg-emerald-950/50 border-emerald-700/60 text-emerald-300"
                  : "bg-rose-950/50 border-rose-700/60 text-rose-300"
              }`}
            >
              最近写入：{lastUpload.remotePath} · 本地 {lastUpload.bytesWritten} B / 芯片实测{" "}
              {lastUpload.remoteBytes} B · {lastUpload.verifiedMatch ? "字节一致" : "校验失败"}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-950 p-3 h-44 flex flex-col">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span className="flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5" /> 串口 REPL 日志
            </span>
            <button
              onClick={() => setLog("")}
              className="text-slate-500 hover:text-slate-300 text-xs"
            >
              清空
            </button>
          </div>
          <pre className="flex-1 overflow-y-auto font-mono text-xs text-slate-300 whitespace-pre-wrap">
            {log}
          </pre>
        </div>
      </div>
    </div>
  );
};

