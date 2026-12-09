import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Cpu,
  HardDrive,
  Layers,
  Plus,
  Radar,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Terminal,
  Usb,
  Wifi,
  Zap,
} from "lucide-react";
import { sound } from "../lib/sound";
import { api, isTauriRuntime } from "../lib/tauri";
import type {
  DeviceRosterItem,
  HidDeviceCandidate,
  SerialPortInfoDto,
  SerialProbeResult,
  SmartScanReport,
  SmartScannedDevice,
} from "../types/studio";

interface Props {
  roster: DeviceRosterItem[];
  onRosterChange: (next: DeviceRosterItem[]) => void;
  onNavigateTab: (tab: "esp32" | "actions" | "fleet") => void;
}

type LinkStatus = "HEALTHY" | "DEGRADED" | "OFFLINE";
type NodeId = "host" | "esp32" | "hid" | "servos" | "wifi" | `robot:${string}`;
type ScanStage = 0 | 1 | 2 | 3;

const STATUS_COLOR: Record<LinkStatus, string> = {
  HEALTHY: "var(--accent-2)",
  DEGRADED: "var(--warn)",
  OFFLINE: "var(--tertiary)",
};

const STATUS_SOFT: Record<LinkStatus, string> = {
  HEALTHY: "var(--accent-2-soft)",
  DEGRADED: "var(--warn-soft)",
  OFFLINE: "var(--fill)",
};

const STATUS_LABEL: Record<LinkStatus, string> = {
  HEALTHY: "在线就绪",
  DEGRADED: "降级待测",
  OFFLINE: "未连接",
};

const SERVO_LED_GROUPS: ReadonlyArray<{
  label: string;
  range: string;
  ids: number[];
  color: string;
}> = [
  { label: "右腿", range: "ID 1–5", ids: [1, 2, 3, 4, 5], color: "var(--accent-2)" },
  { label: "左臂", range: "ID 6–8", ids: [6, 7, 8], color: "var(--purple)" },
  { label: "左腿", range: "ID 9–13", ids: [9, 10, 11, 12, 13], color: "var(--warn)" },
  { label: "右臂", range: "ID 14–16", ids: [14, 15, 16], color: "var(--accent)" },
];

const SERVO_LED_COLORS: string[] = [
  "var(--accent-2)", "var(--accent-2)", "var(--accent-2)", "var(--accent-2)",
  "var(--accent-2)", "var(--purple)", "var(--purple)", "var(--purple)",
  "var(--warn)", "var(--warn)", "var(--warn)", "var(--warn)",
  "var(--warn)", "var(--accent)", "var(--accent)", "var(--accent)",
];

const logTone = (line: string): string => {
  if (line.includes("[PASS]") || line.includes("正常") || line.includes("完毕") || line.includes("成功")) {
    return "text-[var(--accent-2)]";
  }
  if (line.includes("[ERR]") || line.includes("错误") || line.includes("异常")) {
    return "text-[var(--danger)]";
  }
  if (line.includes("[WARN]") || line.includes("离线") || line.includes("未检测")) {
    return "text-[var(--warn)]";
  }
  if (line.includes(">>>") || line.includes("<<<") || line.includes("[1/3]") || line.includes("[2/3]") || line.includes("[3/3]")) {
    return "text-[var(--accent)]";
  }
  return "text-[var(--muted)]";
};

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const StatusPill: React.FC<{ status: LinkStatus; compact?: boolean }> = ({ status, compact }) => (
  <span
    className={`inline-flex shrink-0 items-center gap-1.5 rounded-full font-medium ${
      compact ? "px-2 py-0.5 text-[10px]" : "px-2.5 py-0.5 text-[11px]"
    }`}
    style={{ background: STATUS_SOFT[status], color: STATUS_COLOR[status] }}
  >
    <span
      className={`h-1.5 w-1.5 rounded-full ${status === "HEALTHY" ? "animate-pulse" : ""}`}
      style={{ background: STATUS_COLOR[status] }}
    />
    {STATUS_LABEL[status]}
  </span>
);

