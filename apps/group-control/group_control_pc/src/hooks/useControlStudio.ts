import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { actionTitle, deviceKey, inferRobot, ROBOTS } from "../lib/robot";
import type { ActionGroup, ActionItem, CalibrationReport, DeviceAssignment, Notice, Robot } from "../lib/types";

const INITIAL_NOTICE: Notice = {
  tone: "neutral",
  message: "就绪。扫描设备后，把动作 cue 分配到编队。",
};

export interface ControlStudio {
  catalog: Record<Robot, ActionItem[]>;
  groups: ActionGroup[];
  devices: DeviceAssignment[];
  selectedKeys: Set<string>;
  selectedEntries: DeviceAssignment[];
  activeRobot: Robot;
  assignmentRobot: Robot;
  selectedAction?: ActionItem;
  libraryQuery: string;
  groupNumber: string;
  groupName: string;
  selectedGroupNumber?: number;
  selectedGroup?: ActionGroup;
  resolvedGroup?: ActionGroup;
  visibleGroups: ActionGroup[];
  filteredActions: ActionItem[];
  probeCount: number;
  probeTimeoutMs: number;
  calibration?: CalibrationReport;
  calibrating: boolean;
  scanning: boolean;
  notice: Notice;
  loadInitialData: () => Promise<void>;
  changeRobot: (robot: Robot) => void;
  setAssignmentRobot: (robot: Robot) => void;
  selectAction: (action: ActionItem) => void;
  setLibraryQuery: (query: string) => void;
  setGroupNumber: (number: string) => void;
  setGroupName: (name: string) => void;
  updateProbeCount: (value: string) => void;
  updateProbeTimeoutMs: (value: string) => void;
  scanDevices: () => Promise<void>;
  addManualDevice: (ip: string, deviceId: string) => void;
  clearFormation: () => void;
  selectDevice: (key: string, additive: boolean) => void;
  applySelectedAction: () => void;
  broadcastAction: () => Promise<void>;
  sendSelected: () => Promise<void>;
  sendFormation: () => Promise<void>;
  calibrateFormation: () => Promise<void>;
  saveGroup: () => void;
  selectGroup: (group: ActionGroup) => void;
  referenceGroup: () => void;
  sendGroup: () => void;
  deleteGroup: () => void;
}

