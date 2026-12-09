import React, { useEffect, useState } from "react";
import {
  Activity,
  Cpu,
  Moon,
  OctagonAlert,
  Sliders,
  Sparkles,
  Sun,
  Volume2,
  VolumeX,
  X,
  Zap,
} from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import studioPackage from "../package.json";
import { ActionStudioView } from "./components/ActionStudioView";
import { DiagnosticsView } from "./components/DiagnosticsView";
import { Esp32ProvisionView } from "./components/Esp32ProvisionView";
import { FormationStageView } from "./components/FormationStageView";
import { UnifiedFleetView } from "./components/UnifiedFleetView";
import { sound } from "./lib/sound";
import { api, isTauriRuntime } from "./lib/tauri";
import type { FormationFleetProgram } from "./types/formation";
import type {
  CueProgram,
  DeviceRosterItem,
  Esp32Profile,
  OfficialActionIndex,
  RobotModel,
  ServoMapDocument,
} from "./types/studio";

type TabId = "actions" | "formation" | "fleet" | "esp32" | "diagnostics";
type ThemeMode = "dark" | "light";

const FALLBACK_SERVO_MAP: ServoMapDocument = {
  version: "0.8.0",
  servos: [
    { id: 1, channel: 0, joint: "r_hip_yaw", label_zh: "右踝侧摆轴", label_en: "right ankle roll", axis_type: "roll_longitudinal", neutral: 500, direction_sign: 1, motion_zh: "控制右踝左右侧摆", group: "r_leg", mirror_id: 9 },
    { id: 2, channel: 1, joint: "r_ankle", label_zh: "右踝俯仰轴", label_en: "right ankle pitch", axis_type: "pitch_lateral", neutral: 387, direction_sign: -1, motion_zh: "控制右脚掌前后倾斜", group: "r_leg", mirror_id: 10 },
    { id: 3, channel: 2, joint: "r_knee", label_zh: "右膝轴", label_en: "right knee", axis_type: "pitch_lateral", neutral: 500, direction_sign: -1, motion_zh: "控制右膝弯曲和伸直", group: "r_leg", mirror_id: 11 },
    { id: 4, channel: 3, joint: "r_hip_pitch", label_zh: "右髋前后轴", label_en: "right hip pitch", axis_type: "pitch_lateral", neutral: 593, direction_sign: 1, motion_zh: "控制右大腿前后摆动", group: "r_leg", mirror_id: 12 },
    { id: 5, channel: 4, joint: "r_hip_roll", label_zh: "右髋侧摆轴", label_en: "right hip roll", axis_type: "roll_longitudinal", neutral: 500, direction_sign: 1, motion_zh: "控制右腿侧向展开与收回", group: "r_leg", mirror_id: 13 },
    { id: 6, channel: 5, joint: "l_elbow", label_zh: "左肘轴", label_en: "left elbow", axis_type: "pitch_lateral", neutral: 575, direction_sign: 1, motion_zh: "控制左小臂弯曲和伸直", group: "l_arm", mirror_id: 14 },
    { id: 7, channel: 6, joint: "l_shoulder_roll", label_zh: "左肩侧向轴", label_en: "left shoulder roll", axis_type: "roll_longitudinal", neutral: 800, direction_sign: -1, motion_zh: "控制左臂侧向展开与收回", group: "l_arm", mirror_id: 15 },
    { id: 8, channel: 7, joint: "l_shoulder_pitch", label_zh: "左肩根部旋转轴", label_en: "left shoulder root pitch", axis_type: "pitch_lateral", neutral: 724, direction_sign: -1, motion_zh: "控制左臂前后转动与上举", group: "l_arm", mirror_id: 16 },
    { id: 9, channel: 8, joint: "l_hip_yaw", label_zh: "左踝侧摆轴", label_en: "left ankle roll", axis_type: "roll_longitudinal", neutral: 500, direction_sign: 1, motion_zh: "控制左踝左右侧摆", group: "l_leg", mirror_id: 1 },
    { id: 10, channel: 9, joint: "l_ankle", label_zh: "左踝俯仰轴", label_en: "left ankle pitch", axis_type: "pitch_lateral", neutral: 612, direction_sign: 1, motion_zh: "控制左脚掌前后倾斜", group: "l_leg", mirror_id: 2 },
    { id: 11, channel: 10, joint: "l_knee", label_zh: "左膝轴", label_en: "left knee", axis_type: "pitch_lateral", neutral: 500, direction_sign: 1, motion_zh: "控制左膝弯曲和伸直", group: "l_leg", mirror_id: 3 },
    { id: 12, channel: 11, joint: "l_hip_pitch", label_zh: "左髋前后轴", label_en: "left hip pitch", axis_type: "pitch_lateral", neutral: 406, direction_sign: -1, motion_zh: "控制左大腿前后摆动", group: "l_leg", mirror_id: 4 },
    { id: 13, channel: 12, joint: "l_hip_roll", label_zh: "左髋侧摆轴", label_en: "left hip roll", axis_type: "roll_longitudinal", neutral: 500, direction_sign: 1, motion_zh: "控制左腿侧向展开与收回", group: "l_leg", mirror_id: 5 },
    { id: 14, channel: 13, joint: "r_elbow", label_zh: "右肘轴", label_en: "right elbow", axis_type: "pitch_lateral", neutral: 425, direction_sign: 1, sim_direction_sign: -1, motion_zh: "控制右小臂弯曲和伸直", group: "r_arm", mirror_id: 6 },
    { id: 15, channel: 14, joint: "r_shoulder_roll", label_zh: "右肩侧向轴", label_en: "right shoulder roll", axis_type: "roll_longitudinal", neutral: 200, direction_sign: 1, motion_zh: "控制右臂侧向展开与收回", group: "r_arm", mirror_id: 7 },
    { id: 16, channel: 15, joint: "r_shoulder_pitch", label_zh: "右肩根部旋转轴", label_en: "right shoulder root pitch", axis_type: "pitch_lateral", neutral: 275, direction_sign: 1, motion_zh: "控制右臂前后转动与上举", group: "r_arm", mirror_id: 8 },
  ],
};

