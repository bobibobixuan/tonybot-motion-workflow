import React, { useEffect, useState } from "react";
import { Activity, Cpu, Radio, Sliders, Volume2, VolumeX } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { ActionStudioView } from "./components/ActionStudioView";
import { DiagnosticsView } from "./components/DiagnosticsView";
import { Esp32ProvisionView } from "./components/Esp32ProvisionView";
import { FleetSchedulerView } from "./components/FleetSchedulerView";
import { sound } from "./lib/sound";
import { api, isTauriRuntime } from "./lib/tauri";
import type {
  CueProgram,
  DeviceRosterItem,
  Esp32Profile,
  OfficialActionIndex,
  RobotModel,
  ServoMapDocument,
} from "./types/studio";

type TabId = "esp32" | "actions" | "fleet" | "diagnostics";

const FALLBACK_SERVO_MAP: ServoMapDocument = {
  version: "0.7.6",
  servos: Array.from({ length: 16 }, (_, idx) => ({
    id: idx + 1,
    channel: idx,
    joint: `servo_${idx + 1}`,
    label_zh: `舵机 #${idx + 1}`,
    label_en: `Servo ${idx + 1}`,
    axis_type: "pitch_lateral",
    neutral: 500,
    direction_sign: 1,
    motion_zh: "",
    group: idx < 5 ? "r_leg" : idx < 8 ? "l_arm" : idx < 13 ? "l_leg" : "r_arm",
    mirror_id: idx + 1,
  })),
};

const FALLBACK_OFFICIAL_INDEX: OfficialActionIndex = {
  total: 0,
  categories: [],
  actions: [],
};

export const App: React.FC = () => {
  const [tab, setTab] = useState<TabId>("esp32");
  const [servoMap, setServoMap] = useState<ServoMapDocument>(FALLBACK_SERVO_MAP);
  const [officialIndex, setOfficialIndex] =
    useState<OfficialActionIndex>(FALLBACK_OFFICIAL_INDEX);
  const [profiles, setProfiles] = useState<Esp32Profile[]>([]);
  const [roster, setRoster] = useState<DeviceRosterItem[]>([]);
  const [cuePrograms, setCuePrograms] = useState<CueProgram[]>([]);
  const [banner, setBanner] = useState<string>("");
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);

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

  useEffect(() => {
    if (!isTauriRuntime()) {
      setBanner("当前在浏览器预览模式运行；硬件串口、USB-HID、SQLite 与 UDP 群控需在 Tauri 桌面应用中执行。");
      return;
    }
    void api
      .getStudioBootstrap()
      .then((boot) => {
        setServoMap(boot.servoMap);
        setOfficialIndex(boot.officialIndex);
        setProfiles(boot.esp32Profiles);
        setRoster(boot.fleetRoster);
        setCuePrograms(boot.cuePrograms);
      })
      .catch((err) => setBanner(`初始化资源失败：${String(err)}`));
  }, []);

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
    setTab("fleet");
  };

  return (
    <div className="h-screen flex flex-col bg-slate-950 text-slate-100 select-none bg-cyber-grid bg-radial-vignette">
      {/* Cockpit HUD Header */}
      <header className="shrink-0 border-b border-sky-950/60 bg-slate-950/80 backdrop-blur-xl px-4 py-2 flex flex-wrap items-center justify-between gap-3 shadow-md">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-sky-500 to-emerald-400 flex items-center justify-center font-black text-slate-950 text-sm shadow-[0_0_15px_rgba(56,189,248,0.35)]">
            HW
          </div>
          <div>
            <div className="text-sm font-black tracking-tight text-slate-100 flex items-center gap-2">
              Hiwonder Studio
              <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-sky-950 border border-sky-800 text-sky-400">
                v0.1.1
              </span>
            </div>
            <div className="text-[10px] font-mono text-slate-400 flex items-center gap-2">
              <span className="flex items-center gap-1 text-emerald-400">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                HUD ONLINE
              </span>
              <span>·</span>
              <span>ROBOT FLEET: {roster.filter((r) => r.enabled).length} UNITS</span>
            </div>
          </div>
        </div>

        {/* Tab Navigation with Framer Motion Sliding Pill */}
        <nav className="flex items-center gap-1 bg-slate-950/90 p-1 rounded-xl border border-slate-800/80 shadow-inner">
          {[
            { id: "esp32" as TabId, label: "ESP32 配网写入", icon: Cpu, color: "text-sky-400", activeBg: "bg-sky-600" },
            { id: "actions" as TabId, label: "动作工作室", icon: Sliders, color: "text-amber-400", activeBg: "bg-amber-600" },
            { id: "fleet" as TabId, label: `群控调度 (${roster.filter((r) => r.enabled).length})`, icon: Radio, color: "text-emerald-400", activeBg: "bg-emerald-600" },
            { id: "diagnostics" as TabId, label: "设备自检拓扑", icon: Activity, color: "text-purple-400", activeBg: "bg-purple-600" },
          ].map((item) => {
            const Icon = item.icon;
            const isActive = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => switchTab(item.id)}
                className={`relative flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer select-none ${
                  isActive ? "text-white" : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {isActive && (
                  <motion.div
                    layoutId="activeTabPill"
                    className={`absolute inset-0 rounded-lg ${item.activeBg} shadow-[0_0_15px_rgba(56,189,248,0.25)]`}
                    transition={{ type: "spring", stiffness: 400, damping: 30 }}
                  />
                )}
                <span className="relative z-10 flex items-center gap-1.5">
                  <Icon className={`w-3.5 h-3.5 ${isActive ? "text-white" : item.color}`} />
                  {item.label}
                </span>
              </button>
            );
          })}
        </nav>

        {/* Right Cockpit Utilities: Sound & Health */}
        <div className="flex items-center gap-2">
          <button
            onClick={toggleSound}
            className={`p-1.5 rounded-lg border text-xs transition cursor-pointer ${
              soundEnabled
                ? "bg-slate-900 border-sky-800/60 text-sky-400 hover:border-sky-500 shadow-[0_0_10px_rgba(56,189,248,0.15)]"
                : "bg-slate-950 border-slate-800 text-slate-500 hover:text-slate-300"
            }`}
            title={soundEnabled ? "点击静音机甲音效" : "开启触感机甲音效"}
          >
            {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {banner && (
        <div className="shrink-0 bg-amber-950/80 border-b border-amber-800/80 px-4 py-1 text-xs text-amber-200 flex items-center justify-between">
          <span>{banner}</span>
          <button onClick={() => setBanner("")} className="text-amber-400 hover:underline">关闭</button>
        </div>
      )}

      {/* Workspace Body with Smooth Motion Transitions */}
      <main className="flex-1 min-h-0 p-3 overflow-hidden">
        <AnimatePresence mode="wait">
          <motion.div
            key={tab}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.15 }}
            className="w-full h-full"
          >
            {tab === "esp32" && (
              <Esp32ProvisionView
                profiles={profiles}
                onProfilesChange={setProfiles}
                onSyncRobotToFleet={handleSyncRobotToFleet}
              />
            )}
            {tab === "actions" && (
              <ActionStudioView servoMap={servoMap} officialIndex={officialIndex} />
            )}
            {tab === "fleet" && (
              <FleetSchedulerView
                roster={roster}
                onRosterChange={setRoster}
                cuePrograms={cuePrograms}
                onCueProgramsChange={setCuePrograms}
              />
            )}
            {tab === "diagnostics" && (
              <DiagnosticsView
                roster={roster}
                onRosterChange={setRoster}
                onNavigateTab={(t) => switchTab(t)}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </main>
    </div>
  );
};

export default App;

