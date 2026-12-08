import type { ActionItem, DeviceAssignment, Robot } from "./types";

export const ROBOTS: Robot[] = ["MechDog", "Tonybot", "LeArm"];

export const ROBOT_META: Record<Robot, { label: string; className: string }> = {
  MechDog: { label: "MechDog", className: "robot-dog" },
  Tonybot: { label: "Tonybot", className: "robot-tony" },
  LeArm: { label: "LeArm", className: "robot-arm" },
};

export function inferRobot(deviceId: string, fallback: Robot): Robot {
  const value = deviceId.toLowerCase();
  if (value.includes("tony")) return "Tonybot";
  if (value.includes("learm") || value.includes("arm")) return "LeArm";
  if (value.includes("mech") || value.includes("dog")) return "MechDog";
  return fallback;
}

export function actionTitle(action: Pick<ActionItem, "title" | "titleEn" | "action">): string {
  const chinese = action.title?.trim() ?? "";
  const english = action.titleEn?.trim() ?? "";
  if (chinese && english) return `${chinese} / ${english}`;
  return chinese || english || `动作 ${action.action}`;
}

export function deviceKey(device: Pick<DeviceAssignment, "ip" | "device_id">): string {
  return `${device.ip.trim()}|${device.device_id.trim()}`;
}
