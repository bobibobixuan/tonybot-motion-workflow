import { invoke } from "@tauri-apps/api/core";
import type {
  ActionGroup,
  ActionGroupsSave,
  ActionItem,
  CalibratedSendReport,
  CalibrationReport,
  DeviceAssignment,
  DiscoveredDevice,
  Robot,
  SendReport,
} from "./types";

export const api = {
  getActions: (robot: Robot) => invoke<ActionItem[]>("get_actions", { robot }),
  scanDevices: () => invoke<DiscoveredDevice[]>("scan_devices"),
  loadGroups: () => invoke<ActionGroup[]>("load_action_groups"),
  saveGroups: (groups: ActionGroup[]) => invoke<ActionGroupsSave>("save_action_groups", { groups }),
  sendBroadcast: (robot: Robot, action: ActionItem, repeat: number, delayMs: number) =>
    invoke<SendReport>("send_broadcast", {
      robot,
      action: action.action,
      actionType: action.type,
      repeat,
      delayMs,
    }),
  sendAssignments: (assignments: DeviceAssignment[], repeat: number, delayMs: number) =>
    invoke<SendReport>("send_assignments", { assignments, repeat, delayMs }),
  calibrateAssignments: (assignments: DeviceAssignment[], probeCount: number, probeTimeoutMs: number) =>
    invoke<CalibrationReport>("calibrate_assignments", { assignments, probeCount, probeTimeoutMs }),
  calibrateAndSendAssignments: (assignments: DeviceAssignment[], probeCount: number, probeTimeoutMs: number) =>
    invoke<CalibratedSendReport>("calibrate_and_send_assignments", { assignments, probeCount, probeTimeoutMs }),
};
