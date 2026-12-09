import { invoke } from "@tauri-apps/api/core";
import type {
  CommandSpec,
  CueProgram,
  CueRunReport,
  DeviceCalibration,
  DeviceRosterItem,
  DiscoveredDevice,
  DispatchResult,
  DispatchTarget,
  Esp32Config,
  Esp32Profile,
  FlashBurnReport,
  HidDeviceCandidate,
  HidExperimentalResult,
  HidPacketPreview,
  OfficialActionFull,
  RobAction,
  RobotModel,
  SafetyReport,
  SerialPortInfoDto,
  SerialProbeResult,
  SerialUploadReport,
  ServoOffsetItem,
  ServoPosItem,
  SmartScanReport,
  SpliceSegmentInput,
  StudioBootstrap,
  TcpActionReport,
  TcpDiscoveredDevice,
  TcpCueProgram,
  TcpDispatchResult,
  TcpRunReport,
  WiredPlaybackReport,
} from "../types/studio";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function callBackend<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauriRuntime()) {
    throw new Error(`当前处于纯浏览器预览环境，请在 Tauri 桌面应用中执行原生命令：${cmd}`);
  }
  return invoke<T>(cmd, args);
}

export const api = {
  getStudioBootstrap: () => callBackend<StudioBootstrap>("get_studio_bootstrap"),
  loadCommandsByModel: (model: RobotModel) =>
    callBackend<CommandSpec[]>("load_commands_by_model", { model }),

  // Module 1: ESP32 Provisioning
  esp32ListPorts: () => callBackend<SerialPortInfoDto[]>("esp32_list_ports"),
  esp32RenderMainPy: (config: Esp32Config) =>
    callBackend<string>("esp32_render_main_py", { config }),
  esp32Probe: (portName: string, baudRate: number, resetFirst: boolean) =>
    callBackend<SerialProbeResult>("esp32_probe", { portName, baudRate, resetFirst }),
  esp32ReadFile: (portName: string, baudRate: number, remotePath: string) =>
    callBackend<string>("esp32_read_file", { portName, baudRate, remotePath }),
  esp32DeleteFile: (portName: string, baudRate: number, remotePath: string) =>
    callBackend<void>("esp32_delete_file", { portName, baudRate, remotePath }),
  esp32RunFile: (portName: string, baudRate: number, remotePath: string) =>
    callBackend<string>("esp32_run_file", { portName, baudRate, remotePath }),
  esp32StopExecution: (portName: string, baudRate: number) =>
    callBackend<string>("esp32_stop_execution", { portName, baudRate }),
  esp32UploadFile: (
    portName: string,
    baudRate: number,
    remotePath: string,
    content: string,
    autoResetAfter: boolean
  ) =>
    callBackend<SerialUploadReport>("esp32_upload_file", {
      portName,
      baudRate,
      remotePath,
      content,
      autoResetAfter,
    }),
  esp32SaveProfile: (profile: Esp32Profile) =>
    callBackend<Esp32Profile[]>("esp32_save_profile", { profile }),
  esp32DeleteProfile: (id: string) =>
    callBackend<Esp32Profile[]>("esp32_delete_profile", { id }),
  esp32PlayRobWired: (
    portName: string,
    baudRate: number,
    action: RobAction,
    speed: number,
    repeat: number
  ) =>
    callBackend<WiredPlaybackReport>("esp32_play_rob_wired", {
      portName,
      baudRate,
      action,
      speed,
      repeat,
    }),
  esp32AbortWiredPlay: () => callBackend<void>("esp32_abort_wired_play"),

  // Module 2: Action Studio (.rob + Experimental HID)
  robParseBytes: (bytes: number[], name: string) =>
    callBackend<RobAction>("rob_parse_bytes", { bytes, name }),
  robExportBytes: (action: RobAction, encryptEypt: boolean) =>
    callBackend<number[]>("rob_export_bytes", { action, encryptEypt }),
  robAuditAction: (action: RobAction) =>
    callBackend<SafetyReport>("rob_audit_action", { action }),
  robLoadOfficialAction: (slug: string) =>
    callBackend<OfficialActionFull>("rob_load_official_action", { slug }),
  robSpliceOfficial: (name: string, segments: SpliceSegmentInput[]) =>
    callBackend<RobAction>("rob_splice_official", { name, segments }),

  hidProbeCandidates: () => callBackend<HidDeviceCandidate[]>("hid_probe_candidates"),
  hidPreviewServoMove: (timeMs: number, servos: Array<[number, number]>) =>
    callBackend<HidPacketPreview>("hid_preview_servo_move", { timeMs, servos }),
  hidExperimentalSend: (
    devicePath: string | null,
    timeMs: number,
    servos: Array<[number, number]>,
    dryRun: boolean
  ) =>
    callBackend<HidExperimentalResult>("hid_experimental_send", {
      devicePath,
      timeMs,
      servos,
      dryRun,
    }),
  hidExperimentalActionRun: (
    devicePath: string | null,
    groupId: number,
    repeat: number,
    dryRun: boolean
  ) =>
    callBackend<HidExperimentalResult>("hid_experimental_action_run", {
      devicePath,
      groupId,
      repeat,
      dryRun,
    }),
  hidExperimentalStop: (devicePath: string | null, dryRun: boolean) =>
    callBackend<HidExperimentalResult>("hid_experimental_stop", { devicePath, dryRun }),
  hidExperimentalUnload: (
    devicePath: string | null,
    servoIds: number[],
    dryRun: boolean
  ) =>
    callBackend<HidExperimentalResult>("hid_experimental_unload", {
      devicePath,
      servoIds,
      dryRun,
    }),

  // Module 3: Fleet Group Control & Cue Scheduler
  fleetSaveRoster: (roster: DeviceRosterItem[]) =>
    callBackend<DeviceRosterItem[]>("fleet_save_roster", { roster }),
  fleetScanRobots: (timeoutMs: number, broadcastIp: string | null) =>
    callBackend<DiscoveredDevice[]>("fleet_scan_robots", { timeoutMs, broadcastIp }),
  fleetCalibrateDevice: (ip: string, targetModel: RobotModel, probes: number) =>
    callBackend<DeviceCalibration>("fleet_calibrate_device", { ip, targetModel, probes }),
  fleetDispatchCommand: (targets: DispatchTarget[], action: number, actionType: number) =>
    callBackend<DispatchResult[]>("fleet_dispatch_command", {
      targets,
      action,
      actionType,
    }),
  fleetEmergencyStop: (targets: DispatchTarget[]) =>
    callBackend<DispatchResult[]>("fleet_emergency_stop", { targets }),
  fleetSaveCuePrograms: (programs: CueProgram[]) =>
    callBackend<CueProgram[]>("fleet_save_cue_programs", { programs }),
  fleetPlayCueProgram: (program: CueProgram, roster: DeviceRosterItem[]) =>
    callBackend<CueRunReport>("fleet_play_cue_program", { program, roster }),
  fleetAbortCue: () => callBackend<void>("fleet_abort_cue"),

  // TCP real-time fleet (new firmware)
  fleetTcpStatus: (ip: string) => callBackend<string | null>("fleet_tcp_status", { ip }),
  fleetTcpPing: (ip: string) => callBackend<string>("fleet_tcp_ping", { ip }),
  fleetTcpDiscover: (timeoutMs: number, hints: string[]) =>
    callBackend<TcpDiscoveredDevice[]>("fleet_tcp_discover", { timeoutMs, hints }),
  fleetSmartScan: (timeoutMs: number, hints: string[], broadcastIp: string | null) =>
    callBackend<SmartScanReport>("fleet_smart_scan", { timeoutMs, hints, broadcastIp }),
  fleetTcpSendPose: (targets: [string, string][], pose: number[], durationMs: number) =>
    callBackend<TcpDispatchResult[]>("fleet_tcp_send_pose", { targets, pose, durationMs }),
  fleetTcpEmergencyStop: (targets: [string, string][]) =>
    callBackend<TcpDispatchResult[]>("fleet_tcp_emergency_stop", { targets }),
  fleetTcpPlayCue: (program: TcpCueProgram, roster: [string, string, string][], formationRoster?: DeviceRosterItem[]) =>
    callBackend<TcpRunReport>("fleet_tcp_play_cue", { program, roster, formationRoster }),
  fleetTcpRunAction: (targets: [string, string][], group: number, repeat: number) =>
    callBackend<TcpDispatchResult[]>("fleet_tcp_run_action", { targets, group, repeat }),
  fleetTcpRunActionProbed: (
    targets: [string, string][],
    group: number,
    repeat: number,
    probeMs: number
  ) =>
    callBackend<TcpActionReport[]>("fleet_tcp_run_action_probed", {
      targets,
      group,
      repeat,
      probeMs,
    }),
  fleetTcpStopAction: (targets: [string, string][]) =>
    callBackend<TcpDispatchResult[]>("fleet_tcp_stop_action", { targets }),

  // Module 2+: Reverse-engineered Hardware Flash, Hand-teaching & Bundled Actions
  hidBurnActionToFlash: (
    devicePath: string | null,
    groupId: number,
    action: RobAction,
    dryRun: boolean
  ) =>
    callBackend<FlashBurnReport>("hid_burn_action_to_flash", {
      devicePath,
      groupId,
      action,
      dryRun,
    }),
  hidEraseActionGroup: (devicePath: string | null, groupId: number, dryRun: boolean) =>
    callBackend<HidExperimentalResult>("hid_erase_action_group", {
      devicePath,
      groupId,
      dryRun,
    }),
  hidCaptureHandTeaching: (devicePath: string | null, servoIds: number[], dryRun: boolean) =>
    callBackend<ServoPosItem[]>("hid_capture_hand_teaching", {
      devicePath,
      servoIds,
      dryRun,
    }),
  hidReadServoOffsets: (devicePath: string | null, servoIds: number[], dryRun: boolean) =>
    callBackend<ServoOffsetItem[]>("hid_read_servo_offsets", {
      devicePath,
      servoIds,
      dryRun,
    }),
  hidAdjustServoOffset: (
    devicePath: string | null,
    servoId: number,
    offset: number,
    dryRun: boolean
  ) =>
    callBackend<HidExperimentalResult>("hid_adjust_servo_offset", {
      devicePath,
      servoId,
      offset,
      dryRun,
    }),
  hidSaveServoOffsets: (devicePath: string | null, servoIds: number[], dryRun: boolean) =>
    callBackend<HidExperimentalResult>("hid_save_servo_offsets", {
      devicePath,
      servoIds,
      dryRun,
    }),
  robListBundledActions: () => callBackend<string[]>("rob_list_bundled_actions"),
  robLoadBundledAction: (filename: string) =>
    callBackend<RobAction>("rob_load_bundled_action", { filename }),
};

