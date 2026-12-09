import React, { useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  Download,
  Eye,
  EyeOff,
  Play,
  RefreshCw,
  Save,
  Square,
  Star,
  Terminal,
  Trash2,
  Upload,
  Wifi,
  X,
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
const ROBOT_MODELS: RobotModel[] = ["Tonybot", "MechDog", "LeArm"];

const IosSwitch: React.FC<{ checked: boolean; onChange: (next: boolean) => void }> = ({
  checked,
  onChange,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full border transition-colors ${
      checked
        ? "border-transparent bg-[var(--accent)]"
        : "border-[var(--line)] bg-[var(--fill)]"
    }`}
  >
    <span
      className={`h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
        checked ? "translate-x-[19px]" : "translate-x-[3px]"
      }`}
    />
  </button>
);

const Field: React.FC<{
  label: string;
  hint?: string;
  children: React.ReactNode;
}> = ({ label, hint, children }) => (
  <div className="space-y-1.5">
    <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
      <span>{label}</span>
      {hint && <span className="text-[var(--tertiary)]">{hint}</span>}
    </div>
    {children}
  </div>
);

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
  const [scriptDirty, setScriptDirty] = useState<boolean>(false);
  const [showWifiPwd, setShowWifiPwd] = useState<boolean>(false);
  const [autoResetAfter, setAutoResetAfter] = useState<boolean>(true);
  const [remotePath, setRemotePath] = useState<string>("main.py");
  const [probe, setProbe] = useState<SerialProbeResult | null>(null);
  const [lastUpload, setLastUpload] = useState<SerialUploadReport | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [logCollapsed, setLogCollapsed] = useState<boolean>(false);
  const [log, setLog] = useState<string>(
    "准备就绪：连接 ESP32 USB 串口即可探针读取 MicroPython REPL。\n"
  );
  const initScannedRef = React.useRef<boolean>(false);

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

  const regenerateScript = async (cfg: Esp32Config, force = false) => {
    if (!force && scriptDirty) return;
    if (!isTauriRuntime()) {
      const fallback = [
        `# Hiwonder Studio · MicroPython main.py (${cfg.profileName})`,
        `# Model: ${cfg.robotModel} · UDP 9025/9027`,
        `WIFI_NAME = '${cfg.wifiSsid}'`,
        `WIFI_PASSWORD = '${cfg.wifiPassword}'`,
        `BLE_NAME = '${cfg.blePrefix}'`,
        `STARTUP_ACTION = ${cfg.startupAction === null ? "None" : cfg.startupAction}`,
        `PREPEND_ACTION_19 = ${cfg.prependAction19 ? "True" : "False"}`,
        `WIFI_CONNECT_WAIT_S = ${cfg.wifiConnectWaitS}`,
        `WAIT_STOP_TIMEOUT_MS = ${cfg.waitStopTimeoutMs}`,
      ].join("\n");
      setScriptText(fallback);
      if (force) setScriptDirty(false);
      return;
    }
    try {
      const rendered = await api.esp32RenderMainPy(cfg);
      setScriptText(rendered);
      if (force) setScriptDirty(false);
    } catch (e) {
      appendLog(`模板生成失败：${String(e)}`);
    }
  };

  useEffect(() => {
    void regenerateScript(config, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config]);

  useEffect(() => {
    if (initScannedRef.current) return;
    initScannedRef.current = true;
    void refreshPorts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleProbe = async (resetFirst: boolean) => {
    if (!isTauriRuntime()) {
      setPorts([
        {
          portName: "COM5",
          portType: "USB",
          vid: 0x1a86,
          pid: 0x7523,
          manufacturer: "wch.cn",
          product: "CP2102 (演示)",
          serialNumber: "TB-ESP32-DEMO",
          likelyEsp32: true,
        },
      ]);
      setSelectedPort("COM5");
      setProbe({
        portName: "COM5",
        baudRate,
        replReady: true,
        platform: "esp32",
        uniqueIdHex: "246f28a9c410",
        files: ["boot.py", "main.py", "wifi_cfg.json"],
        transcript: "MicroPython v1.23.0 on ESP32 (Web Preview Demo)\r\n>>>",
      });
      appendLog("[预览演练] 已载入演示 ESP32 探针结果（COM5 · UID 246f28a9c410）。");
      return;
    }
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
    if (!window.confirm(`确定要从 ESP32 板载闪存永久删除「${name}」吗？${name === "boot.py" || name === "main.py" ? "\n警告：删除核心启动脚本可能影响开机自启。" : ""}`)) {
      return;
    }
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
    const profile: Esp32Profile = {
      id: config.profileName.trim() || `esp-${Date.now()}`,
      config: { ...config, profileName: config.profileName.trim() || `esp-${Date.now()}` },
      notes: `${config.robotModel} · ${config.wifiSsid}`,
      updatedAt: new Date().toISOString(),
    };
    if (!isTauriRuntime()) {
      const updated = [...profiles.filter((p) => p.id !== profile.id), profile];
      onProfilesChange(updated);
      appendLog(`[预览演练] 已在当前会话保存配网模板「${profile.id}」。`);
      return;
    }
    try {
      const updated = await api.esp32SaveProfile(profile);
      onProfilesChange(updated);
      appendLog(`已保存配网模板「${profile.id}」。`);
    } catch (e) {
      appendLog(`保存模板失败：${String(e)}`);
    }
  };

  const handleDeleteProfile = async (id: string) => {
    if (!isTauriRuntime()) {
      onProfilesChange(profiles.filter((p) => p.id !== id));
      appendLog(`[预览演练] 已移除配网模板「${id}」。`);
      return;
    }
    try {
      const updated = await api.esp32DeleteProfile(id);
      onProfilesChange(updated);
      appendLog(`已删除配网模板「${id}」。`);
    } catch (e) {
      appendLog(`删除模板失败：${String(e)}`);
    }
  };

  const selectedPortInfo = ports.find((p) => p.portName === selectedPort) ?? null;
  const syncEsp32Id = probe?.uniqueIdHex
    ? `${config.blePrefix}_${probe.uniqueIdHex.slice(-2).toUpperCase()}`
    : "";

  return (
    <div className="h-full w-full p-3 grid grid-cols-1 lg:grid-cols-[420px_minmax(0,1fr)] gap-3 overflow-hidden">
      {/* Left: iOS grouped settings */}
      <div className="ios-glass rounded-[20px] p-4 space-y-4 overflow-y-auto">
        {/* Step 1 — Serial connection & REPL probe */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[11px] font-bold text-[var(--accent)]">
                1
              </span>
              <Cpu className="h-4 w-4 text-[var(--accent)]" />
              <h2 className="text-sm font-semibold text-[var(--text)]">
                串口连接与 REPL 探针
              </h2>
            </div>
            {busy && (
              <span className="animate-pulse rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                {busy}
              </span>
            )}
          </div>
          <p className="text-[11px] leading-relaxed text-[var(--muted)]">
            ESP32 负责连接 Wi-Fi 并在 9025/9027 端口接收群控 UDP 指令，经串口 / 内部总线把动作组号转发给底层舵机小板。
            <code className="mx-1 rounded bg-[var(--fill)] px-1 py-0.5 font-mono text-[var(--text)]">.rob</code>
            文件保留在舵机小板，不烧录进 ESP32。
          </p>

          <div className="grid grid-cols-12 gap-2">
            <div className="col-span-7 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-[var(--muted)]">USB 串口</span>
                {selectedPortInfo?.likelyEsp32 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-2-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent-2)]">
                    <Star className="h-2.5 w-2.5 fill-current" /> ESP32 推荐
                  </span>
                )}
              </div>
              <select
                value={selectedPort}
                onChange={(e) => setSelectedPort(e.target.value)}
                className="ios-select w-full"
              >
                {ports.length === 0 && <option value="">（未检测到可用串口）</option>}
                {ports.map((p) => (
                  <option key={p.portName} value={p.portName}>
                    {p.portName} {p.likelyEsp32 ? "★ ESP32/UART" : ""}{" "}
                    {p.product ? `(${p.product})` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-span-3 space-y-1.5">
              <span className="block text-[11px] text-[var(--muted)]">波特率</span>
              <select
                value={baudRate}
                onChange={(e) => setBaudRate(Number(e.target.value))}
                className="ios-select w-full"
              >
                {BAUD_RATES.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-span-2 space-y-1.5">
              <span className="block text-[11px] text-[var(--muted)]">扫描</span>
              <button
                onClick={refreshPorts}
                disabled={!!busy}
                title="刷新串口列表"
                className="ios-btn h-[34px] w-full px-0"
              >
                <RefreshCw className={`h-4 w-4 ${busy ? "animate-spin" : ""}`} />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => handleProbe(false)}
              disabled={!!busy}
              className="ios-btn"
            >
              探针连接 (Ctrl-C)
            </button>
            <button
              onClick={() => handleProbe(true)}
              disabled={!!busy}
              className="ios-btn ios-btn-warn"
            >
              DTR/RTS 硬复位探针
            </button>
            <button
              onClick={handleStop}
              disabled={!!busy}
              className="ios-btn ios-btn-danger-soft"
            >
              <Square className="h-3 w-3" /> 中断脚本
            </button>
          </div>

          {probe && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--muted)]">
              <span>REPL：{probe.replReady ? "就绪" : "未响应"}</span>
              <span>平台：{probe.platform ?? "未知"}</span>
              <span>UID：{probe.uniqueIdHex ?? "—"}</span>
            </div>
          )}

          {syncEsp32Id && (
            <button
              onClick={() =>
                onSyncRobotToFleet(syncEsp32Id, selectedPort, config.robotModel)
              }
              className="ios-btn ios-btn-success ios-btn-pill w-full"
            >
              <Check className="h-3.5 w-3.5" /> 一键同步至多机群控 ·{" "}
              {probe?.uniqueIdHex?.slice(-4)}
            </button>
          )}

          <div className="ios-card overflow-hidden">
            <div className="flex items-center justify-between px-3 py-2 text-[11px] text-[var(--muted)]">
              <span>
                ESP32 板载文件 {probe?.platform ? `(${probe.platform})` : ""}
              </span>
              <span>{probe ? `${probe.files.length} 个` : "未探针"}</span>
            </div>
            {probe && probe.files.length > 0 ? (
              <div className="max-h-36 divide-y divide-[var(--line)] overflow-y-auto border-t border-[var(--line)]">
                {probe.files.map((fname) => (
                  <div
                    key={fname}
                    className="flex items-center justify-between gap-2 px-3 py-1.5"
                  >
                    <span className="min-w-0 truncate font-mono text-[11px] text-[var(--text)]">
                      {fname}
                    </span>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        onClick={() => handleReadRemote(fname)}
                        title="读取到编辑器"
                        className="ios-btn px-1.5 py-1"
                      >
                        <Download className="h-3.5 w-3.5 text-[var(--accent)]" />
                      </button>
                      <button
                        onClick={() => handleRunRemote(fname)}
                        title="在 ESP32 上运行"
                        className="ios-btn px-1.5 py-1"
                      >
                        <Play className="h-3.5 w-3.5 text-[var(--accent-2)]" />
                      </button>
                      <button
                        onClick={() => handleDeleteRemote(fname)}
                        title="删除文件"
                        className="ios-btn px-1.5 py-1"
                      >
                        <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="border-t border-[var(--line)] px-3 pb-2.5 pt-2 text-[11px] text-[var(--tertiary)]">
                点击「探针连接」刷新 ESP32 文件目录
              </div>
            )}
          </div>
        </section>

        {/* Step 2 — Wi-Fi & startup configuration */}
        <section className="space-y-3 border-t border-[var(--line)] pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent-2-soft)] text-[11px] font-bold text-[var(--accent-2)]">
                2
              </span>
              <Wifi className="h-4 w-4 text-[var(--accent-2)]" />
              <h2 className="text-sm font-semibold text-[var(--text)]">
                Wi-Fi 与开机启动配置
              </h2>
            </div>
            <button onClick={handleSaveProfile} className="ios-btn ios-btn-pill">
              <Save className="h-3.5 w-3.5" /> 保存方案
            </button>
          </div>

          {profiles.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {profiles.map((p) => {
                const active = p.id === config.profileName;
                return (
                  <div
                    key={p.id}
                    className={`inline-flex items-center gap-0.5 rounded-full border py-0.5 pl-2.5 pr-0.5 text-[11px] ${
                      active
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "border-[var(--line)] bg-[var(--fill)] text-[var(--muted)]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setConfig(p.config)}
                      className="font-medium"
                      title="切换到此方案"
                    >
                      {p.config.profileName}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteProfile(p.id)}
                      title="删除方案"
                      className="rounded-full p-1 hover:bg-[var(--fill-hover)]"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <div className="space-y-3">
            <Field label="配置方案名">
              <input
                value={config.profileName}
                onChange={(e) =>
                  setConfig({ ...config, profileName: e.target.value })
                }
                className="ios-input w-full"
              />
            </Field>

            <Field label="目标机型">
              <div className="ios-seg w-full">
                {ROBOT_MODELS.map((model) => (
                  <button
                    key={model}
                    onClick={() => setConfig({ ...config, robotModel: model })}
                    className={`ios-seg-btn flex-1 ${
                      config.robotModel === model ? "active" : ""
                    }`}
                  >
                    {model === "Tonybot" ? "Tonybot (实机验证)" : model}
                  </button>
                ))}
              </div>
            </Field>

            <div className="grid grid-cols-2 gap-2">
              <Field label="Wi-Fi 名称">
                <input
                  value={config.wifiSsid}
                  onChange={(e) =>
                    setConfig({ ...config, wifiSsid: e.target.value })
                  }
                  className="ios-input w-full"
                />
              </Field>
              <Field label="Wi-Fi 密码">
                <div className="relative">
                  <input
                    type={showWifiPwd ? "text" : "password"}
                    value={config.wifiPassword}
                    onChange={(e) =>
                      setConfig({ ...config, wifiPassword: e.target.value })
                    }
                    className="ios-input w-full pr-8"
                  />
                  <button
                    type="button"
                    onClick={() => setShowWifiPwd((v) => !v)}
                    title={showWifiPwd ? "隐藏密码" : "显示密码"}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--text)]"
                  >
                    {showWifiPwd ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </Field>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Field label="设备 ID / BLE 前缀">
                <input
                  value={config.blePrefix}
                  onChange={(e) =>
                    setConfig({ ...config, blePrefix: e.target.value })
                  }
                  className="ios-input w-full"
                />
              </Field>
              <Field label="上电初始动作组" hint="留空跳过">
                <input
                  type="number"
                  value={config.startupAction ?? ""}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      startupAction:
                        e.target.value === "" ? null : Number(e.target.value),
                    })
                  }
                  className="ios-input w-full"
                />
              </Field>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-[14px] border border-[var(--line)] bg-[var(--fill)] px-3 py-2.5">
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-[var(--text)]">
                  前置 19 号归位
                </div>
                <div className="text-[10px] text-[var(--muted)]">
                  执行动作前先 runActionGroup(19, 1)
                </div>
              </div>
              <IosSwitch
                checked={config.prependAction19}
                onChange={(next) =>
                  setConfig({ ...config, prependAction19: next })
                }
              />
            </div>

            <div className="space-y-2 rounded-[14px] border border-[var(--line)] bg-[var(--fill)] px-3 py-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-[var(--muted)]">
                  高级时序参数
                </span>
                <span className="text-[var(--tertiary)]">通常无需修改</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Wi-Fi 等待 (秒)">
                  <input
                    type="number"
                    value={config.wifiConnectWaitS}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        wifiConnectWaitS: Number(e.target.value),
                      })
                    }
                    className="ios-input w-full"
                  />
                </Field>
                <Field label="停止超时 (毫秒)">
                  <input
                    type="number"
                    value={config.waitStopTimeoutMs}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        waitStopTimeoutMs: Number(e.target.value),
                      })
                    }
                    className="ios-input w-full"
                  />
                </Field>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Right: code editor + serial terminal */}
      <div className="ios-glass rounded-[20px] p-4 flex flex-col gap-3 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-[var(--muted)]">目标文件</span>
            <input
              value={remotePath}
              onChange={(e) => setRemotePath(e.target.value)}
              className="ios-input w-32 font-mono"
            />
            <button
              onClick={() => void regenerateScript(config, true)}
              className="ios-btn"
              title="根据当前配置重新生成 main.py 模板"
            >
              <RefreshCw className="h-3.5 w-3.5" /> 重新生成模板
            </button>
            {scriptDirty && (
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                style={{ background: "var(--warn-soft)", color: "var(--warn)" }}
                title="已手动修改脚本，更改左侧配置不会覆盖编辑内容；点击「重新生成模板」可重置"
              >
                已手动编辑
              </span>
            )}
            <div className="flex items-center gap-2 text-[11px] text-[var(--muted)]">
              <IosSwitch checked={autoResetAfter} onChange={setAutoResetAfter} />
              <span>写入后自动复位</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {lastUpload && (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-medium ${
                  lastUpload.verifiedMatch
                    ? "bg-[var(--accent-2-soft)] text-[var(--accent-2)]"
                    : "bg-[var(--danger-soft)] text-[var(--danger)]"
                }`}
              >
                <Check className="h-3 w-3" />
                {lastUpload.verifiedMatch ? "上传校验成功" : "校验不一致"}
              </span>
            )}
            <button
              onClick={handleUpload}
              disabled={!!busy}
              className="ios-btn ios-btn-primary ios-btn-pill px-4"
            >
              <Upload className="h-3.5 w-3.5" /> 写入并校验 ESP32
            </button>
          </div>
        </div>

        <textarea
          value={scriptText}
          onChange={(e) => {
            setScriptText(e.target.value);
            setScriptDirty(true);
          }}
          spellCheck={false}
          className="ios-textarea font-mono flex-1 min-h-0 w-full resize-none text-[11px] leading-relaxed"
        />

        <div className="ios-card shrink-0 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
            <div className="flex items-center gap-2 text-[11px] font-medium text-[var(--text)]">
              <Terminal className="h-3.5 w-3.5 text-[var(--accent)]" />
              串口终端日志
              <span className="text-[var(--tertiary)]">
                · {log.split("\n").filter(Boolean).length} 行
              </span>
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setLog("")}
                className="ios-btn px-2 py-1 text-[11px]"
              >
                清空
              </button>
              <button
                onClick={() => setLogCollapsed((v) => !v)}
                className="ios-btn px-2 py-1 text-[11px]"
              >
                {logCollapsed ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
                {logCollapsed ? "展开" : "收起"}
              </button>
            </div>
          </div>
          {!logCollapsed && (
            <pre className="h-28 overflow-y-auto border-t border-[var(--line)] px-3 py-2 font-mono text-[11px] leading-relaxed text-[var(--muted)] whitespace-pre-wrap">
              {log}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
};
