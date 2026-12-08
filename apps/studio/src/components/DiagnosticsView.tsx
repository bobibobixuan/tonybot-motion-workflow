import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowRight,
  Cable,
  Cpu,
  Layers,
  Network,
  Plus,
  Radio,
  RefreshCw,
  Sliders,
  Terminal,
  Zap,
} from "lucide-react";
import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  type Edge,
  type Node,
} from "@xyflow/react";
import { sound } from "../lib/sound";
import { api, isTauriRuntime } from "../lib/tauri";
import type {
  DeviceRosterItem,
  DiscoveredDevice,
  HidDeviceCandidate,
  SerialPortInfoDto,
  SerialProbeResult,
} from "../types/studio";

interface Props {
  roster: DeviceRosterItem[];
  onRosterChange: (next: DeviceRosterItem[]) => void;
  onNavigateTab: (tab: "esp32" | "actions" | "fleet") => void;
}

export const DiagnosticsView: React.FC<Props> = ({
  roster,
  onRosterChange,
  onNavigateTab,
}) => {
  const [running, setRunning] = useState<boolean>(false);
  const [ports, setPorts] = useState<SerialPortInfoDto[]>([]);
  const [probeResult, setProbeResult] = useState<SerialProbeResult | null>(null);
  const [hidDevices, setHidDevices] = useState<HidDeviceCandidate[]>([]);
  const [onlineRobots, setOnlineRobots] = useState<DiscoveredDevice[]>([]);
  const [diagLogs, setDiagLogs] = useState<string[]>([]);
  const [lastRunAt, setLastRunAt] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const appendLog = (msg: string) => {
    setDiagLogs((prev) => [...prev, `[${new Date().toLocaleTimeString()}] ${msg}`]);
  };

  const runAllDiagnostics = async () => {
    sound.ping();
    if (!isTauriRuntime()) {
      appendLog("提示：纯浏览器预览模式下硬件探针不可用，请在 Tauri 桌面程序中执行。");
      return;
    }

    setRunning(true);
    setDiagLogs([]);
    appendLog(">>> 开始执行全系统链路自检与硬件探针...");

    // 1. ESP32 串口自检
    try {
      appendLog("[1/3] 正在扫描串口并探针 ESP32 MicroPython REPL...");
      const portList = await api.esp32ListPorts();
      setPorts(portList);
      appendLog(`  发现 ${portList.length} 个可用串口设备。`);

      const preferred = portList.find((p) => p.likelyEsp32) ?? portList[0];
      if (preferred) {
        appendLog(`  对候选端口 ${preferred.portName} 进行 REPL 同步探测...`);
        const probe = await api.esp32Probe(preferred.portName, 115200, false);
        setProbeResult(probe);
        if (probe.replReady) {
          appendLog(
            `  [ESP32 正常] REPL 已就绪, 芯片平台=${probe.platform ?? "未知"}, 板载文件=${probe.files.length} 个`
          );
        } else {
          appendLog(`  [ESP32 响应异常] 串口已开启但未获得有效 REPL 提示符。`);
        }
      } else {
        setProbeResult(null);
        appendLog("  [ESP32 离线] 未检测到已插入的 USB 串口设备。");
      }
    } catch (e) {
      appendLog(`  [ESP32 探测错误] ${String(e)}`);
    }

    // 2. USB-HID 舵机板自检
    try {
      appendLog("[2/3] 正在枚举底层上位机舵机小板 (USB-HID)...");
      const hids = await api.hidProbeCandidates();
      setHidDevices(hids);
      if (hids.length > 0) {
        appendLog(`  [USB-HID 正常] 发现 ${hids.length} 个匹配的舵机小板设备:`);
        hids.forEach((h) => {
          const vid = h.vendorId ? `0x${h.vendorId.toString(16)}` : "未知";
          const pid = h.productId ? `0x${h.productId.toString(16)}` : "未知";
          appendLog(`    - ${h.productName || "未知设备"} (VID:${vid} PID:${pid})`);
        });
      } else {
        appendLog("  [USB-HID 离线] 未发现匹配 0x0483 等幻尔舵机控制小板的 HID 端点。");
      }
    } catch (e) {
      appendLog(`  [USB-HID 探测错误] ${String(e)}`);
    }

    // 3. 局域网 UDP 群控探活
    try {
      appendLog("[3/3] 正在局域网广播扫描在线机器人 (UDP 9025/9027)...");
      const discovered = await api.fleetScanRobots(1200, "255.255.255.255");
      setOnlineRobots(discovered);
      if (discovered.length > 0) {
        appendLog(`  [群控网络 正常] 发现 ${discovered.length} 台在线机器人:`);
        discovered.forEach((d) => {
          appendLog(`    - IP: ${d.ip} | 响应: ${d.rawReply.trim()} | RTT: ${d.rttMs}ms`);
        });
      } else {
        appendLog("  [群控网络] 未收到局域网机器人探针响应 (请确认 ESP32 已开机并连接同局域网)。");
      }
    } catch (e) {
      appendLog(`  [群控网络 错误] ${String(e)}`);
    }

    setLastRunAt(new Date().toLocaleTimeString());
    appendLog("<<< 全系统自检流程执行完毕。");
    sound.success();
    setRunning(false);
  };

  useEffect(() => {
    void runAllDiagnostics();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleImportNewRobots = async () => {
    sound.click();
    const existingIps = new Set(roster.map((r) => r.ip));
    const newItems: DeviceRosterItem[] = onlineRobots
      .filter((d) => !existingIps.has(d.ip))
      .map((d, idx) => ({
        uid: `dev-scan-${Date.now()}-${idx}`,
        alias: `auto-unit-${d.ip.split(".").pop() || idx + 1}`,
        model: "Tonybot",
        ip: d.ip,
        esp32Id: `esp32-${d.ip}`,
        serialPortHint: "",
        groupTag: "ALL",
        enabled: true,
        lastCalibration: null,
        updatedAt: new Date().toISOString(),
      }));

    if (newItems.length === 0) {
      appendLog("所有在线机器人已在群控台账中，无新增导入。");
      return;
    }

    const nextRoster = [...roster, ...newItems];
    onRosterChange(nextRoster);
    if (isTauriRuntime()) {
      await api.fleetSaveRoster(nextRoster);
    }
    sound.success();
    appendLog(`已成功将 ${newItems.length} 台新机器人导入群控台账！`);
  };

  const esp32Status = probeResult?.replReady
    ? "HEALTHY"
    : ports.length > 0
    ? "DEGRADED"
    : "OFFLINE";

  const hidStatus = hidDevices.length > 0 ? "HEALTHY" : "OFFLINE";

  // Build ReactFlow Nodes & Edges dynamically
  const { nodes, edges } = useMemo(() => {
    const nList: Node[] = [];
    const eList: Edge[] = [];

    // Node 1: PC Host Workstation
    nList.push({
      id: "host",
      position: { x: 30, y: 155 },
      data: {
        label: (
          <div className="flex flex-col text-left">
            <span className="font-bold text-sky-400 flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5" /> PC 宿主机 Studio
            </span>
            <span className="text-[10px] text-slate-400">双 USB 独立引出控制端</span>
          </div>
        ),
      },
      style: {
        background: "rgba(15, 23, 42, 0.9)",
        border: "1px solid #38bdf8",
        borderRadius: "10px",
        padding: "8px 12px",
        boxShadow: "0 0 15px rgba(56,189,248,0.25)",
      },
    });

    // Node 2: ESP32 Serial Node (USB Cable 1)
    const esp32Color = esp32Status === "HEALTHY" ? "#34d399" : esp32Status === "DEGRADED" ? "#fbbf24" : "#ef4444";
    nList.push({
      id: "esp32",
      position: { x: 320, y: 30 },
      data: {
        label: (
          <div className="flex flex-col text-left">
            <span className="font-bold flex items-center gap-1.5" style={{ color: esp32Color }}>
              <Cpu className="w-3.5 h-3.5" /> ESP32 主控板 (独立 USB 串口)
            </span>
            <span className="text-[10px] text-slate-400">
              {probeResult?.replReady
                ? `${probeResult.platform} · REPL Ready`
                : ports.length > 0
                ? `${ports.length} 串口设备可用`
                : "未接入 USB 串口线"}
            </span>
          </div>
        ),
      },
      style: {
        background: "rgba(15, 23, 42, 0.9)",
        border: `1px solid ${esp32Color}`,
        borderRadius: "10px",
        padding: "8px 12px",
        boxShadow: `0 0 15px ${esp32Color}40`,
      },
    });

    // Edge 1: Host -> ESP32 via Independent USB Serial Cable
    eList.push({
      id: "e-host-esp32",
      source: "host",
      target: "esp32",
      animated: esp32Status === "HEALTHY",
      label: "USB 线 ① (COM 串口)",
      labelStyle: { fill: "#7dd3fc", fontSize: 10, fontWeight: 500 },
      labelBgStyle: { fill: "#0f172a", fillOpacity: 0.85 },
      labelBgPadding: [4, 2],
      labelBgBorderRadius: 4,
      style: { stroke: esp32Color, strokeWidth: 2 },
      markerEnd: { type: MarkerType.ArrowClosed, color: esp32Color },
    });

    // Node 3: HID Servo Sub-Board (USB Cable 2)
    const hidColor = hidStatus === "HEALTHY" ? "#34d399" : "#64748b";
    nList.push({
      id: "hid",
      position: { x: 320, y: 155 },
      data: {
        label: (
          <div className="flex flex-col text-left">
            <span className="font-bold flex items-center gap-1.5" style={{ color: hidColor }}>
              <Sliders className="w-3.5 h-3.5" /> MM32 舵机驱动小板 (独立 USB-HID)
            </span>
            <span className="text-[10px] text-slate-400">
              {hidDevices.length > 0 ? `${hidDevices[0]?.productName || "HID 连线就绪"}` : "未接入 USB-HID 线"}
            </span>
          </div>
        ),
      },
      style: {
        background: "rgba(15, 23, 42, 0.9)",
        border: `1px solid ${hidColor}`,
        borderRadius: "10px",
        padding: "8px 12px",
        boxShadow: `0 0 15px ${hidColor}40`,
      },
    });

    // Edge 2: Host -> HID via Independent USB-HID Cable
    eList.push({
      id: "e-host-hid",
      source: "host",
      target: "hid",
      animated: hidStatus === "HEALTHY",
      label: "USB 线 ② (USB-HID)",
      labelStyle: { fill: "#fde047", fontSize: 10, fontWeight: 500 },
      labelBgStyle: { fill: "#0f172a", fillOpacity: 0.85 },
      labelBgPadding: [4, 2],
      labelBgBorderRadius: 4,
      style: { stroke: hidColor, strokeWidth: 2 },
      markerEnd: { type: MarkerType.ArrowClosed, color: hidColor },
    });

    // Edge 3: ESP32 <-> HID Internal On-board Serial (UART2 TX2=IO17, RX2=IO16)
    eList.push({
      id: "e-esp32-hid",
      source: "esp32",
      target: "hid",
      animated: esp32Status === "HEALTHY" && hidStatus === "HEALTHY",
      label: "机体内部板间 UART2 (IO16/17)",
      labelStyle: { fill: "#94a3b8", fontSize: 9 },
      labelBgStyle: { fill: "#0f172a", fillOpacity: 0.85 },
      labelBgPadding: [3, 2],
      labelBgBorderRadius: 4,
      style: { stroke: "#64748b", strokeWidth: 1.5, strokeDasharray: "4 4" },
      markerEnd: { type: MarkerType.ArrowClosed, color: "#94a3b8" },
    });

    // Node 4: 16-channel Servo Actuator Group
    nList.push({
      id: "servos",
      position: { x: 640, y: 155 },
      data: {
        label: (
          <div className="flex flex-col text-left">
            <span className="font-bold text-cyan-400 flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5" /> 16 路高压串行总线舵机组
            </span>
            <span className="text-[10px] text-slate-400">
              LX-824HV · 机器人关节执行机构
            </span>
          </div>
        ),
      },
      style: {
        background: "rgba(15, 23, 42, 0.9)",
        border: "1px solid #06b6d4",
        borderRadius: "10px",
        padding: "8px 12px",
        boxShadow: "0 0 15px rgba(6, 182, 212, 0.25)",
      },
    });

    // Edge 4: HID -> Servos (16-ch Bus)
    eList.push({
      id: "e-hid-servos",
      source: "hid",
      target: "servos",
      animated: hidStatus === "HEALTHY",
      label: "16路并联驱动总线",
      labelStyle: { fill: "#06b6d4", fontSize: 9 },
      labelBgStyle: { fill: "#0f172a", fillOpacity: 0.85 },
      labelBgPadding: [3, 2],
      labelBgBorderRadius: 4,
      style: { stroke: "#06b6d4", strokeWidth: 2 },
      markerEnd: { type: MarkerType.ArrowClosed, color: "#06b6d4" },
    });

    // Node 5: UDP WiFi Broadcast Cloud
    nList.push({
      id: "wifi",
      position: { x: 320, y: 280 },
      data: {
        label: (
          <div className="flex flex-col text-left">
            <span className="font-bold text-emerald-400 flex items-center gap-1.5">
              <Radio className="w-3.5 h-3.5" /> UDP 群控广播网络
            </span>
            <span className="text-[10px] text-slate-400">255.255.255.255:9025 / 9027</span>
          </div>
        ),
      },
      style: {
        background: "rgba(15, 23, 42, 0.9)",
        border: "1px solid #10b981",
        borderRadius: "10px",
        padding: "8px 12px",
        boxShadow: "0 0 15px rgba(16, 185, 129, 0.25)",
      },
    });

    // Edge 5: Host -> WiFi
    eList.push({
      id: "e-host-wifi",
      source: "host",
      target: "wifi",
      animated: true,
      label: "Wi-Fi 无线网络",
      labelStyle: { fill: "#34d399", fontSize: 9 },
      labelBgStyle: { fill: "#0f172a", fillOpacity: 0.85 },
      labelBgPadding: [3, 2],
      labelBgBorderRadius: 4,
      style: { stroke: "#10b981", strokeWidth: 2 },
      markerEnd: { type: MarkerType.ArrowClosed, color: "#10b981" },
    });

    // Dynamic Nodes for Online Robots
    if (onlineRobots.length === 0) {
      nList.push({
        id: "no-robot",
        position: { x: 640, y: 280 },
        data: {
          label: (
            <div className="flex flex-col text-left">
              <span className="font-medium text-slate-400">无在线机器人</span>
              <span className="text-[10px] text-slate-500">等待机器人开机连网...</span>
            </div>
          ),
        },
        style: {
          background: "rgba(15, 23, 42, 0.6)",
          border: "1px dashed #475569",
          borderRadius: "8px",
          padding: "6px 10px",
        },
      });
      eList.push({
        id: "e-wifi-none",
        source: "wifi",
        target: "no-robot",
        style: { stroke: "#475569", strokeDasharray: "3 3" },
      });
    } else {
      onlineRobots.forEach((robot, idx) => {
        const robId = `robot-${robot.ip}`;
        nList.push({
          id: robId,
          position: { x: 640, y: 240 + idx * 75 },
          data: {
            label: (
              <div className="flex flex-col text-left">
                <span className="font-bold text-slate-100 flex items-center justify-between gap-2">
                  <span>{robot.ip}</span>
                  <span className="text-[10px] font-mono text-emerald-400">{robot.rttMs}ms</span>
                </span>
                <span className="text-[10px] text-slate-400">
                  {robot.model || "Tonybot"} · 在线就绪
                </span>
              </div>
            ),
          },
          style: {
            background: "rgba(15, 23, 42, 0.95)",
            border: "1px solid #34d399",
            borderRadius: "10px",
            padding: "8px 12px",
            boxShadow: "0 0 15px rgba(52, 211, 153, 0.3)",
          },
        });

        eList.push({
          id: `e-wifi-${robot.ip}`,
          source: "wifi",
          target: robId,
          animated: true,
          style: { stroke: "#34d399", strokeWidth: 2 },
          markerEnd: { type: MarkerType.ArrowClosed, color: "#34d399" },
        });
      });
    }

    return { nodes: nList, edges: eList };
  }, [esp32Status, hidStatus, ports, probeResult, hidDevices, onlineRobots]);

  return (
    <div className="flex flex-col gap-3 h-full overflow-hidden">
      {/* Top Header Card */}
      <div className="rounded-xl border border-sky-900/40 bg-slate-900/80 p-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0 shadow-lg">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-sky-500/20 to-emerald-500/20 border border-sky-500/40 flex items-center justify-center text-sky-400 shadow-[0_0_15px_rgba(56,189,248,0.25)]">
            <Network className="w-5 h-5 animate-pulse" />
          </div>
          <div>
            <div className="text-sm font-bold text-slate-100 flex items-center gap-2">
              全交互硬件链路态势拓扑 (Interactive Hardware Topology)
              {lastRunAt && (
                <span className="text-[11px] font-normal text-slate-400">
                  巡检时间: {lastRunAt}
                </span>
              )}
            </div>
            <div className="text-xs text-slate-400">
              基于 React Flow 的微动效拓扑图，点击节点可查看详情并一键穿梭各功能面板
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {onlineRobots.length > 0 && (
            <button
              onClick={handleImportNewRobots}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600/30 hover:bg-emerald-600/50 border border-emerald-500 text-emerald-200 text-xs font-medium transition cursor-pointer shadow-[0_0_12px_rgba(16,185,129,0.2)]"
            >
              <Plus className="w-3.5 h-3.5" /> 将 {onlineRobots.length} 台机器人导入台账
            </button>
          )}

          <button
            onClick={runAllDiagnostics}
            disabled={running}
            className="flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:bg-slate-800 text-white font-medium text-xs shadow-lg transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${running ? "animate-spin" : ""}`} />
            {running ? "正在巡检全系统..." : "全系统一键体检"}
          </button>
        </div>
      </div>

      {/* Physical Wiring Notice Banner */}
      <div className="flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-sky-950/40 border border-sky-800/60 text-xs text-sky-200 shadow-sm shrink-0">
        <Cable className="w-4 h-4 text-sky-400 shrink-0" />
        <span className="font-semibold text-sky-300">硬件物理接线说明：</span>
        <span className="text-slate-300">
          上位机与机器人之间是<b>各插一条独立的 USB 数据线</b>（共 2 条）：USB 线 ① 连 <b>ESP32 主控板</b>（串口/配网/MicroPython）；USB 线 ② 连 <b>MM32 舵机驱动板</b>（USB-HID/Flash 固化烧录/手掰示教/零位校准）。机器人机身内部两板通过 <b>UART2 (IO16/17)</b> 串口总线互联。
        </span>
      </div>

      {/* Main Grid: React Flow Interactive Canvas + Inspection Drawer */}
      <div className="flex-1 min-h-0 grid grid-cols-12 gap-3 overflow-hidden">
        {/* React Flow Topology Canvas (8 cols) */}
        <div className="col-span-12 lg:col-span-8 rounded-xl border border-slate-800 bg-slate-950/90 relative overflow-hidden flex flex-col shadow-inner">
          <div className="absolute top-2.5 left-3 z-10 text-[11px] font-mono text-slate-400 flex items-center gap-2 bg-slate-900/80 px-2.5 py-1 rounded-md border border-slate-800">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
            <span>实时数据流拓扑 (支持拖拽/滚轮缩放)</span>
          </div>

          <div className="flex-1 w-full h-full">
            <ReactFlow
              nodes={nodes}
              edges={edges}
              fitView
              onNodeClick={(_, node) => {
                setSelectedNodeId(node.id);
                sound.click(1600);
              }}
            >
              <Background color="#334155" gap={24} size={1} />
              <Controls position="bottom-right" />
              <MiniMap
                nodeColor={(n) => (n.id.includes("robot") ? "#34d399" : "#38bdf8")}
                maskColor="rgba(15, 23, 42, 0.8)"
                className="rounded-lg overflow-hidden border border-slate-800"
              />
            </ReactFlow>
          </div>
        </div>

        {/* Right Inspection & Log Panel (4 cols) */}
        <div className="col-span-12 lg:col-span-4 flex flex-col gap-3 min-h-0">
          {/* Node Detail Card */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5 flex flex-col justify-between shrink-0">
            <div className="text-xs font-semibold text-sky-400 flex items-center justify-between mb-2">
              <span className="flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5" /> 节点诊断视窗
              </span>
              <span className="text-[10px] text-slate-500 font-mono">
                {selectedNodeId ? `NODE: ${selectedNodeId}` : "点击拓扑节点查看"}
              </span>
            </div>

            {selectedNodeId === "host" ? (
              <div className="space-y-2 text-xs">
                <div className="text-slate-200 font-medium flex items-center gap-1.5 text-sky-400">
                  <Activity className="w-3.5 h-3.5" /> PC 宿主机通信中枢
                </div>
                <div className="p-2.5 rounded bg-slate-950 font-mono text-[11px] text-slate-300 space-y-1.5 border border-slate-800">
                  <div className="text-sky-300 font-bold">★ 物理接线规范（共 2 根独立 USB 线）：</div>
                  <div><span className="text-emerald-400">线 ① 串口线：</span>PC USB ➔ ESP32 主控板（MicroPython / 配网 / 代码写入）</div>
                  <div><span className="text-amber-400">线 ② HID 线：</span>PC USB ➔ MM32 舵机驱动板（Flash 固化烧录 / 手掰示教 / 零位校准）</div>
                  <div className="text-slate-400 text-[10px] pt-1 border-t border-slate-800/80">机体内部板间互联：ESP32 与 MM32 经由 UART2 (IO16/17) 内部串口通信。</div>
                </div>
              </div>
            ) : selectedNodeId === "esp32" ? (
              <div className="space-y-2 text-xs">
                <div className="text-slate-200 font-medium">ESP32 串口主控链路 (独立线 ①)</div>
                <div className="text-slate-400 text-[11px]">
                  检测到端口: {ports.map((p) => p.portName).join(", ") || "无"}
                </div>
                {probeResult && (
                  <div className="p-2 rounded bg-slate-950 font-mono text-[11px] text-slate-300 space-y-0.5">
                    <div>Platform: {probeResult.platform}</div>
                    <div>UID: {probeResult.uniqueIdHex}</div>
                    <div>Files: {probeResult.files.join(", ")}</div>
                  </div>
                )}
                <button
                  onClick={() => onNavigateTab("esp32")}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium transition cursor-pointer"
                >
                  <span>直达 ESP32 配网写入面板</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : selectedNodeId === "hid" ? (
              <div className="space-y-2 text-xs">
                <div className="text-slate-200 font-medium">底层舵机控制小板 (USB-HID 独立线 ②)</div>
                <div className="text-slate-400 text-[11px]">
                  匹配设备数: {hidDevices.length} (VID 0x0483 舵机板)
                </div>
                <button
                  onClick={() => onNavigateTab("actions")}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-medium transition cursor-pointer"
                >
                  <span>直达动作工作室 (Flash 烧录 / 手掰示教)</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : selectedNodeId === "servos" ? (
              <div className="space-y-2 text-xs">
                <div className="text-slate-200 font-medium flex items-center gap-1.5 text-cyan-400">
                  <Zap className="w-3.5 h-3.5" /> 16 路高压串行总线伺服舵机组
                </div>
                <div className="p-2 rounded bg-slate-950 font-mono text-[11px] text-slate-300 space-y-1">
                  <div>型号：幻尔 LX-824HV 串行总线舵机</div>
                  <div>总线协议：单线半双工 TTL 异步串行</div>
                  <div>特性：实时位置采样、防堵转保护、零位偏差校准</div>
                </div>
                <button
                  onClick={() => onNavigateTab("actions")}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-medium transition cursor-pointer"
                >
                  <span>打开动作工作室 16 舵机控制面板</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : selectedNodeId?.startsWith("robot") || selectedNodeId === "wifi" ? (
              <div className="space-y-2 text-xs">
                <div className="text-slate-200 font-medium">UDP 群控与在线机群</div>
                <div className="text-slate-400 text-[11px]">
                  局域网已发现 {onlineRobots.length} 台机器人正在响应心跳
                </div>
                <button
                  onClick={() => onNavigateTab("fleet")}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium transition cursor-pointer"
                >
                  <span>直达群控调度中心</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <div className="text-xs text-slate-500 py-3 text-center">
                点击左侧拓扑图中的任意硬件或机器人节点，即可呼出详细诊断与跳转通道。
              </div>
            )}
          </div>

          {/* Diagnostic Log Console */}
          <div className="flex-1 min-h-0 rounded-xl border border-slate-800 bg-slate-900/70 p-3 flex flex-col gap-2">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-300">
              <span className="flex items-center gap-1.5">
                <Terminal className="w-3.5 h-3.5 text-sky-400" /> 探针终端日志
              </span>
              <span className="text-[10px] font-mono text-slate-500">
                {diagLogs.length} 条记录
              </span>
            </div>
            <div className="flex-1 overflow-y-auto rounded-lg bg-slate-950 border border-slate-800/80 p-2.5 font-mono text-[11px] space-y-1 text-slate-300 select-text">
              {diagLogs.length === 0 ? (
                <div className="text-slate-600">准备就绪...</div>
              ) : (
                diagLogs.map((l, i) => (
                  <div
                    key={i}
                    className={
                      l.includes("[ESP32 正常]") || l.includes("[USB-HID 正常]") || l.includes("[群控网络 正常]")
                        ? "text-emerald-300"
                        : l.includes("错误") || l.includes("异常")
                        ? "text-rose-300"
                        : l.includes("离线")
                        ? "text-amber-300"
                        : "text-slate-400"
                    }
                  >
                    {l}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