const FALLBACK_OFFICIAL_INDEX: OfficialActionIndex = {
  total: 0,
  categories: [],
  actions: [],
};

export const App: React.FC = () => {
  const [tab, setTab] = useState<TabId>("actions");
  const [formationVisited, setFormationVisited] = useState<boolean>(false);
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      return localStorage.getItem("hw-studio-theme") === "light" ? "light" : "dark";
    } catch {
      return "dark";
    }
  });
  const [servoMap, setServoMap] = useState<ServoMapDocument>(FALLBACK_SERVO_MAP);
  const [officialIndex, setOfficialIndex] =
    useState<OfficialActionIndex>(FALLBACK_OFFICIAL_INDEX);
  const [profiles, setProfiles] = useState<Esp32Profile[]>([]);
  const [roster, setRoster] = useState<DeviceRosterItem[]>([]);
  const [cuePrograms, setCuePrograms] = useState<CueProgram[]>([]);
  const [formationHandoff, setFormationHandoff] = useState<FormationFleetProgram>();
  const [toast, setToast] = useState<string>("");
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [stoppingAll, setStoppingAll] = useState<boolean>(false);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("hw-studio-theme", theme);
    } catch {
      /* ignore storage errors */
    }
  }, [theme]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!isTauriRuntime()) {
      // Browser preview fallback: load single-source-of-truth servo map & 200 official actions
      void Promise.all([
        fetch("/tonybot-data/servo-map.json").then((r) =>
          r.ok ? (r.json() as Promise<ServoMapDocument>) : null
        ),
        fetch("/tonybot-data/official-actions/index.json").then((r) =>
          r.ok ? (r.json() as Promise<OfficialActionIndex>) : null
        ),
      ])
        .then(([mapDoc, indexDoc]) => {
          if (mapDoc?.servos?.length === 16) setServoMap(mapDoc);
          if (indexDoc?.actions?.length) setOfficialIndex(indexDoc);
        })
        .catch(() => {
          /* ignore preview fetch errors */
        });
      return;
    }
    void api
      .getStudioBootstrap()
      .then((boot) => {
        setServoMap(boot.servoMap);
        setOfficialIndex(boot.officialIndex);
        setProfiles(boot.esp32Profiles);
        setRoster(boot.fleetRoster);
        setCuePrograms(boot.cuePrograms ?? []);
      })
      .catch((err) => setToast(`初始化资源失败：${String(err)}`));
  }, []);

  const switchTab = (nextTab: TabId) => {
    sound.click(1200);
    setTab(nextTab);
  };

  const toggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    sound.enabled = next;
    if (next) sound.click(1500);
  };

  const toggleTheme = () => {
    sound.click(1350);
    setTheme((prev) => (prev === "dark" ? "light" : "dark"));
  };

  const handleGlobalEmergencyStop = async () => {
    sound.alert();
    if (!isTauriRuntime()) {
      setToast("预览模式已模拟触发全员急停（连接真机桌面端将立即停止所有 TCP/UDP 机群与串口播放）。");
      return;
    }
    setStoppingAll(true);
    try {
      const enabledUnits = roster.filter((r) => r.enabled);
      const tcpTargets: [string, string][] = enabledUnits.map((r) => [r.ip, r.alias]);
      const udpTargets = enabledUnits.map((r) => ({
        ip: r.ip,
        alias: r.alias,
        model: r.model,
        copies: 2,
        delayMs: 35,
      }));
      await Promise.allSettled([
        api.fleetAbortCue(),
        api.esp32AbortWiredPlay(),
        ...(tcpTargets.length > 0 ? [api.fleetTcpEmergencyStop(tcpTargets)] : []),
        ...(udpTargets.length > 0 ? [api.fleetEmergencyStop(udpTargets)] : []),
      ]);
      setToast(
        enabledUnits.length > 0
          ? `已向 ${enabledUnits.length} 台设备及串口链路下发全员急停。`
          : "已下发全局中止与串口急停指令。"
      );
    } catch (err) {
      setToast(`急停异常：${String(err)}`);
    } finally {
      setStoppingAll(false);
    }
  };

  const handleSyncRobotToFleet = async (
    esp32Id: string,
    portHint: string,
    model: RobotModel
  ) => {
    if (roster.some((r) => r.esp32Id === esp32Id)) {
      setTab("fleet");
      return;
    }
    const nextItem: DeviceRosterItem = {
      uid: `dev-${Date.now()}`,
      alias: esp32Id,
      model,
      ip: "192.168.1.100",
      esp32Id,
      serialPortHint: portHint,
      groupTag: "ALL",
      enabled: true,
      lastCalibration: null,
      updatedAt: new Date().toISOString(),
    };
    const next = [...roster, nextItem];
    setRoster(next);
    if (isTauriRuntime()) {
      await api.fleetSaveRoster(next);
    }
    setToast(`已将 ${esp32Id} 同步至多机群控名册。`);
    setTab("fleet");
  };

  const enabledCount = roster.filter((r) => r.enabled).length;

  const navItems: Array<{
    id: TabId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: "actions", label: "动作与仿真", icon: Sliders },
    { id: "formation", label: "阵列场景", icon: Sparkles },
    { id: "fleet", label: "多机群控", icon: Zap, badge: enabledCount },
    { id: "esp32", label: "配网连接", icon: Cpu },
    { id: "diagnostics", label: "设备自检", icon: Activity },
  ];

  const handleSyncFormationCue = async (show: FormationFleetProgram) => {
    if (show.protocol === "udp") {
      const next = [...cuePrograms, show.program];
      if (isTauriRuntime()) await api.fleetSaveCuePrograms(next);
      setCuePrograms(next);
    } else {
      localStorage.setItem("hw-formation-tcp-cue", JSON.stringify(show.program));
    }
    setFormationHandoff(show);
    switchTab("fleet");
    setToast(`已将阵列节目「${show.program.name}」写入 ${show.protocol.toUpperCase()} 编排`);
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-[var(--bg)] text-[var(--text)] select-none overflow-hidden transition-colors duration-200">
      {/* Apple-style Translucent Top Bar */}
      <header className="shrink-0 h-14 px-4 flex items-center justify-between gap-3 border-b ios-divider bg-[var(--glass-strong)] backdrop-blur-2xl z-30">
        {/* Left Brand */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-[10px] bg-gradient-to-br from-[#0a84ff] to-[#30d158] flex items-center justify-center font-bold text-white text-xs shadow-sm shrink-0">
            HW
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[13px] font-semibold tracking-tight truncate">
                Hiwonder Studio
              </span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-[var(--fill)] text-[var(--muted)]">
                v{studioPackage.version}
              </span>
              {!isTauriRuntime() && (
                <span
                  className="text-[10px] px-1.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)]"
                  title="浏览器预览模式：3D 物理仿真与 200 官方动作可直接使用；串口/USB-HID/群控需桌面端"
                >
                  Web 预览
                </span>
              )}
            </div>
            <div className="text-[11px] text-[var(--muted)] truncate">
              Tonybot 统一工作台 · 3D 物理 & 多机群控
            </div>
          </div>
        </div>

        {/* Center iOS Segmented Navigation */}
        <nav className="ios-seg">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  if (item.id === "formation") setFormationVisited(true);
                  switchTab(item.id);
                }}
                className={`relative ios-seg-btn ${active ? "active" : ""}`}
              >
                {active && (
                  <motion.div
                    layoutId="studio-nav-pill"
                    className="absolute inset-0 rounded-full -z-10"
                    transition={{ type: "spring", stiffness: 460, damping: 34 }}
                  />
                )}
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{item.label}</span>
                {typeof item.badge === "number" && item.badge > 0 && (
                  <span className="text-[10px] font-mono px-1.5 py-0 rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Right Controls + Permanent Emergency Stop */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={toggleSound}
            className="ios-btn ios-btn-pill !p-2"
            title={soundEnabled ? "关闭交互提示音" : "开启交互提示音"}
          >
            {soundEnabled ? (
              <Volume2 className="w-3.5 h-3.5 text-[var(--accent)]" />
            ) : (
              <VolumeX className="w-3.5 h-3.5 text-[var(--muted)]" />
            )}
          </button>

          <button
            onClick={toggleTheme}
            className="ios-btn ios-btn-pill !p-2"
            title={theme === "dark" ? "切换为浅色外观" : "切换为深色外观"}
          >
            {theme === "dark" ? (
              <Sun className="w-3.5 h-3.5 text-[var(--warn)]" />
            ) : (
              <Moon className="w-3.5 h-3.5 text-[var(--accent)]" />
            )}
          </button>

          <button
            onClick={() => void handleGlobalEmergencyStop()}
            disabled={stoppingAll}
            className="ios-btn ios-btn-danger ios-btn-pill !px-3.5 font-semibold shadow-sm"
            title="立即中止所有机群排练、TCP/UDP 动作与串口有线播放"
          >
            <OctagonAlert className="w-3.5 h-3.5" />
            <span>{stoppingAll ? "急停中..." : "全员急停"}</span>
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="relative flex-1 min-h-0 overflow-hidden">
        {/* Dismissible Floating Toast (bottom-right, never covers headers) */}
        <AnimatePresence>
          {toast && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 12 }}
              className={`absolute right-4 z-40 max-w-md ios-glass-strong rounded-full px-3.5 py-1.5 flex items-center gap-2 text-xs text-[var(--text)] ${
                tab === "actions" || tab === "formation" ? "bottom-24" : "bottom-4"
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-[var(--accent)] shrink-0" />
              <span className="truncate">{toast}</span>
              <button
                onClick={() => setToast("")}
                className="p-0.5 rounded-full hover:bg-[var(--fill)] text-[var(--muted)] cursor-pointer"
                title="关闭提示"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Keep ActionStudioView mounted across tab switches to preserve 3D physics state & edits */}
        <div className={tab === "actions" ? "h-full w-full" : "hidden"}>
          <ActionStudioView
            servoMap={servoMap}
            officialIndex={officialIndex}
            theme={theme}
            isActive={tab === "actions"}
          />
        </div>

        {/* Keep FormationStageView mounted once visited to preserve 3D scene & choreography */}
        {formationVisited && (
          <div className={tab === "formation" ? "h-full w-full" : "hidden"}>
            <FormationStageView
              roster={roster}
              officialIndex={officialIndex}
              theme={theme}
              isActive={tab === "formation"}
              onSyncToCuePrograms={handleSyncFormationCue}
              onNavigateFleet={() => switchTab("fleet")}
            />
          </div>
        )}

        {tab !== "actions" && tab !== "formation" && (
          <AnimatePresence mode="wait">
            <motion.div
              key={tab}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14 }}
              className="h-full w-full"
            >
              {tab === "fleet" && (
                <UnifiedFleetView
                  roster={roster}
                  onRosterChange={setRoster}
                  cuePrograms={cuePrograms}
                  onCueProgramsChange={setCuePrograms}
                  officialIndex={officialIndex}
                  theme={theme}
                  formationHandoff={formationHandoff}
                  onOpenFormation={() => {
                    setFormationVisited(true);
                    switchTab("formation");
                  }}
                />
              )}

              {tab === "esp32" && (
                <Esp32ProvisionView
                  profiles={profiles}
                  onProfilesChange={setProfiles}
                  onSyncRobotToFleet={handleSyncRobotToFleet}
                />
              )}

              {tab === "diagnostics" && (
                <DiagnosticsView
                  roster={roster}
                  onRosterChange={setRoster}
                  onNavigateTab={(target) => switchTab(target)}
                />
              )}
            </motion.div>
          </AnimatePresence>
        )}
      </main>
    </div>
  );
};

export default App;