export const DiagnosticsView: React.FC<Props> = ({
  roster,
  onRosterChange,
  onNavigateTab,
}) => {
  const [running, setRunning] = useState<boolean>(false);
  const [scanStage, setScanStage] = useState<ScanStage>(0);
  const [isDemoMode, setIsDemoMode] = useState<boolean>(false);
  const [ports, setPorts] = useState<SerialPortInfoDto[]>([]);
  const [probeResult, setProbeResult] = useState<SerialProbeResult | null>(null);
  const [hidDevices, setHidDevices] = useState<HidDeviceCandidate[]>([]);
  const [smartScan, setSmartScan] = useState<SmartScanReport | null>(null);
  const [diagLogs, setDiagLogs] = useState<string[]>([]);
  const [lastRunAt, setLastRunAt] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<NodeId>("host");
  const [hoveredNodeId, setHoveredNodeId] = useState<NodeId | null>(null);
  const [logsExpanded, setLogsExpanded] = useState<boolean>(false);
  const [copiedLogs, setCopiedLogs] = useState<boolean>(false);
  const [pulsePhase, setPulsePhase] = useState<number>(0);
  const aliveRef = useRef<boolean>(true);
  const runningRef = useRef<boolean>(false);
  const initDiagRef = useRef<boolean>(false);
  const logsScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (logsExpanded && logsScrollRef.current) {
      logsScrollRef.current.scrollTop = logsScrollRef.current.scrollHeight;
    }
  }, [diagLogs, logsExpanded]);

  useEffect(() => {
    aliveRef.current = true;
    const timer = window.setInterval(() => {
      setPulsePhase((p) => (p + 1) % 60);
    }, 900);
    return () => {
      aliveRef.current = false;
      window.clearInterval(timer);
    };
  }, []);

  const appendLog = useCallback((msg: string) => {
    const stamp = new Date().toLocaleTimeString();
    setDiagLogs((prev) => [...prev.slice(-120), `[${stamp}] ${msg}`]);
  }, []);

  const probeEsp32Step = useCallback(async () => {
    setScanStage(1);
    appendLog("[1/3] 扫描串口并探针 ESP32 MicroPython REPL (115200 bps)...");
    if (!isTauriRuntime()) {
      await delay(320);
      if (!aliveRef.current) return;
      const mockPorts: SerialPortInfoDto[] = [
        {
          portName: "COM5",
          portType: "USB",
          vid: 0x1a86,
          pid: 0x7523,
          manufacturer: "wch.cn",
          product: "USB-SERIAL CH340 (演示)",
          serialNumber: "TB-ESP32-DEMO",
          likelyEsp32: true,
        },
      ];
      const mockProbe: SerialProbeResult = {
        portName: "COM5",
        baudRate: 115200,
        replReady: true,
        platform: "esp32",
        uniqueIdHex: "246f28a9c410",
        files: ["boot.py", "main.py", "wifi_cfg.json", "tcp_bridge.py"],
        transcript: "MicroPython v1.23.0 on ESP32 module\r\n>>>",
      };
      setPorts(mockPorts);
      setProbeResult(mockProbe);
      appendLog("  [PASS] ESP32 REPL 已就绪 · COM5 · esp32 · 板载 4 个脚本 (演示探针)");
      return;
    }

    try {
      const portList = await api.esp32ListPorts();
      if (!aliveRef.current) return;
      setPorts(portList);
      appendLog(`  发现 ${portList.length} 个可用串口设备。`);
      const preferred = portList.find((p) => p.likelyEsp32) ?? portList[0];
      if (preferred) {
        appendLog(`  正在对 ${preferred.portName} 执行 MicroPython REPL 同步握手...`);
        const probe = await api.esp32Probe(preferred.portName, 115200, false);
        if (!aliveRef.current) return;
        setProbeResult(probe);
        if (probe.replReady) {
          appendLog(
            `  [PASS] ESP32 REPL 已就绪 · 平台=${probe.platform ?? "未知"} · 板载文件=${probe.files.length} 个`
          );
        } else {
          appendLog(`  [WARN] 串口 ${preferred.portName} 已打开但未返回 REPL 提示符。`);
        }
      } else {
        setProbeResult(null);
        appendLog("  [WARN] ESP32 离线：未检测到已插入的 USB 串口设备。");
      }
    } catch (e) {
      appendLog(`  [ERR] ESP32 探测错误：${String(e)}`);
    }
  }, [appendLog]);

  const probeHidStep = useCallback(async () => {
    setScanStage(2);
    appendLog("[2/3] 枚举 MM32F103 舵机控制小板 (USB-HID 0x0483:0x5750)...");
    if (!isTauriRuntime()) {
      await delay(320);
      if (!aliveRef.current) return;
      const mockHids: HidDeviceCandidate[] = [
        {
          path: "\\\\?\\HID#VID_0483&PID_5750#TONYBOT_MM32_DEMO",
          vendorId: 0x0483,
          productId: 0x5750,
          manufacturer: "Hiwonder",
          productName: "Hiwonder MM32 Servo Controller (演示)",
          hiwonderHint: true,
          experimentalNote: "Web 预览模拟端点 (Usage Page 0x008C / 0x0001)",
        },
      ];
      setHidDevices(mockHids);
      appendLog("  [PASS] USB-HID 舵机小板已识别 · VID:0x0483 PID:0x5750 · Usage 0x008C (演示探针)");
      return;
    }

    try {
      const hids = await api.hidProbeCandidates();
      if (!aliveRef.current) return;
      setHidDevices(hids);
      if (hids.length > 0) {
        appendLog(`  [PASS] 发现 ${hids.length} 个 MM32 USB-HID 舵机小板端点。`);
        hids.forEach((h) => {
          const vid = h.vendorId ? `0x${h.vendorId.toString(16).padStart(4, "0")}` : "????";
          const pid = h.productId ? `0x${h.productId.toString(16).padStart(4, "0")}` : "????";
          appendLog(`    - ${h.productName || "Hiwonder HID"} (${vid}:${pid})`);
        });
      } else {
        appendLog("  [WARN] USB-HID 离线：未检测到 0x0483:0x5750 幻尔舵机小板。");
      }
    } catch (e) {
      appendLog(`  [ERR] USB-HID 探测错误：${String(e)}`);
    }
  }, [appendLog]);

  const probeNetworkStep = useCallback(async () => {
    setScanStage(3);
    appendLog("[3/3] 执行双模局域网智能扫描 (TCP 9028 并行握手 + UDP 9027/9025 广播)...");
    if (!isTauriRuntime()) {
      await delay(460);
      if (!aliveRef.current) return;
      const mockReport: SmartScanReport = {
        devices: [
          {
            ip: "192.168.1.21",
            mac: "AA:BB:CC:00:00:21",
            deviceId: "Tonybot-A1",
            model: "Tonybot",
            supportsTcp: true,
            supportsUdp: true,
            rttMs: 11,
            subnet: "192.168.1.0/24",
          },
          {
            ip: "192.168.1.22",
            mac: "AA:BB:CC:00:00:22",
            deviceId: "Tonybot-A2",
            model: "Tonybot",
            supportsTcp: true,
            supportsUdp: true,
            rttMs: 16,
            subnet: "192.168.1.0/24",
          },
          {
            ip: "192.168.1.23",
            mac: "AA:BB:CC:00:00:23",
            deviceId: "Tonybot-B1",
            model: "Tonybot",
            supportsTcp: true,
            supportsUdp: false,
            rttMs: 22,
            subnet: "192.168.1.0/24",
          },
        ],
        scannedSubnets: ["192.168.1.0/24"],
        elapsedMs: 1420,
        udpError: null,
      };
      setSmartScan(mockReport);
      appendLog("  [PASS] 双模扫描完成 · 覆盖 192.168.1.0/24 · 发现 3 台在线机器人 (演示探针)");
      return;
    }

    try {
      const hints = roster.map((r) => r.ip).filter((ip) => ip.trim().length > 0);
      const report = await api.fleetSmartScan(2200, hints, "255.255.255.255");
      if (!aliveRef.current) return;
      setSmartScan(report);
      if (report.devices.length > 0) {
        appendLog(
          `  [PASS] 双模扫描发现 ${report.devices.length} 台在线机器人 · 网段 ${report.scannedSubnets.join(", ") || "默认"} · 耗时 ${(report.elapsedMs / 1000).toFixed(1)}s`
        );
        report.devices.forEach((d) => {
          const proto = [d.supportsTcp ? "TCP" : "", d.supportsUdp ? "UDP" : ""].filter(Boolean).join("+");
          appendLog(`    - ${d.ip} [${proto}] · ${d.deviceId ?? d.model ?? "Tonybot"} · RTT ${d.rttMs}ms`);
        });
      } else {
        appendLog(
          `  [WARN] 局域网未发现响应节点（已扫 ${report.scannedSubnets.join(", ") || "默认广播"}）。`
        );
      }
      if (report.udpError) {
        appendLog(`  [WARN] UDP 通道提示：${report.udpError}`);
      }
    } catch (e) {
      appendLog(`  [ERR] 局域网扫描错误：${String(e)}`);
    }
  }, [appendLog, roster]);

  const runAllDiagnostics = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    sound.ping();
    setRunning(true);
    setIsDemoMode(!isTauriRuntime());
    setDiagLogs([]);
    appendLog(
      isTauriRuntime()
        ? ">>> 启动全系统三路硬件链路深度自检..."
        : ">>> Web 预览模式：启动三路硬件链路动态演练探针（真机探针请在 Tauri 桌面端运行）..."
    );

    try {
      await probeEsp32Step();
      await probeHidStep();
      await probeNetworkStep();

      if (!aliveRef.current) return;
      setScanStage(0);
      setLastRunAt(new Date().toLocaleTimeString());
      appendLog("<<< 全系统链路自检执行完毕。");
      sound.success();
    } finally {
      runningRef.current = false;
      if (aliveRef.current) setRunning(false);
    }
  }, [appendLog, probeEsp32Step, probeHidStep, probeNetworkStep]);

  const runSingleProbe = async (target: "esp32" | "hid" | "wifi") => {
    if (runningRef.current) return;
    runningRef.current = true;
    sound.click(1200);
    setRunning(true);
    setIsDemoMode(!isTauriRuntime());
    try {
      if (target === "esp32") await probeEsp32Step();
      else if (target === "hid") await probeHidStep();
      else await probeNetworkStep();
      if (!aliveRef.current) return;
      setScanStage(0);
      setLastRunAt(new Date().toLocaleTimeString());
      sound.success();
    } finally {
      runningRef.current = false;
      if (aliveRef.current) setRunning(false);
    }
  };

  useEffect(() => {
    if (initDiagRef.current) return;
    initDiagRef.current = true;
    void runAllDiagnostics();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onlineRobots: SmartScannedDevice[] = smartScan?.devices ?? [];
  const scannedSubnets = smartScan?.scannedSubnets ?? [];

  const importableCount = useMemo(() => {
    const existingByIp = new Set(roster.map((r) => r.ip));
    const existingByMac = new Map<string, DeviceRosterItem>();
    roster.forEach((r) => {
      if (r.esp32Id) existingByMac.set(r.esp32Id.toUpperCase(), r);
    });
    let count = 0;
    for (const d of onlineRobots) {
      const macMatch = d.mac ? existingByMac.get(d.mac.toUpperCase()) : undefined;
      if (macMatch) {
        if (macMatch.ip !== d.ip) count += 1;
      } else if (!existingByIp.has(d.ip)) {
        count += 1;
      }
    }
    return count;
  }, [onlineRobots, roster]);

  const handleImportNewRobots = async () => {
    sound.click();
    const existingByIp = new Set(roster.map((r) => r.ip));
    const existingByMac = new Map<string, DeviceRosterItem>();
    roster.forEach((r) => {
      if (r.esp32Id) existingByMac.set(r.esp32Id.toUpperCase(), r);
    });

    const additions: DeviceRosterItem[] = [];
    const ipUpdates = new Map<string, string>();
    const base = Date.now();

    onlineRobots.forEach((d, idx) => {
      const macMatch = d.mac ? existingByMac.get(d.mac.toUpperCase()) : undefined;
      if (macMatch) {
        if (macMatch.ip !== d.ip) ipUpdates.set(macMatch.uid, d.ip);
        return;
      }
      if (existingByIp.has(d.ip)) return;
      additions.push({
        uid: `dev-diag-${base}-${idx}`,
        alias:
          d.deviceId ||
          (d.mac
            ? `Tonybot-${d.mac.replace(/:/g, "").slice(-4)}`
            : `Tonybot-${d.ip.split(".").pop() || idx + 1}`),
        model: d.model ?? "Tonybot",
        ip: d.ip,
        esp32Id: d.mac,
        serialPortHint: null,
        groupTag: "ALL",
        enabled: true,
        lastCalibration: null,
        updatedAt: new Date().toISOString(),
      });
    });

    if (additions.length === 0 && ipUpdates.size === 0) {
      appendLog("所有发现的在线机器人已在群控台账中，无需重复入库。");
      return;
    }

    const nextRoster = [
      ...roster.map((r) =>
        ipUpdates.has(r.uid)
          ? { ...r, ip: ipUpdates.get(r.uid)!, updatedAt: new Date().toISOString() }
          : r
      ),
      ...additions,
    ];
    onRosterChange(nextRoster);
    if (isTauriRuntime()) {
      await api.fleetSaveRoster(nextRoster);
    }
    sound.success();
    appendLog(
      `[PASS] 已导入 ${additions.length} 台新设备至群控台账${ipUpdates.size > 0 ? `，同步更新 ${ipUpdates.size} 个 DHCP IP` : ""}！`
    );
  };

  const handleCopyLogs = async () => {
    try {
      await navigator.clipboard.writeText(diagLogs.join("\n"));
      setCopiedLogs(true);
      sound.click(1500);
      window.setTimeout(() => setCopiedLogs(false), 1600);
    } catch {
      appendLog("[WARN] 剪贴板权限受限，未能复制日志。");
    }
  };

  // ---- Derived telemetry metrics ------------------------------------------
  const esp32Status: LinkStatus = probeResult?.replReady
    ? "HEALTHY"
    : ports.length > 0
      ? "DEGRADED"
      : "OFFLINE";
  const hidStatus: LinkStatus = hidDevices.length > 0 ? "HEALTHY" : "OFFLINE";
  const wifiStatus: LinkStatus = onlineRobots.length > 0 ? "HEALTHY" : "OFFLINE";
  const servoStatus: LinkStatus = hidStatus === "HEALTHY" ? "HEALTHY" : "OFFLINE";

  const readyLinks =
    (esp32Status === "HEALTHY" ? 1 : 0) +
    (hidStatus === "HEALTHY" ? 1 : 0) +
    (wifiStatus === "HEALTHY" ? 1 : 0);

  const healthScore = useMemo(() => {
    let score = 0;
    if (esp32Status === "HEALTHY") score += 34;
    else if (esp32Status === "DEGRADED") score += 16;
    if (hidStatus === "HEALTHY") score += 33;
    if (wifiStatus === "HEALTHY") score += 33;
    return score;
  }, [esp32Status, hidStatus, wifiStatus]);

  const scoreColor =
    healthScore >= 90
      ? "var(--accent-2)"
      : healthScore >= 34
        ? "var(--warn)"
        : "var(--tertiary)";

  const avgRttMs = useMemo(() => {
    if (onlineRobots.length === 0) return null;
    const sum = onlineRobots.reduce((acc, r) => acc + Math.max(1, r.rttMs), 0);
    return Math.round(sum / onlineRobots.length);
  }, [onlineRobots]);

  const primaryPortName =
    probeResult?.portName ?? ports.find((p) => p.likelyEsp32)?.portName ?? ports[0]?.portName ?? null;

  // Dynamic robots rendered on SVG right-bottom (show up to 3 stacked cards cleanly)
  const visibleRobots = onlineRobots.slice(0, 3);
  const extraRobotCount = Math.max(0, onlineRobots.length - visibleRobots.length);

  const selectedRobot: SmartScannedDevice | null = selectedNodeId.startsWith("robot:")
    ? onlineRobots.find((r) => `robot:${r.ip}` === selectedNodeId) ?? null
    : null;

  const selectedNodeLabel = useMemo(() => {
    if (selectedNodeId === "host") return "主机中枢";
    if (selectedNodeId === "esp32") return "ESP32 串口";
    if (selectedNodeId === "hid") return "MM32 HID";
    if (selectedNodeId === "servos") return "16-DOF 舵机";
    if (selectedNodeId === "wifi") return "Wi-Fi 网桥";
    return selectedRobot?.ip ?? selectedNodeId.replace(/^robot:/, "");
  }, [selectedNodeId, selectedRobot]);

  // SVG Health Ring math
  const ringR = 21;
  const ringC = 2 * Math.PI * ringR;
  const ringOffset = ringC * (1 - healthScore / 100);

  // Topology trace path definitions (viewBox 920 x 470)
  const PATH_HOST_ESP32 = "M 222 214 C 272 214, 276 88, 330 88";
  const PATH_HOST_HID = "M 222 232 L 330 232";
  const PATH_HOST_WIFI = "M 222 250 C 272 250, 276 376, 330 376";
  const PATH_ESP32_HID = "M 438 134 L 438 186";
  const PATH_HID_SERVOS = "M 546 232 C 594 232, 598 148, 650 148";

  const robotAnchorY = (idx: number, count: number): number => {
    if (count <= 1) return 376;
    if (count === 2) return idx === 0 ? 338 : 410;
    return 298 + idx * 64;
  };

  const isSelected = (id: NodeId) => selectedNodeId === id;
  const isHovered = (id: NodeId) => hoveredNodeId === id;

  const selectNode = (id: NodeId) => {
    setSelectedNodeId(id);
    sound.click(1480);
  };

  // Animated sparkline bars for footer telemetry strip
  const activityBars = (active: boolean, seed: number) =>
    Array.from({ length: 8 }, (_, i) => {
      if (!active) return 22;
      const v = Math.sin((pulsePhase + i * 1.7 + seed) * 0.9) * 32 + 58;
      return Math.round(Math.max(24, Math.min(96, v)));
    });

  return (
    <div className="h-full w-full p-3 flex flex-col gap-2.5 overflow-hidden select-none">
      {/* ===== Top Spatial Telemetry Command Bar ===== */}
      <div className="ios-glass rounded-[20px] px-4 py-3 shrink-0 flex flex-wrap xl:flex-nowrap items-center justify-between gap-3">
        {/* Left: Health Gauge Ring + Title */}
        <div className="flex items-center gap-3.5 min-w-[235px]">
          <div className="relative h-[54px] w-[54px] shrink-0 flex items-center justify-center">
            {healthScore > 0 && (
              <div
                className="absolute inset-1 rounded-full blur-md opacity-25 pointer-events-none"
                style={{ background: scoreColor }}
              />
            )}
            <svg viewBox="0 0 54 54" className="h-full w-full -rotate-90">
              <circle
                cx={27}
                cy={27}
                r={ringR}
                fill="none"
                stroke="var(--fill-hover)"
                strokeWidth={4.5}
              />
              <circle
                cx={27}
                cy={27}
                r={ringR}
                fill="none"
                stroke={scoreColor}
                strokeWidth={4.5}
                strokeLinecap="round"
                strokeDasharray={ringC}
                strokeDashoffset={ringOffset}
                style={{ transition: "stroke-dashoffset 0.65s cubic-bezier(0.22, 1, 0.36, 1), stroke 0.3s ease" }}
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
              <span className="font-mono text-[14px] font-bold tabular-nums text-[var(--text)]">
                {healthScore}
              </span>
              <span className="text-[8px] font-semibold uppercase tracking-wider text-[var(--tertiary)]">
                SCORE
              </span>
            </div>
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-[14px] font-semibold tracking-tight text-[var(--text)] truncate">
                硬件链路自检中心
              </h1>
              {isDemoMode ? (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium shrink-0"
                  style={{ background: "var(--purple-soft)", color: "var(--purple)" }}
                  title="浏览器预览模式使用模拟硬件探针展示动态拓扑；真机检测请在桌面端运行"
                >
                  <Sparkles className="h-2.5 w-2.5" /> 演示探针
                </span>
              ) : (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-mono font-medium shrink-0"
                  style={{ background: STATUS_SOFT[readyLinks === 3 ? "HEALTHY" : readyLinks > 0 ? "DEGRADED" : "OFFLINE"], color: scoreColor }}
                >
                  {readyLinks}/3 就绪
                </span>
              )}
            </div>
            <p className="text-[11px] text-[var(--muted)] mt-0.5 truncate">
              {running
                ? scanStage === 1
                  ? "正在探测 [1/3] ESP32 USB 串口与 REPL..."
                  : scanStage === 2
                    ? "正在枚举 [2/3] MM32F103 USB-HID 驱动板..."
                    : "正在执行 [3/3] TCP 9028 + UDP 9027 双模局域网扫描..."
                : lastRunAt
                  ? `上次全检 ${lastRunAt} · 双 USB + Wi-Fi 混合链路`
                  : "准备就绪 · 点击右侧按钮开始全链路深度自检"}
            </p>
          </div>
        </div>

        {/* Center: 3 Interactive Link Status Pills */}
        <div className="grid grid-cols-3 gap-2 flex-1 min-w-0 max-w-[680px]">
          {/* ① ESP32 Serial */}
          <button
            type="button"
            onClick={() => selectNode("esp32")}
            className="ios-card ios-card-interactive px-3 py-2 text-left flex flex-col gap-1 transition-all"
            style={{
              borderColor: isSelected("esp32")
                ? "var(--accent)"
                : scanStage === 1
                  ? "var(--accent)"
                  : undefined,
              boxShadow: isSelected("esp32") ? "0 0 0 1px var(--accent)" : undefined,
            }}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text)] truncate">
                <Cpu className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                ESP32 串口
              </span>
              <StatusPill status={esp32Status} compact />
            </div>
            <div className="flex items-center justify-between text-[10px] text-[var(--muted)] font-mono">
              <span className="truncate">
                {primaryPortName ? `${primaryPortName} · 115200` : "未检出 COM"}
              </span>
              <span className="shrink-0 text-[var(--tertiary)]">
                {probeResult?.replReady ? `${probeResult.files.length} 文件` : "REPL —"}
              </span>
            </div>
          </button>

          {/* ② MM32 HID */}
          <button
            type="button"
            onClick={() => selectNode("hid")}
            className="ios-card ios-card-interactive px-3 py-2 text-left flex flex-col gap-1 transition-all"
            style={{
              borderColor: isSelected("hid")
                ? "var(--warn)"
                : scanStage === 2
                  ? "var(--warn)"
                  : undefined,
              boxShadow: isSelected("hid") ? "0 0 0 1px var(--warn)" : undefined,
            }}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text)] truncate">
                <Sliders className="h-3.5 w-3.5 shrink-0 text-[var(--warn)]" />
                MM32 HID
              </span>
              <StatusPill status={hidStatus} compact />
            </div>
            <div className="flex items-center justify-between text-[10px] text-[var(--muted)] font-mono">
              <span className="truncate">0x0483:0x5750</span>
              <span className="shrink-0 text-[var(--tertiary)]">
                {hidDevices.length > 0 ? `${hidDevices.length} 端点` : "未接入"}
              </span>
            </div>
          </button>

          {/* ③ Wi-Fi Dual-Mode Fleet */}
          <button
            type="button"
            onClick={() => selectNode("wifi")}
            className="ios-card ios-card-interactive px-3 py-2 text-left flex flex-col gap-1 transition-all"
            style={{
              borderColor:
                isSelected("wifi") || selectedNodeId.startsWith("robot:")
                  ? "var(--accent-2)"
                  : scanStage === 3
                    ? "var(--accent-2)"
                    : undefined,
              boxShadow:
                isSelected("wifi") || selectedNodeId.startsWith("robot:")
                  ? "0 0 0 1px var(--accent-2)"
                  : undefined,
            }}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text)] truncate">
                <Wifi className="h-3.5 w-3.5 shrink-0 text-[var(--accent-2)]" />
                Wi-Fi 机群
              </span>
              <StatusPill status={wifiStatus} compact />
            </div>
            <div className="flex items-center justify-between text-[10px] text-[var(--muted)] font-mono">
              <span className="truncate">
                {onlineRobots.length > 0 ? `${onlineRobots.length} 台在线` : "无响应节点"}
              </span>
              <span className="shrink-0 text-[var(--accent-2)]">
                {avgRttMs !== null ? `均 ${avgRttMs}ms` : "TCP/UDP"}
              </span>
            </div>
          </button>
        </div>

        {/* Right: Primary Scan Trigger */}
        <div className="flex items-center gap-2 shrink-0">
          {onlineRobots.length > 0 &&
            (importableCount > 0 ? (
              <button
                type="button"
                onClick={() => void handleImportNewRobots()}
                className="ios-btn ios-btn-success ios-btn-pill px-3"
                title="将新发现或更换 IP 的在线机器人一键同步至多机群控台账"
              >
                <Plus className="h-3.5 w-3.5" />
                入库 ({importableCount})
              </button>
            ) : (
              <span
                className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-medium"
                style={{ background: "var(--accent-2-soft)", color: "var(--accent-2)" }}
                title="全部发现的在线设备均已登记在群控台账中"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                已全部入库
              </span>
            ))}
          <button
            type="button"
            onClick={() => void runAllDiagnostics()}
            disabled={running}
            className="ios-btn ios-btn-primary ios-btn-pill px-4 shadow-sm"
          >
            {running ? (
              <Radar className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            {running ? `扫描中 (${scanStage}/3)` : "一键深度自检"}
          </button>
        </div>
      </div>

      {/* ===== Middle Main Workspace: Spatial Topology Stage + Glass Inspector ===== */}
      <div className="flex-1 min-h-0 flex gap-2.5 overflow-hidden">
        {/* Left/Center: Interactive SVG Hardware Blueprint & Live Signal Flow */}
        <div className="ios-glass rounded-[20px] flex-1 min-w-0 relative flex flex-col overflow-hidden">
          {/* Floating HUD Top Bar */}
          <div className="pointer-events-none absolute inset-x-3 top-3 z-10 flex items-center justify-between gap-2">
            <div className="pointer-events-auto inline-flex items-center gap-2 rounded-full bg-[var(--glass-strong)] border border-[var(--line)] px-3 py-1 text-[11px] text-[var(--muted)] backdrop-blur-xl">
              <span
                className="h-2 w-2 rounded-full animate-pulse"
                style={{ background: running ? "var(--accent)" : scoreColor }}
              />
              <span className="font-medium text-[var(--text)]">硬件拓扑总线蓝图</span>
              <span className="text-[var(--tertiary)]">· 点击任意芯片或节点查看详情</span>
            </div>

            <div className="hidden md:flex items-center gap-1.5">
              <span className="rounded-full bg-[var(--glass-strong)] border border-[var(--line)] px-2.5 py-1 font-mono text-[10px] text-[var(--muted)] backdrop-blur-xl">
                USB① 115200
              </span>
              <span className="rounded-full bg-[var(--glass-strong)] border border-[var(--line)] px-2.5 py-1 font-mono text-[10px] text-[var(--muted)] backdrop-blur-xl">
                USB② HID-64B
              </span>
              <span className="rounded-full bg-[var(--glass-strong)] border border-[var(--line)] px-2.5 py-1 font-mono text-[10px] text-[var(--muted)] backdrop-blur-xl">
                TCP 9028 · UDP 9027
              </span>
            </div>
          </div>

          {/* Interactive SVG Signal-Flow Stage */}
          <div className="flex-1 min-h-0 w-full flex items-center justify-center px-2 pt-10 pb-1">
            <svg
              viewBox="0 0 920 470"
              preserveAspectRatio="xMidYMid meet"
              className="h-full w-full"
              aria-label="Tonybot 双 USB 与双模无线硬件拓扑图"
            >
              <defs>
                {/* Blueprint Micro Dot Grid */}
                <pattern id="diag-grid" width="24" height="24" patternUnits="userSpaceOnUse">
                  <circle cx="12" cy="12" r="0.9" fill="var(--tertiary)" opacity="0.28" />
                </pattern>

                {/* Ambient Radial Halos */}
                <radialGradient id="glow-accent" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
                </radialGradient>
                <radialGradient id="glow-green" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="var(--accent-2)" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="var(--accent-2)" stopOpacity="0" />
                </radialGradient>
                <radialGradient id="glow-warn" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="var(--warn)" stopOpacity="0.2" />
                  <stop offset="100%" stopColor="var(--warn)" stopOpacity="0" />
                </radialGradient>
                <radialGradient id="glow-purple" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="var(--purple)" stopOpacity="0.2" />
                  <stop offset="100%" stopColor="var(--purple)" stopOpacity="0" />
                </radialGradient>

                {/* Radar Sweep Cone Gradient */}
                <linearGradient id="radar-sweep" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="var(--accent-2)" stopOpacity="0.45" />
                  <stop offset="100%" stopColor="var(--accent-2)" stopOpacity="0" />
                </linearGradient>

                {/* Packet Glow Filter */}
                <filter id="packet-glow" x="-60%" y="-60%" width="220%" height="220%">
                  <feGaussianBlur stdDeviation="2.5" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>

                {/* Motion Paths */}
                <path id="mp-host-esp32" d={PATH_HOST_ESP32} />
                <path id="mp-host-hid" d={PATH_HOST_HID} />
                <path id="mp-host-wifi" d={PATH_HOST_WIFI} />
                <path id="mp-esp32-hid" d={PATH_ESP32_HID} />
                <path id="mp-hid-servos" d={PATH_HID_SERVOS} />
                {visibleRobots.map((robot, idx) => {
                  const targetY = robotAnchorY(idx, visibleRobots.length);
                  return (
                    <path
                      key={`def-${robot.ip}`}
                      id={`mp-wifi-robot-${idx}`}
                      d={`M 546 376 C 594 376, 602 ${targetY}, 650 ${targetY}`}
                    />
                  );
                })}
              </defs>

              {/* Background Grid Frame */}
              <rect x={8} y={8} width={904} height={454} rx={16} fill="url(#diag-grid)" />

              {/* Subtle Ambient Halos behind active chips */}
              <circle cx={126} cy={232} r={108} fill="url(#glow-accent)" />
              {esp32Status === "HEALTHY" && <circle cx={438} cy={88} r={92} fill="url(#glow-accent)" />}
              {hidStatus === "HEALTHY" && <circle cx={438} cy={232} r={92} fill="url(#glow-warn)" />}
              {servoStatus === "HEALTHY" && <circle cx={766} cy={148} r={104} fill="url(#glow-purple)" />}
              {(wifiStatus === "HEALTHY" || scanStage === 3) && (
                <circle cx={438} cy={376} r={108} fill="url(#glow-green)" />
              )}

              {/* Subtle Robot Chassis Group Box (ESP32 + MM32 + Servos) */}
              <rect
                x={314}
                y={22}
                width={584}
                height={264}
                rx={18}
                fill="none"
                stroke="var(--line)"
                strokeWidth={1.2}
                strokeDasharray="5 5"
              />
              <text
                x={328}
                y={37}
                fontSize={9}
                fontFamily="ui-monospace, monospace"
                fill="var(--tertiary)"
                letterSpacing="1.2"
              >
                TONYBOT ON-BOARD ARCHITECTURE · DUAL-USB + 16-DOF BUS
              </text>

              {/* ===== SIGNAL TRACES & FLOWING PACKETS ===== */}

              {/* Trace 1: Host -> ESP32 (USB ① COM) */}
              <path
                d={PATH_HOST_ESP32}
                fill="none"
                stroke={STATUS_COLOR[esp32Status]}
                strokeWidth={esp32Status === "HEALTHY" || scanStage === 1 ? 2.6 : 1.6}
                strokeOpacity={esp32Status === "OFFLINE" && scanStage !== 1 ? 0.35 : 0.65}
              />
              {(esp32Status === "HEALTHY" || scanStage === 1) && (
                <>
                  <path
                    d={PATH_HOST_ESP32}
                    fill="none"
                    stroke="var(--accent)"
                    strokeWidth={2.4}
                    className={scanStage === 1 ? "diag-flow-dash-fast" : "diag-flow-dash"}
                  />
                  <circle r={3.6} fill="var(--accent)" filter="url(#packet-glow)">
                    <animateMotion dur={scanStage === 1 ? "0.9s" : "2.1s"} repeatCount="indefinite">
                      <mpath href="#mp-host-esp32" />
                    </animateMotion>
                  </circle>
                  <circle r={2.4} fill="var(--accent-2)" opacity={0.85}>
                    <animateMotion
                      dur={scanStage === 1 ? "0.9s" : "2.1s"}
                      begin="1.05s"
                      repeatCount="indefinite"
                    >
                      <mpath href="#mp-host-esp32" />
                    </animateMotion>
                  </circle>
                </>
              )}
              <g transform="translate(274, 128)">
                <rect
                  x={-48}
                  y={-10}
                  width={96}
                  height={20}
                  rx={10}
                  fill="var(--glass-strong)"
                  stroke="var(--line)"
                  strokeWidth={0.8}
                />
                <text
                  textAnchor="middle"
                  y={3.5}
                  fontSize={9}
                  fontWeight={600}
                  fill={esp32Status === "HEALTHY" ? "var(--accent)" : "var(--muted)"}
                >
                  USB ① 串口 COM
                </text>
              </g>

              {/* Trace 2: Host -> MM32 (USB ② HID) */}
              <path
                d={PATH_HOST_HID}
                fill="none"
                stroke={STATUS_COLOR[hidStatus]}
                strokeWidth={hidStatus === "HEALTHY" || scanStage === 2 ? 2.6 : 1.6}
                strokeOpacity={hidStatus === "OFFLINE" && scanStage !== 2 ? 0.35 : 0.65}
              />
              {(hidStatus === "HEALTHY" || scanStage === 2) && (
                <>
                  <path
                    d={PATH_HOST_HID}
                    fill="none"
                    stroke="var(--warn)"
                    strokeWidth={2.4}
                    className={scanStage === 2 ? "diag-flow-dash-fast" : "diag-flow-dash"}
                  />
                  <circle r={3.6} fill="var(--warn)" filter="url(#packet-glow)">
                    <animateMotion dur={scanStage === 2 ? "0.8s" : "1.8s"} repeatCount="indefinite">
                      <mpath href="#mp-host-hid" />
                    </animateMotion>
                  </circle>
                </>
              )}
              <g transform="translate(276, 232)">
                <rect
                  x={-48}
                  y={-10}
                  width={96}
                  height={20}
                  rx={10}
                  fill="var(--glass-strong)"
                  stroke="var(--line)"
                  strokeWidth={0.8}
                />
                <text
                  textAnchor="middle"
                  y={3.5}
                  fontSize={9}
                  fontWeight={600}
                  fill={hidStatus === "HEALTHY" ? "var(--warn)" : "var(--muted)"}
                >
                  USB ② HID 免驱
                </text>
              </g>

              {/* Trace 3: ESP32 <-> MM32 Internal UART2 (IO16/17) */}
              <path
                d={PATH_ESP32_HID}
                fill="none"
                stroke={
                  esp32Status === "HEALTHY" && hidStatus === "HEALTHY"
                    ? "var(--accent)"
                    : "var(--tertiary)"
                }
                strokeWidth={1.8}
                strokeDasharray="4 4"
                strokeOpacity={0.7}
              />
              {esp32Status === "HEALTHY" && hidStatus === "HEALTHY" && (
                <circle r={2.8} fill="var(--accent)" filter="url(#packet-glow)">
                  <animateMotion dur="1.4s" repeatCount="indefinite">
                    <mpath href="#mp-esp32-hid" />
                  </animateMotion>
                </circle>
              )}
              <g transform="translate(495, 160)">
                <rect
                  x={-48}
                  y={-9}
                  width={96}
                  height={18}
                  rx={9}
                  fill="var(--glass-strong)"
                  stroke="var(--line)"
                  strokeWidth={0.8}
                />
                <text textAnchor="middle" y={3} fontSize={8.5} fontFamily="ui-monospace, monospace" fill="var(--muted)">
                  UART2 IO16/17
                </text>
              </g>

              {/* Trace 4: MM32 -> 16-DOF Servos */}
              <path
                d={PATH_HID_SERVOS}
                fill="none"
                stroke={servoStatus === "HEALTHY" ? "var(--purple)" : "var(--tertiary)"}
                strokeWidth={servoStatus === "HEALTHY" ? 2.6 : 1.6}
                strokeOpacity={servoStatus === "HEALTHY" ? 0.72 : 0.35}
              />
              {servoStatus === "HEALTHY" && (
                <>
                  <path
                    d={PATH_HID_SERVOS}
                    fill="none"
                    stroke="var(--purple)"
                    strokeWidth={2.4}
                    className="diag-flow-dash"
                  />
                  <circle r={3.6} fill="var(--purple)" filter="url(#packet-glow)">
                    <animateMotion dur="1.6s" repeatCount="indefinite">
                      <mpath href="#mp-hid-servos" />
                    </animateMotion>
                  </circle>
                </>
              )}
              <g transform="translate(598, 194)">
                <rect
                  x={-44}
                  y={-10}
                  width={88}
                  height={20}
                  rx={10}
                  fill="var(--glass-strong)"
                  stroke="var(--line)"
                  strokeWidth={0.8}
                />
                <text
                  textAnchor="middle"
                  y={3.5}
                  fontSize={9}
                  fontWeight={600}
                  fill={servoStatus === "HEALTHY" ? "var(--purple)" : "var(--muted)"}
                >
                  16路 TTL 总线
                </text>
              </g>

              {/* Trace 5: Host -> Wi-Fi Radar Hub */}
              <path
                d={PATH_HOST_WIFI}
                fill="none"
                stroke={wifiStatus === "HEALTHY" || scanStage === 3 ? "var(--accent-2)" : "var(--tertiary)"}
                strokeWidth={wifiStatus === "HEALTHY" || scanStage === 3 ? 2.6 : 1.6}
                strokeOpacity={wifiStatus === "HEALTHY" || scanStage === 3 ? 0.7 : 0.35}
              />
              {(wifiStatus === "HEALTHY" || scanStage === 3) && (
                <>
                  <path
                    d={PATH_HOST_WIFI}
                    fill="none"
                    stroke="var(--accent-2)"
                    strokeWidth={2.4}
                    className={scanStage === 3 ? "diag-flow-dash-fast" : "diag-flow-dash"}
                  />
                  <circle r={3.6} fill="var(--accent-2)" filter="url(#packet-glow)">
                    <animateMotion dur={scanStage === 3 ? "0.85s" : "1.9s"} repeatCount="indefinite">
                      <mpath href="#mp-host-wifi" />
                    </animateMotion>
                  </circle>
                </>
              )}
              <g transform="translate(274, 336)">
                <rect
                  x={-52}
                  y={-10}
                  width={104}
                  height={20}
                  rx={10}
                  fill="var(--glass-strong)"
                  stroke="var(--line)"
                  strokeWidth={0.8}
                />
                <text
                  textAnchor="middle"
                  y={3.5}
                  fontSize={9}
                  fontWeight={600}
                  fill={wifiStatus === "HEALTHY" ? "var(--accent-2)" : "var(--muted)"}
                >
                  TCP 9028 + UDP
                </text>
              </g>

              {/* Dynamic Traces: Wi-Fi Hub -> Online Robots */}
              {visibleRobots.length === 0 ? (
                <path
                  d="M 546 376 L 650 376"
                  fill="none"
                  stroke="var(--tertiary)"
                  strokeWidth={1.5}
                  strokeDasharray="4 4"
                  strokeOpacity={0.5}
                />
              ) : (
                visibleRobots.map((robot, idx) => {
                  const targetY = robotAnchorY(idx, visibleRobots.length);
                  const d = `M 546 376 C 594 376, 602 ${targetY}, 650 ${targetY}`;
                  const mpId = `mp-wifi-robot-${idx}`;
                  return (
                    <g key={robot.ip}>
                      <path
                        d={d}
                        fill="none"
                        stroke="var(--accent-2)"
                        strokeWidth={2.2}
                        strokeOpacity={0.68}
                      />
                      <path
                        d={d}
                        fill="none"
                        stroke="var(--accent-2)"
                        strokeWidth={2}
                        className="diag-flow-dash"
                      />
                      <circle r={3.2} fill="var(--accent-2)" filter="url(#packet-glow)">
                        <animateMotion
                          dur={`${1.4 + idx * 0.28}s`}
                          repeatCount="indefinite"
                        >
                          <mpath href={`#${mpId}`} />
                        </animateMotion>
                      </circle>
                    </g>
                  );
                })
              )}

              {/* ===== HARDWARE CHIP NODES ===== */}

              {/* NODE 1: PC Host Studio */}
              <g
                transform="translate(26, 174)"
                className="cursor-pointer"
                onClick={() => selectNode("host")}
                onMouseEnter={() => setHoveredNodeId("host")}
                onMouseLeave={() => setHoveredNodeId(null)}
              >
                {isSelected("host") && (
                  <rect
                    x={-4}
                    y={-4}
                    width={204}
                    height={124}
                    rx={19}
                    fill="none"
                    stroke="var(--accent)"
                    strokeWidth={1.8}
                    opacity={0.75}
                  />
                )}
                <rect
                  x={0}
                  y={0}
                  width={196}
                  height={116}
                  rx={16}
                  fill="var(--glass-strong)"
                  stroke={isSelected("host") || isHovered("host") ? "var(--accent)" : "var(--specular)"}
                  strokeWidth={isSelected("host") ? 1.6 : 1}
                />
                {/* Top specular accent bar */}
                <rect x={16} y={0} width={74} height={3} rx={1.5} fill="var(--accent)" />
                {/* Right-edge physical port pins */}
                <circle cx={196} cy={40} r={4} fill="var(--card)" stroke="var(--accent)" strokeWidth={1.8} />
                <circle cx={196} cy={58} r={4} fill="var(--card)" stroke="var(--warn)" strokeWidth={1.8} />
                <circle cx={196} cy={76} r={4} fill="var(--card)" stroke="var(--accent-2)" strokeWidth={1.8} />

                <text x={16} y={24} fontSize={9} fontFamily="ui-monospace, monospace" fill="var(--accent)" fontWeight={700}>
                  HOST WORKSTATION
                </text>
                <text x={16} y={44} fontSize={13.5} fontWeight={700} fill="var(--text)">
                  Hiwonder Studio
                </text>
                <text x={16} y={62} fontSize={10} fill="var(--muted)">
                  双 USB 控制 + 双模局域网中枢
                </text>

                {/* Port status pills inside host card */}
                <g transform="translate(16, 76)">
                  <rect width={52} height={22} rx={7} fill="var(--fill)" />
                  <circle cx={10} cy={11} r={3} fill={STATUS_COLOR[esp32Status]} />
                  <text x={17} y={14.5} fontSize={9} fontFamily="ui-monospace, monospace" fill="var(--text)">
                    COM
                  </text>

                  <rect x={58} width={50} height={22} rx={7} fill="var(--fill)" />
                  <circle cx={68} cy={11} r={3} fill={STATUS_COLOR[hidStatus]} />
                  <text x={75} y={14.5} fontSize={9} fontFamily="ui-monospace, monospace" fill="var(--text)">
                    HID
                  </text>

                  <rect x={114} width={52} height={22} rx={7} fill="var(--fill)" />
                  <circle cx={124} cy={11} r={3} fill={STATUS_COLOR[wifiStatus]} />
                  <text x={131} y={14.5} fontSize={9} fontFamily="ui-monospace, monospace" fill="var(--text)">
                    LAN
                  </text>
                </g>
              </g>

              {/* NODE 2: ESP32 Master Board */}
              <g
                transform="translate(330, 44)"
                className="cursor-pointer"
                onClick={() => selectNode("esp32")}
                onMouseEnter={() => setHoveredNodeId("esp32")}
                onMouseLeave={() => setHoveredNodeId(null)}
              >
                {(isSelected("esp32") || scanStage === 1) && (
                  <rect
                    x={-4}
                    y={-4}
                    width={224}
                    height={98}
                    rx={18}
                    fill="none"
                    stroke="var(--accent)"
                    strokeWidth={1.8}
                    opacity={0.75}
                  />
                )}
                <rect
                  x={0}
                  y={0}
                  width={216}
                  height={90}
                  rx={15}
                  fill="var(--glass-strong)"
                  stroke={
                    isSelected("esp32") || isHovered("esp32")
                      ? "var(--accent)"
                      : STATUS_COLOR[esp32Status]
                  }
                  strokeWidth={isSelected("esp32") ? 1.6 : 1.1}
                />
                <rect x={16} y={0} width={56} height={3} rx={1.5} fill={STATUS_COLOR[esp32Status]} />
                {/* Decorative IC pins */}
                {[28, 44, 60].map((y) => (
                  <rect key={`ep-${y}`} x={-3} y={y} width={3} height={7} rx={1} fill="var(--tertiary)" opacity={0.45} />
                ))}
                <circle cx={0} cy={44} r={4} fill="var(--card)" stroke={STATUS_COLOR[esp32Status]} strokeWidth={1.8} />
                <circle cx={108} cy={90} r={3.5} fill="var(--card)" stroke="var(--accent)" strokeWidth={1.5} />

                <text x={16} y={22} fontSize={9} fontFamily="ui-monospace, monospace" fill="var(--accent)" fontWeight={700}>
                  USB ① · MCU
                </text>
                <circle cx={196} cy={19} r={4} fill={STATUS_COLOR[esp32Status]} />
                {esp32Status === "HEALTHY" && (
                  <circle cx={196} cy={19} r={4} fill="none" stroke="var(--accent-2)" strokeWidth={1.5} className="diag-ping" />
                )}
                <text x={16} y={42} fontSize={13} fontWeight={700} fill="var(--text)">
                  ESP32 主控板
                </text>
                <text x={16} y={60} fontSize={10} fontFamily="ui-monospace, monospace" fill="var(--muted)">
                  {probeResult?.replReady
                    ? `${primaryPortName ?? "USB"} · ${probeResult.platform ?? "esp32"} · REPL OK`
                    : ports.length > 0
                      ? `${ports.length} 串口待握手`
                      : "未接入 USB 串口线"}
                </text>
                <text x={16} y={76} fontSize={9.5} fill="var(--tertiary)">
                  {probeResult?.replReady
                    ? `板载脚本 ${probeResult.files.length} 个 · MicroPython`
                    : "CH340 / CP2102 · 配网与串流"}
                </text>
              </g>

              {/* NODE 3: MM32F103 Servo Sub-Board */}
              <g
                transform="translate(330, 186)"
                className="cursor-pointer"
                onClick={() => selectNode("hid")}
                onMouseEnter={() => setHoveredNodeId("hid")}
                onMouseLeave={() => setHoveredNodeId(null)}
              >
                {(isSelected("hid") || scanStage === 2) && (
                  <rect
                    x={-4}
                    y={-4}
                    width={224}
                    height={98}
                    rx={18}
                    fill="none"
                    stroke="var(--warn)"
                    strokeWidth={1.8}
                    opacity={0.75}
                  />
                )}
                <rect
                  x={0}
                  y={0}
                  width={216}
                  height={90}
                  rx={15}
                  fill="var(--glass-strong)"
                  stroke={
                    isSelected("hid") || isHovered("hid")
                      ? "var(--warn)"
                      : STATUS_COLOR[hidStatus]
                  }
                  strokeWidth={isSelected("hid") ? 1.6 : 1.1}
                />
                <rect x={16} y={0} width={56} height={3} rx={1.5} fill={STATUS_COLOR[hidStatus]} />
                <circle cx={0} cy={46} r={4} fill="var(--card)" stroke={STATUS_COLOR[hidStatus]} strokeWidth={1.8} />
                <circle cx={216} cy={46} r={4} fill="var(--card)" stroke="var(--purple)" strokeWidth={1.8} />
                <circle cx={108} cy={0} r={3.5} fill="var(--card)" stroke="var(--accent)" strokeWidth={1.5} />

                <text x={16} y={22} fontSize={9} fontFamily="ui-monospace, monospace" fill="var(--warn)" fontWeight={700}>
                  USB ② · 0x0483:0x5750
                </text>
                <circle cx={196} cy={19} r={4} fill={STATUS_COLOR[hidStatus]} />
                {hidStatus === "HEALTHY" && (
                  <circle cx={196} cy={19} r={4} fill="none" stroke="var(--accent-2)" strokeWidth={1.5} className="diag-ping" />
                )}
                <text x={16} y={42} fontSize={13} fontWeight={700} fill="var(--text)">
                  MM32 舵机驱动板
                </text>
                <text x={16} y={60} fontSize={10} fontFamily="ui-monospace, monospace" fill="var(--muted)">
                  {hidDevices.length > 0
                    ? `HID 就绪 · ${hidDevices.length} 端点 · 16MB Flash`
                    : "未接入 USB-HID 线"}
                </text>
                <text x={16} y={76} fontSize={9.5} fill="var(--tertiary)">
                  动作烧录 / 手掰示教 / 零位校准
                </text>
              </g>

              {/* NODE 4: 16-DOF Servo Actuator Matrix */}
              <g
                transform="translate(650, 74)"
                className="cursor-pointer"
                onClick={() => selectNode("servos")}
                onMouseEnter={() => setHoveredNodeId("servos")}
                onMouseLeave={() => setHoveredNodeId(null)}
              >
                {isSelected("servos") && (
                  <rect
                    x={-4}
                    y={-4}
                    width={242}
                    height={156}
                    rx={19}
                    fill="none"
                    stroke="var(--purple)"
                    strokeWidth={1.8}
                    opacity={0.75}
                  />
                )}
                <rect
                  x={0}
                  y={0}
                  width={234}
                  height={148}
                  rx={16}
                  fill="var(--glass-strong)"
                  stroke={isSelected("servos") || isHovered("servos") ? "var(--purple)" : "var(--specular)"}
                  strokeWidth={isSelected("servos") ? 1.6 : 1.1}
                />
                <rect x={16} y={0} width={72} height={3} rx={1.5} fill="var(--purple)" />
                <circle cx={0} cy={74} r={4} fill="var(--card)" stroke="var(--purple)" strokeWidth={1.8} />

                <text x={16} y={22} fontSize={9} fontFamily="ui-monospace, monospace" fill="var(--purple)" fontWeight={700}>
                  ACTUATOR MATRIX · 16-DOF
                </text>
                <text x={16} y={42} fontSize={13} fontWeight={700} fill="var(--text)">
                  LX-824HV 总线舵机组
                </text>
                <text x={16} y={58} fontSize={9.5} fontFamily="ui-monospace, monospace" fill="var(--muted)">
                  0..1000 → 0°–240° (0.24°/unit)
                </text>

                {/* Live 16-Servo LED Matrix (8x2) */}
                <g transform="translate(16, 72)">
                  {SERVO_LED_COLORS.map((col, idx) => {
                    const colIdx = idx % 8;
                    const rowIdx = Math.floor(idx / 8);
                    const x = colIdx * 25.5;
                    const y = rowIdx * 31;
                    const activePulse = servoStatus === "HEALTHY" && (pulsePhase + idx) % 6 === 0;
                    return (
                      <g key={idx} transform={`translate(${x}, ${y})`}>
                        <rect
                          width={21}
                          height={24}
                          rx={6}
                          fill="var(--fill)"
                          stroke={servoStatus === "HEALTHY" ? col : "var(--line)"}
                          strokeWidth={activePulse ? 1.4 : 0.7}
                          strokeOpacity={servoStatus === "HEALTHY" ? 0.75 : 0.4}
                        />
                        <circle
                          cx={10.5}
                          cy={7}
                          r={2.3}
                          fill={servoStatus === "HEALTHY" ? col : "var(--tertiary)"}
                          opacity={activePulse ? 1 : 0.7}
                        />
                        <text
                          x={10.5}
                          y={19}
                          textAnchor="middle"
                          fontSize={8}
                          fontFamily="ui-monospace, monospace"
                          fill="var(--muted)"
                        >
                          {idx + 1}
                        </text>
                      </g>
                    );
                  })}
                </g>
              </g>

              {/* NODE 5: Wi-Fi Dual-Mode Radar Hub */}
              <g
                transform="translate(330, 318)"
                className="cursor-pointer"
                onClick={() => selectNode("wifi")}
                onMouseEnter={() => setHoveredNodeId("wifi")}
                onMouseLeave={() => setHoveredNodeId(null)}
              >
                {(isSelected("wifi") || scanStage === 3) && (
                  <rect
                    x={-4}
                    y={-4}
                    width={224}
                    height={124}
                    rx={19}
                    fill="none"
                    stroke="var(--accent-2)"
                    strokeWidth={1.8}
                    opacity={0.75}
                  />
                )}
                <rect
                  x={0}
                  y={0}
                  width={216}
                  height={116}
                  rx={16}
                  fill="var(--glass-strong)"
                  stroke={
                    isSelected("wifi") || isHovered("wifi")
                      ? "var(--accent-2)"
                      : STATUS_COLOR[wifiStatus]
                  }
                  strokeWidth={isSelected("wifi") ? 1.6 : 1.1}
                />
                <rect x={16} y={0} width={68} height={3} rx={1.5} fill={STATUS_COLOR[wifiStatus]} />
                <circle cx={0} cy={58} r={4} fill="var(--card)" stroke={STATUS_COLOR[wifiStatus]} strokeWidth={1.8} />
                <circle cx={216} cy={58} r={4} fill="var(--card)" stroke={STATUS_COLOR[wifiStatus]} strokeWidth={1.8} />

                {/* Mini Animated Radar Scope inside hub */}
                <g transform="translate(174, 58)">
                  <circle r={26} fill="var(--fill)" stroke="var(--line)" strokeWidth={0.8} />
                  <circle r={17} fill="none" stroke="var(--line)" strokeWidth={0.6} strokeDasharray="2 2" />
                  <circle r={8} fill="none" stroke="var(--line)" strokeWidth={0.6} />
                  {(scanStage === 3 || wifiStatus === "HEALTHY") && (
                    <g className="diag-radar-spin">
                      <path d="M 0 0 L 0 -25 A 25 25 0 0 1 21.6 -12.5 Z" fill="url(#radar-sweep)" />
                      <line x1={0} y1={0} x2={0} y2={-25} stroke="var(--accent-2)" strokeWidth={1.2} />
                    </g>
                  )}
                  <circle r={2.5} fill={STATUS_COLOR[wifiStatus]} />
                </g>

                <text x={16} y={22} fontSize={9} fontFamily="ui-monospace, monospace" fill="var(--accent-2)" fontWeight={700}>
                  SMART LAN RADAR
                </text>
                <text x={16} y={42} fontSize={13} fontWeight={700} fill="var(--text)">
                  双模群控网桥
                </text>
                <text x={16} y={62} fontSize={10} fontFamily="ui-monospace, monospace" fill="var(--muted)">
                  {scannedSubnets[0] ?? "255.255.255.255"}
                </text>
                <text x={16} y={80} fontSize={9.5} fontFamily="ui-monospace, monospace" fill="var(--tertiary)">
                  TCP 9028 · UDP 9027
                </text>
                <text x={16} y={98} fontSize={9.5} fill={wifiStatus === "HEALTHY" ? "var(--accent-2)" : "var(--tertiary)"}>
                  {onlineRobots.length > 0
                    ? `发现 ${onlineRobots.length} 台 · 均 ${avgRttMs ?? 0}ms`
                    : "等待局域网响应..."}
                </text>
              </g>

              {/* NODE 6+: Dynamic Discovered Robots */}
              {visibleRobots.length === 0 ? (
                <g
                  transform="translate(650, 336)"
                  className="cursor-pointer"
                  onClick={() => selectNode("wifi")}
                >
                  <rect
                    width={234}
                    height={80}
                    rx={15}
                    fill="var(--glass-strong)"
                    stroke="var(--tertiary)"
                    strokeWidth={1.1}
                    strokeDasharray="5 4"
                    opacity={0.75}
                  />
                  <text x={117} y={35} textAnchor="middle" fontSize={12} fontWeight={600} fill="var(--muted)">
                    未发现无线在线节点
                  </text>
                  <text x={117} y={55} textAnchor="middle" fontSize={9.5} fill="var(--tertiary)">
                    请确认机器人开机并连接同一局域网
                  </text>
                </g>
              ) : (
                visibleRobots.map((robot, idx) => {
                  const cy = robotAnchorY(idx, visibleRobots.length);
                  const nodeId: NodeId = `robot:${robot.ip}`;
                  const active = isSelected(nodeId) || isHovered(nodeId);
                  return (
                    <g
                      key={robot.ip}
                      transform={`translate(650, ${cy - 26})`}
                      className="cursor-pointer"
                      onClick={() => selectNode(nodeId)}
                      onMouseEnter={() => setHoveredNodeId(nodeId)}
                      onMouseLeave={() => setHoveredNodeId(null)}
                    >
                      {isSelected(nodeId) && (
                        <rect
                          x={-3}
                          y={-3}
                          width={240}
                          height={58}
                          rx={15}
                          fill="none"
                          stroke="var(--accent-2)"
                          strokeWidth={1.6}
                        />
                      )}
                      <rect
                        width={234}
                        height={52}
                        rx={13}
                        fill="var(--glass-strong)"
                        stroke={active ? "var(--accent-2)" : "var(--specular)"}
                        strokeWidth={active ? 1.4 : 1}
                      />
                      <circle cx={0} cy={26} r={3.5} fill="var(--card)" stroke="var(--accent-2)" strokeWidth={1.6} />

                      {/* Online pulsing LED */}
                      <circle cx={18} cy={19} r={3.5} fill="var(--accent-2)" />
                      <circle cx={18} cy={19} r={3.5} fill="none" stroke="var(--accent-2)" strokeWidth={1.2} className="diag-ping" />

                      <text x={28} y={23} fontSize={11.5} fontWeight={700} fill="var(--text)">
                        {robot.deviceId ?? robot.ip}
                      </text>
                      <text
                        x={220}
                        y={22}
                        textAnchor="end"
                        fontSize={10.5}
                        fontFamily="ui-monospace, monospace"
                        fontWeight={700}
                        fill="var(--accent-2)"
                      >
                        {robot.rttMs}ms
                      </text>

                      <text x={16} y={40} fontSize={9.5} fontFamily="ui-monospace, monospace" fill="var(--muted)">
                        {robot.ip}
                      </text>

                      {/* Dual-protocol micro badges */}
                      {robot.supportsTcp && (
                        <g transform="translate(148, 30)">
                          <rect width={32} height={14} rx={5} fill="var(--accent-2-soft)" />
                          <text x={16} y={10} textAnchor="middle" fontSize={8} fontWeight={700} fill="var(--accent-2)">
                            TCP
                          </text>
                        </g>
                      )}
                      {robot.supportsUdp && (
                        <g transform="translate(184, 30)">
                          <rect width={34} height={14} rx={5} fill="var(--accent-soft)" />
                          <text x={17} y={10} textAnchor="middle" fontSize={8} fontWeight={700} fill="var(--accent)">
                            UDP
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })
              )}

              {extraRobotCount > 0 && (
                <text
                  x={767}
                  y={458}
                  textAnchor="middle"
                  fontSize={10}
                  fontFamily="ui-monospace, monospace"
                  fill="var(--accent-2)"
                >
                  + 另外 {extraRobotCount} 台在线设备（点击 Wi-Fi 节点查看全部）
                </text>
              )}
            </svg>
          </div>

          {/* Bottom Live Signal Meters Strip inside Topology Stage */}
          <div className="shrink-0 px-3 pb-2.5 pt-1 grid grid-cols-2 md:grid-cols-4 gap-2 border-t border-[var(--line)] bg-[var(--glass)]">
            {[
              {
                label: "USB① 串口 REPL",
                value: probeResult?.replReady ? primaryPortName ?? "READY" : "IDLE",
                active: esp32Status === "HEALTHY",
                color: "var(--accent)",
                seed: 1,
              },
              {
                label: "USB② MM32 HID",
                value: hidDevices.length > 0 ? "0483:5750" : "IDLE",
                active: hidStatus === "HEALTHY",
                color: "var(--warn)",
                seed: 3,
              },
              {
                label: "16-DOF 舵机总线",
                value: servoStatus === "HEALTHY" ? "16/16 CH" : "STANDBY",
                active: servoStatus === "HEALTHY",
                color: "var(--purple)",
                seed: 5,
              },
              {
                label: "LAN 双模延迟",
                value: avgRttMs !== null ? `${avgRttMs} ms` : "—",
                active: wifiStatus === "HEALTHY",
                color: "var(--accent-2)",
                seed: 7,
              },
            ].map((meter) => (
              <div
                key={meter.label}
                className="flex items-center justify-between gap-2 rounded-[10px] bg-[var(--fill)] px-2.5 py-1.5"
              >
                <div className="min-w-0">
                  <div className="text-[9.5px] text-[var(--tertiary)] truncate">{meter.label}</div>
                  <div
                    className="font-mono text-[11px] font-semibold truncate"
                    style={{ color: meter.active ? meter.color : "var(--muted)" }}
                  >
                    {meter.value}
                  </div>
                </div>
                {/* Mini Live Waveform Bars */}
                <div className="flex items-end gap-[2px] h-5 shrink-0">
                  {activityBars(meter.active, meter.seed).map((h, i) => (
                    <span
                      key={i}
                      className="w-[2.5px] rounded-full transition-all duration-500"
                      style={{
                        height: `${h}%`,
                        background: meter.active ? meter.color : "var(--tertiary)",
                        opacity: meter.active ? 0.85 : 0.25,
                      }}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Right: Floating Glass Telemetry Inspector Drawer */}
        <div className="ios-glass rounded-[20px] w-[312px] shrink-0 p-3.5 flex flex-col gap-3 overflow-y-auto">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text)]">
              <Layers className="h-3.5 w-3.5 text-[var(--accent)]" />
              节点深度遥测
            </span>
            <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 font-mono text-[10px] text-[var(--muted)]">
              {selectedNodeLabel}
            </span>
          </div>

          {/* HOST OVERVIEW */}
          {selectedNodeId === "host" && (
            <div className="space-y-3">
              <div className="ios-card p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text)]">
                    <ShieldCheck className="h-4 w-4 text-[var(--accent)]" /> 双线硬件接线规范
                  </span>
                </div>
                <div className="space-y-1.5 text-[11px] leading-relaxed text-[var(--muted)]">
                  <div className="rounded-[10px] bg-[var(--input-bg)] p-2">
                    <span className="font-semibold text-[var(--accent)]">USB ① 虚拟串口：</span>
                    直连 ESP32 主控板（CH340/CP2102），负责 MicroPython REPL、配网与有线实时串流。
                  </div>
                  <div className="rounded-[10px] bg-[var(--input-bg)] p-2">
                    <span className="font-semibold text-[var(--warn)]">USB ② 免驱 HID：</span>
                    直连 MM32F103 小板（0x0483:0x5750），负责 16MB Flash 烧录、手掰示教与零位校准。
                  </div>
                  <div className="rounded-[10px] bg-[var(--input-bg)] p-2">
                    <span className="font-semibold text-[var(--accent-2)]">Wi-Fi 双模群控：</span>
                    自动识别本机 /24 网段，并行探测 TCP 9028 实时姿态 + UDP 9027/9025 广播。
                  </div>
                </div>
              </div>

              <div className="ios-card p-3 space-y-2">
                <div className="text-[11px] font-semibold text-[var(--text)]">快捷跳转工作区</div>
                <div className="grid grid-cols-1 gap-1.5">
                  <button
                    type="button"
                    onClick={() => onNavigateTab("actions")}
                    className="ios-btn w-full justify-between"
                  >
                    <span className="flex items-center gap-1.5">
                      <Zap className="h-3.5 w-3.5 text-[var(--purple)]" /> 动作与 3D 物理仿真
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-[var(--muted)]" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateTab("fleet")}
                    className="ios-btn w-full justify-between"
                  >
                    <span className="flex items-center gap-1.5">
                      <Radio className="h-3.5 w-3.5 text-[var(--accent-2)]" /> 多机群控与节目编排
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-[var(--muted)]" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateTab("esp32")}
                    className="ios-btn w-full justify-between"
                  >
                    <span className="flex items-center gap-1.5">
                      <Cpu className="h-3.5 w-3.5 text-[var(--accent)]" /> ESP32 配网与脚本管理
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-[var(--muted)]" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ESP32 INSPECTOR */}
          {selectedNodeId === "esp32" && (
            <div className="space-y-3">
              <div className="ios-card p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text)]">
                    <Cpu className="h-4 w-4 text-[var(--accent)]" /> ESP32 串口链路
                  </span>
                  <StatusPill status={esp32Status} compact />
                </div>

                <div className="space-y-1.5 rounded-[10px] bg-[var(--input-bg)] p-2.5 font-mono text-[11px]">
                  <div className="flex justify-between">
                    <span className="text-[var(--tertiary)]">PORT</span>
                    <span className="text-[var(--text)]">{primaryPortName ?? "未检出"}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--tertiary)]">PLATFORM</span>
                    <span className="text-[var(--text)]">{probeResult?.platform ?? "—"}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--tertiary)]">CHIP UID</span>
                    <span className="text-[var(--text)] truncate max-w-[140px]">
                      {probeResult?.uniqueIdHex ?? "—"}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--tertiary)]">REPL</span>
                    <span style={{ color: probeResult?.replReady ? "var(--accent-2)" : "var(--muted)" }}>
                      {probeResult?.replReady ? "READY (115200)" : "NO RESPONSE"}
                    </span>
                  </div>
                </div>

                {probeResult && probeResult.files.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[10px] font-medium text-[var(--muted)]">
                      板载文件 ({probeResult.files.length})
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {probeResult.files.map((f) => (
                        <span
                          key={f}
                          className="rounded-md bg-[var(--fill)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text)]"
                        >
                          {f}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-1.5 pt-1">
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => void runSingleProbe("esp32")}
                    className="ios-btn justify-center"
                  >
                    <RefreshCw className={`h-3 w-3 ${scanStage === 1 ? "animate-spin" : ""}`} />
                    单路重测
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateTab("esp32")}
                    className="ios-btn ios-btn-primary justify-center"
                  >
                    前往配网 <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* MM32 HID INSPECTOR */}
          {selectedNodeId === "hid" && (
            <div className="space-y-3">
              <div className="ios-card p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text)]">
                    <Usb className="h-4 w-4 text-[var(--warn)]" /> MM32F103 USB-HID
                  </span>
                  <StatusPill status={hidStatus} compact />
                </div>

                <div className="space-y-1.5 rounded-[10px] bg-[var(--input-bg)] p-2.5 font-mono text-[11px]">
                  <div className="flex justify-between">
                    <span className="text-[var(--tertiary)]">TARGET VID:PID</span>
                    <span className="text-[var(--warn)]">0x0483:0x5750</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--tertiary)]">USAGE PAGE</span>
                    <span className="text-[var(--text)]">0x008C / 0x0001</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--tertiary)]">ENDPOINTS</span>
                    <span className="text-[var(--text)]">{hidDevices.length} 个</span>
                  </div>
                </div>

                {hidDevices.length > 0 && (
                  <div className="space-y-1">
                    {hidDevices.map((h, i) => (
                      <div
                        key={i}
                        className="rounded-[10px] bg-[var(--fill)] px-2.5 py-1.5 text-[10px] leading-snug"
                      >
                        <div className="font-semibold text-[var(--text)] truncate">
                          {h.productName || "Hiwonder HID"}
                        </div>
                        <div className="font-mono text-[var(--tertiary)] truncate">{h.path}</div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap gap-1">
                  {["16MB Flash 烧录", "手掰示教 CMD20", "零位校准 CMD22"].map((cap) => (
                    <span
                      key={cap}
                      className="rounded-full px-2 py-0.5 text-[10px]"
                      style={{ background: "var(--warn-soft)", color: "var(--warn)" }}
                    >
                      {cap}
                    </span>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-1.5 pt-1">
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => void runSingleProbe("hid")}
                    className="ios-btn justify-center"
                  >
                    <RefreshCw className={`h-3 w-3 ${scanStage === 2 ? "animate-spin" : ""}`} />
                    单路重测
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateTab("actions")}
                    className="ios-btn ios-btn-warn justify-center"
                  >
                    前往动作台 <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 16-DOF SERVO MATRIX INSPECTOR */}
          {selectedNodeId === "servos" && (
            <div className="space-y-3">
              <div className="ios-card p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text)]">
                    <Zap className="h-4 w-4 text-[var(--purple)]" /> 16 路高压串行舵机
                  </span>
                  <StatusPill status={servoStatus} compact />
                </div>

                <div className="space-y-1.5 rounded-[10px] bg-[var(--input-bg)] p-2.5 font-mono text-[11px]">
                  <div className="flex justify-between">
                    <span className="text-[var(--tertiary)]">MODEL</span>
                    <span className="text-[var(--text)]">LX-824HV / LX-16A</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--tertiary)]">STROKE</span>
                    <span className="text-[var(--purple)]">0–240° (0.24°/unit)</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--tertiary)]">LEG CHAIN</span>
                    <span className="text-[var(--text)]">5-DOF · ID1/9 踝侧摆</span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  {SERVO_LED_GROUPS.map((g) => (
                    <div
                      key={g.label}
                      className="flex items-center justify-between rounded-[10px] bg-[var(--fill)] px-2.5 py-1.5 text-[11px]"
                    >
                      <span className="flex items-center gap-1.5 font-medium text-[var(--text)]">
                        <span className="h-2 w-2 rounded-full" style={{ background: g.color }} />
                        {g.label}
                      </span>
                      <span className="font-mono text-[10px] text-[var(--muted)]">{g.range}</span>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => onNavigateTab("actions")}
                  className="ios-btn ios-btn-primary w-full justify-center"
                >
                  前往 3D 物理与关节调试 <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* WIFI HUB OR SELECTED ROBOT INSPECTOR */}
          {(selectedNodeId === "wifi" || selectedNodeId.startsWith("robot:")) && (
            <div className="space-y-3">
              <div className="ios-card p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text)]">
                    <Wifi className="h-4 w-4 text-[var(--accent-2)]" />
                    {selectedRobot ? selectedRobot.deviceId ?? selectedRobot.ip : "双模局域网机群"}
                  </span>
                  <StatusPill status={wifiStatus} compact />
                </div>

                {scannedSubnets.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {scannedSubnets.map((sub) => (
                      <span
                        key={sub}
                        className="rounded-full px-2 py-0.5 font-mono text-[10px]"
                        style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                      >
                        {sub}
                      </span>
                    ))}
                    {smartScan && (
                      <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 font-mono text-[10px] text-[var(--muted)]">
                        {(smartScan.elapsedMs / 1000).toFixed(1)}s
                      </span>
                    )}
                  </div>
                )}

                <div className="space-y-1.5 max-h-[210px] overflow-y-auto pr-0.5">
                  {onlineRobots.length === 0 ? (
                    <div className="rounded-[10px] bg-[var(--input-bg)] p-3 text-center text-[11px] text-[var(--tertiary)]">
                      暂未发现局域网在线节点
                    </div>
                  ) : (
                    onlineRobots.map((r) => {
                      const focused = selectedRobot?.ip === r.ip;
                      const inRoster = roster.some(
                        (item) =>
                          item.ip === r.ip ||
                          (r.mac && item.esp32Id?.toUpperCase() === r.mac.toUpperCase())
                      );
                      return (
                        <div
                          key={r.ip}
                          onClick={() => selectNode(`robot:${r.ip}`)}
                          className="cursor-pointer rounded-[10px] bg-[var(--input-bg)] p-2 space-y-1 border transition-colors"
                          style={{
                            borderColor: focused ? "var(--accent-2)" : "transparent",
                          }}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="font-mono text-[11px] font-semibold text-[var(--text)] truncate">
                              {r.deviceId ?? r.ip}
                            </span>
                            <span className="font-mono text-[10px] font-bold text-[var(--accent-2)]">
                              {r.rttMs}ms
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-1 text-[10px] text-[var(--muted)]">
                            <span className="font-mono truncate">
                              {r.ip}
                              {r.mac ? ` · ${r.mac.replace(/:/g, "").slice(-4)}` : ""}
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              {r.supportsTcp && (
                                <span
                                  className="rounded px-1 text-[9px] font-bold"
                                  style={{ background: "var(--accent-2-soft)", color: "var(--accent-2)" }}
                                >
                                  TCP
                                </span>
                              )}
                              {r.supportsUdp && (
                                <span
                                  className="rounded px-1 text-[9px] font-bold"
                                  style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                                >
                                  UDP
                                </span>
                              )}
                              {inRoster && (
                                <CheckCircle2 className="h-3 w-3 text-[var(--accent-2)]" />
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="grid grid-cols-2 gap-1.5 pt-1">
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => void runSingleProbe("wifi")}
                    className="ios-btn justify-center"
                  >
                    <RefreshCw className={`h-3 w-3 ${scanStage === 3 ? "animate-spin" : ""}`} />
                    重扫局域网
                  </button>
                  {onlineRobots.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => void handleImportNewRobots()}
                      className="ios-btn ios-btn-success justify-center"
                    >
                      <Plus className="h-3.5 w-3.5" /> 一键入库
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onNavigateTab("fleet")}
                      className="ios-btn justify-center"
                    >
                      前往群控 <ArrowRight className="h-3 w-3" />
                    </button>
                  )}
                </div>
                {onlineRobots.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab("fleet")}
                    className="ios-btn w-full justify-center"
                  >
                    前往多机群控台 <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Compact System Summary Footer inside Drawer */}
          <div className="mt-auto rounded-[12px] bg-[var(--fill)] px-3 py-2 flex items-center justify-between text-[10px] text-[var(--muted)]">
            <span className="flex items-center gap-1.5">
              <HardDrive className="h-3 w-3 text-[var(--accent)]" />
              群控台账已登记
            </span>
            <span className="font-mono font-semibold text-[var(--text)]">{roster.length} 台</span>
          </div>
        </div>
      </div>

      {/* ===== Bottom Collapsible Diagnostic Console Strip ===== */}
      <div className="ios-glass rounded-[16px] px-3.5 py-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Terminal className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
            <span className="shrink-0 text-xs font-semibold text-[var(--text)]">探针终端</span>
            <span className="shrink-0 rounded-full bg-[var(--fill)] px-2 py-0.5 font-mono text-[10px] text-[var(--muted)]">
              {diagLogs.length}
            </span>
            {running ? (
              <div className="flex items-center gap-2 min-w-0 flex-1 max-w-[360px]">
                <div className="h-1.5 flex-1 rounded-full bg-[var(--fill)] overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${Math.max(18, scanStage * 33)}%`,
                      background: "var(--accent)",
                    }}
                  />
                </div>
                <span className="font-mono text-[10px] text-[var(--accent)] shrink-0">
                  STAGE {scanStage}/3
                </span>
              </div>
            ) : (
              !logsExpanded &&
              diagLogs.length > 0 && (
                <span
                  className={`min-w-0 truncate font-mono text-[11px] ${logTone(
                    diagLogs[diagLogs.length - 1]
                  )}`}
                >
                  {diagLogs[diagLogs.length - 1]}
                </span>
              )
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {diagLogs.length > 0 && (
              <button
                type="button"
                onClick={() => void handleCopyLogs()}
                className="ios-btn px-2 py-1 text-[11px]"
                title="复制全部自检日志"
              >
                <Copy className="h-3 w-3" />
                {copiedLogs ? "已复制" : "复制"}
              </button>
            )}
            <button
              type="button"
              onClick={() => setLogsExpanded((v) => !v)}
              className="ios-btn px-2.5 py-1 text-[11px]"
            >
              {logsExpanded ? (
                <>
                  收起 <ChevronDown className="h-3.5 w-3.5" />
                </>
              ) : (
                <>
                  展开日志 <ChevronUp className="h-3.5 w-3.5" />
                </>
              )}
            </button>
          </div>
        </div>

        {logsExpanded && (
          <div
            ref={logsScrollRef}
            className="mt-2 max-h-32 overflow-y-auto rounded-[12px] bg-[var(--input-bg)] p-2.5 font-mono text-[11px] leading-relaxed space-y-0.5 select-text"
          >
            {diagLogs.length === 0 ? (
              <div className="text-[var(--tertiary)]">暂无探针日志...</div>
            ) : (
              diagLogs.map((line, idx) => (
                <div key={idx} className={logTone(line)}>
                  {line}
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};