export function useControlStudio(): ControlStudio {
  const [catalog, setCatalog] = useState<Record<Robot, ActionItem[]>>({ MechDog: [], Tonybot: [], LeArm: [] });
  const [groups, setGroups] = useState<ActionGroup[]>([]);
  const [devices, setDevices] = useState<DeviceAssignment[]>([]);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [activeRobot, setActiveRobot] = useState<Robot>("MechDog");
  const [assignmentRobot, setAssignmentRobot] = useState<Robot>("MechDog");
  const [selectedAction, setSelectedAction] = useState<ActionItem>();
  const [libraryQuery, setLibraryQuery] = useState("");
  const [groupNumber, setGroupNumber] = useState("1");
  const [groupName, setGroupName] = useState("");
  const [selectedGroupNumber, setSelectedGroupNumber] = useState<number>();
  const [probeCount, setProbeCount] = useState(3);
  const [probeTimeoutMs, setProbeTimeoutMs] = useState(280);
  const [calibration, setCalibration] = useState<CalibrationReport>();
  const [calibrating, setCalibrating] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState<Notice>(INITIAL_NOTICE);

  useEffect(() => {
    void loadInitialData();
  }, []);

  useEffect(() => {
    const first = catalog[activeRobot][0];
    setSelectedAction((current) => current && catalog[activeRobot].some((action) => action.action === current.action && action.type === current.type) ? current : first);
  }, [activeRobot, catalog]);

  const selectedGroup = groups.find((group) => group.number === selectedGroupNumber);
  const visibleGroups = useMemo(() => groups.filter((group) => groupMatches(group, libraryQuery)), [groups, libraryQuery]);
  const resolvedGroup = useMemo(() => findGroup(groups, groupNumber, groupName, selectedGroup, visibleGroups), [groupName, groupNumber, groups, selectedGroup, visibleGroups]);
  const selectedEntries = useMemo(() => devices.filter((device) => selectedKeys.has(deviceKey(device))), [devices, selectedKeys]);
  const filteredActions = useMemo(() => {
    const needle = libraryQuery.trim().toLowerCase();
    if (!needle) return catalog[activeRobot];
    return catalog[activeRobot].filter((action) => [action.action, action.type, action.title, action.titleEn, action.titleTw].join(" ").toLowerCase().includes(needle));
  }, [libraryQuery, activeRobot, catalog]);

  async function loadInitialData() {
    try {
      const [allActions, storedGroups] = await Promise.all([
        Promise.all(ROBOTS.map(async (robot) => [robot, await api.getActions(robot)] as const)),
        api.loadGroups(),
      ]);
      setCatalog(Object.fromEntries(allActions) as Record<Robot, ActionItem[]>);
      setGroups(storedGroups);
      setGroupNumber(String(nextGroupNumber(storedGroups)));
      setNotice({ tone: "success", message: `已加载 ${storedGroups.length} 个动作组和三套动作库。` });
    } catch (error) {
      showError(error);
    }
  }

  function changeRobot(robot: Robot) {
    setActiveRobot(robot);
    setAssignmentRobot(robot);
    setLibraryQuery("");
  }

  async function scanDevices() {
    setScanning(true);
    setNotice({ tone: "neutral", message: "正在通过 UDP 广播扫描局域网设备..." });
    try {
      const discovered = await api.scanDevices();
      setDevices((current) => {
        const known = new Map(current.map((device) => [deviceKey(device), device]));
        for (const device of discovered) {
          const robot = inferRobot(device.deviceId, activeRobot);
          const fallback = catalog[robot][0];
          const entry: DeviceAssignment = {
            ip: device.ip,
            device_id: device.deviceId,
            robot,
            action: fallback?.action ?? 0,
            type: fallback?.type ?? 0,
            title: fallback ? actionTitle(fallback) : "动作 0",
          };
          known.set(deviceKey(entry), known.get(deviceKey(entry)) ?? entry);
        }
        return [...known.values()];
      });
      setNotice({ tone: discovered.length ? "success" : "warning", message: discovered.length ? `扫描完成，发现 ${discovered.length} 台设备。` : "扫描完成，未发现设备，可手动添加。" });
    } catch (error) {
      showError(error);
    } finally {
      setScanning(false);
    }
  }

  function addManualDevice(ip: string, deviceId: string) {
    if (!isIp(ip)) {
      setNotice({ tone: "warning", message: "请输入有效的 IPv4 或 IPv6 设备地址。" });
      return;
    }
    const id = deviceId.trim() || `Manual_${ip.trim()}`;
    const robot = inferRobot(id, activeRobot);
    const fallback = catalog[robot][0];
    const entry: DeviceAssignment = {
      ip: ip.trim(),
      device_id: id,
      robot,
      action: fallback?.action ?? 0,
      type: fallback?.type ?? 0,
      title: fallback ? actionTitle(fallback) : "动作 0",
    };
    setDevices((current) => current.some((device) => deviceKey(device) === deviceKey(entry)) ? current : [...current, entry]);
    setNotice({ tone: "success", message: `已添加设备 ${ip.trim()}。` });
  }

  function clearFormation() {
    setDevices([]);
    setSelectedKeys(new Set());
    setNotice({ tone: "neutral", message: "已清空当前编队。" });
  }

  function selectDevice(key: string, additive: boolean) {
    setSelectedKeys((current) => {
      if (!additive) return new Set([key]);
      const next = new Set(current);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  }

  function selectAction(action: ActionItem) {
    setSelectedAction(action);
    setSelectedGroupNumber(undefined);
  }

  function applySelectedAction() {
    if (!selectedAction || selectedKeys.size === 0) {
      setNotice({ tone: "warning", message: "先选择动作 cue 和至少一台设备。" });
      return;
    }
    const title = actionTitle(selectedAction);
    setDevices((current) => current.map((device) => selectedKeys.has(deviceKey(device)) ? { ...device, robot: assignmentRobot, action: selectedAction.action, type: selectedAction.type, title } : device));
    setNotice({ tone: "success", message: `已把“${title}”分配给 ${selectedKeys.size} 台设备。` });
  }

  async function broadcastAction() {
    if (!selectedAction) return;
    try {
      const report = await api.sendBroadcast(activeRobot, selectedAction, 1, 0);
      setNotice({ tone: report.failed ? "warning" : "success", message: `已单次广播“${actionTitle(selectedAction)}”。` });
    } catch (error) {
      showError(error);
    }
  }

  async function sendEntries(entries: DeviceAssignment[], label: string) {
    if (!entries.length) {
      setNotice({ tone: "warning", message: "没有可发送的设备动作。" });
      return;
    }
    setCalibrating(true);
    setNotice({ tone: "neutral", message: `正在校准 ${entries.length} 台设备的 Wi-Fi 链路...` });
    try {
      const report = await api.calibrateAndSendAssignments(entries, probeCount, probeTimeoutMs);
      setCalibration(report.calibration);
      const ready = report.calibration.entries.filter((entry) => entry.copies > 0).length;
      const unstable = report.calibration.entries.filter((entry) => entry.status === "unstable").length;
      const skipped = report.calibration.entries.length - ready;
      const message = `${label} 已按校准发送：${ready}/${entries.length} 台就绪${unstable ? `，${unstable} 台链路波动` : ""}${skipped ? `，${skipped} 台未发送` : ""}。`;
      setNotice({ tone: report.delivery.failed || skipped ? "warning" : "success", message });
    } catch (error) {
      showError(error);
    } finally {
      setCalibrating(false);
    }
  }

  async function sendSelected() {
    await sendEntries(selectedEntries, "选中设备");
  }

  async function sendFormation() {
    await sendEntries(devices, "当前编队");
  }

  async function calibrateFormation() {
    if (!devices.length) {
      setNotice({ tone: "warning", message: "没有可校准的设备。" });
      return;
    }
    setCalibrating(true);
    setNotice({ tone: "neutral", message: `正在校准 ${devices.length} 台设备的 Wi-Fi 链路...` });
    try {
      const report = await api.calibrateAssignments(devices, probeCount, probeTimeoutMs);
      setCalibration(report);
      const ready = report.entries.filter((entry) => entry.copies > 0).length;
      const unstable = report.entries.filter((entry) => entry.status === "unstable").length;
      setNotice({ tone: ready === devices.length ? "success" : "warning", message: `校准完成：${ready}/${devices.length} 台可发送${unstable ? `，${unstable} 台链路波动` : ""}。` });
    } catch (error) {
      showError(error);
    } finally {
      setCalibrating(false);
    }
  }

  function saveGroup() {
    const number = Number(groupNumber);
    if (!Number.isInteger(number) || number < 0) {
      setNotice({ tone: "warning", message: "动作组编号必须是非负整数。" });
      return;
    }
    const group: ActionGroup = { number, name: groupName.trim() || `动作组 ${number}`, assignments: devices };
    const next = [...groups.filter((item) => item.number !== number), group].sort((a, b) => a.number - b.number);
    void persistGroups(next, `已确认保存：#${number} ${group.name}，${group.assignments.length} 台设备分配。`, number);
  }

  function selectGroup(group: ActionGroup) {
    setSelectedGroupNumber(group.number);
    setSelectedAction(undefined);
    setGroupNumber(String(group.number));
    setGroupName(group.name);
  }

  function referenceGroup() {
    if (!resolvedGroup) {
      setNotice({ tone: "warning", message: "没有找到动作组，请按编号、名称或关键词检索。" });
      return;
    }
    const merged = new Map(devices.map((device) => [deviceKey(device), device]));
    resolvedGroup.assignments.forEach((entry) => merged.set(deviceKey(entry), entry));
    setDevices([...merged.values()]);
    selectGroup(resolvedGroup);
    setNotice({ tone: "success", message: `已引用 #${resolvedGroup.number} ${resolvedGroup.name}，载入 ${resolvedGroup.assignments.length} 台设备。` });
  }

  function sendGroup() {
    if (!resolvedGroup) {
      setNotice({ tone: "warning", message: "没有找到可发送的动作组。" });
      return;
    }
    const onlineById = new Map(devices.filter((device) => device.device_id).map((device) => [device.device_id, device.ip]));
    const resolved = resolvedGroup.assignments.map((entry) => ({ ...entry, ip: onlineById.get(entry.device_id) ?? entry.ip }));
    void sendEntries(resolved, `动作组 #${resolvedGroup.number} ${resolvedGroup.name}`);
  }

  function deleteGroup() {
    if (!resolvedGroup) return;
    const next = groups.filter((item) => item.number !== resolvedGroup.number);
    void persistGroups(next, `已删除 #${resolvedGroup.number} ${resolvedGroup.name}。`);
    setSelectedGroupNumber(undefined);
    setGroupNumber(String(nextGroupNumber(next)));
    setGroupName("");
  }

  function updateProbeCount(value: string) {
    setProbeCount(clampNumber(value, 2, 5, 3));
  }

  function updateProbeTimeoutMs(value: string) {
    setProbeTimeoutMs(clampNumber(value, 80, 1_500, 280));
  }

  async function persistGroups(next: ActionGroup[], message: string, selected?: number) {
    try {
      const saved = await api.saveGroups(next);
      setGroups(saved.groups);
      if (selected !== undefined) {
        setSelectedGroupNumber(selected);
        setSelectedAction(undefined);
      }
      setLibraryQuery("");
      setNotice({ tone: "success", message: `${message} 已回读确认。` });
    } catch (error) {
      showError(error);
    }
  }

  function showError(error: unknown) {
    setNotice({ tone: "danger", message: error instanceof Error ? error.message : String(error) });
  }

  return {
    catalog,
    groups,
    devices,
    selectedKeys,
    selectedEntries,
    activeRobot,
    assignmentRobot,
    selectedAction,
    libraryQuery,
    groupNumber,
    groupName,
    selectedGroupNumber,
    selectedGroup,
    resolvedGroup,
    visibleGroups,
    filteredActions,
    probeCount,
    probeTimeoutMs,
    calibration,
    calibrating,
    scanning,
    notice,
    loadInitialData,
    changeRobot,
    setAssignmentRobot,
    selectAction,
    setLibraryQuery,
    setGroupNumber,
    setGroupName,
    updateProbeCount,
    updateProbeTimeoutMs,
    scanDevices,
    addManualDevice,
    clearFormation,
    selectDevice,
    applySelectedAction,
    broadcastAction,
    sendSelected,
    sendFormation,
    calibrateFormation,
    saveGroup,
    selectGroup,
    referenceGroup,
    sendGroup,
    deleteGroup,
  };
}

function findGroup(groups: ActionGroup[], number: string, name: string, selectedGroup: ActionGroup | undefined, visibleGroups: ActionGroup[]) {
  const numbered = groups.find((group) => group.number === Number(number));
  if (numbered) return numbered;
  const normalizedName = name.trim().toLowerCase();
  if (normalizedName) return groups.find((group) => group.name.toLowerCase() === normalizedName) ?? groups.find((group) => group.name.toLowerCase().includes(normalizedName));
  if (selectedGroup) return selectedGroup;
  return visibleGroups.length === 1 ? visibleGroups[0] : undefined;
}

function nextGroupNumber(groups: ActionGroup[]) {
  return groups.reduce((maximum, group) => Math.max(maximum, group.number), 0) + 1;
}

function clampNumber(value: string, minimum: number, maximum: number, fallback: number) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(maximum, Math.max(minimum, number)) : fallback;
}

function isIp(value: string) {
  return /^(?:\d{1,3}\.){3}\d{1,3}$/.test(value.trim()) || value.includes(":");
}

function groupMatches(group: ActionGroup, query: string) {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [group.number, group.name, ...group.assignments.flatMap((entry) => [entry.ip, entry.device_id, entry.robot, entry.action, entry.type, entry.title])].join(" ").toLowerCase().includes(needle);
}
