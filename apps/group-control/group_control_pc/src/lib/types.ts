export type Robot = "MechDog" | "Tonybot" | "LeArm";

export interface ActionItem {
  id: number;
  title: string;
  titleEn?: string | null;
  titleTw?: string | null;
  action: number;
  type: number;
}

export interface DiscoveredDevice {
  ip: string;
  deviceId: string;
}

export interface DeviceAssignment {
  ip: string;
  device_id: string;
  robot: Robot;
  action: number;
  type: number;
  title: string;
}

export interface ActionGroup {
  number: number;
  name: string;
  assignments: DeviceAssignment[];
}

export interface ActionGroupsSave {
  groups: ActionGroup[];
  storagePath: string;
}

export interface SendReport {
  sent: number;
  failed: number;
}

export interface CalibrationEntry {
  ip: string;
  deviceId: string;
  observedDeviceId?: string | null;
  probes: number;
  replies: number;
  medianRttMs?: number | null;
  copies: number;
  copyDelayMs: number;
  status: "ready" | "unstable" | "offline" | "device-mismatch" | "invalid-address" | "send-failed";
}

export interface CalibrationReport {
  entries: CalibrationEntry[];
}

export interface CalibratedSendReport {
  calibration: CalibrationReport;
  delivery: SendReport;
}

export type NoticeTone = "neutral" | "success" | "warning" | "danger";

export interface Notice {
  tone: NoticeTone;
  message: string;
}
