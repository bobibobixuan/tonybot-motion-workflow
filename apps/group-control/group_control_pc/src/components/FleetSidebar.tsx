import { ChevronRight, CirclePlus, Radar, Trash2 } from "lucide-react";
import { useState } from "react";
import type { ControlStudio } from "../hooks/useControlStudio";
import { deviceKey, ROBOT_META } from "../lib/robot";
import { Button, IconButton, TextInput } from "./ui";

export function FleetSidebar({ studio }: { studio: ControlStudio }) {
  const [manualOpen, setManualOpen] = useState(false);
  const [ip, setIp] = useState("");
  const [deviceId, setDeviceId] = useState("");

  function addManual() {
    studio.addManualDevice(ip, deviceId);
    if (ip.trim()) {
      setIp("");
      setDeviceId("");
      setManualOpen(false);
    }
  }

  return (
    <aside className="fleet-sidebar" aria-label="设备编队">
      <div className="sidebar-heading">
        <div>
          <span className="eyebrow">FLEET</span>
          <h2>设备编队</h2>
        </div>
        <span className="fleet-total">{studio.devices.length}</span>
      </div>

      <div className="fleet-toolbar">
        <Button variant="primary" className="scan-button" onClick={() => void studio.scanDevices()} disabled={studio.scanning}>
          <Radar size={16} />{studio.scanning ? "扫描中" : "扫描"}
        </Button>
        <IconButton label="手动添加设备" onClick={() => setManualOpen((open) => !open)} className={manualOpen ? "is-active" : ""}>
          <CirclePlus size={17} />
        </IconButton>
        <IconButton label="清空当前编队" onClick={studio.clearFormation} disabled={!studio.devices.length}>
          <Trash2 size={16} />
        </IconButton>
      </div>

      {manualOpen && (
        <div className="manual-device" aria-label="手动添加设备">
          <label>IP 地址<TextInput value={ip} onChange={(event) => setIp(event.target.value)} placeholder="192.168.3.48" /></label>
          <label>设备 ID<TextInput value={deviceId} onChange={(event) => setDeviceId(event.target.value)} placeholder="可留空" /></label>
          <Button className="manual-submit" onClick={addManual}>加入编队</Button>
        </div>
      )}

      <div className="fleet-caption">
        <span>在线设备</span>
        <span>{studio.selectedKeys.size} 已选</span>
      </div>

      <div className="fleet-list">
        {studio.devices.length === 0 && (
          <div className="fleet-empty">
            <Radar size={22} />
            <strong>等待设备加入</strong>
            <span>扫描局域网，或使用加号手动添加。</span>
          </div>
        )}
        {studio.devices.map((device, index) => {
          const key = deviceKey(device);
          const selected = studio.selectedKeys.has(key);
          const robot = ROBOT_META[device.robot];
          return (
            <button
              type="button"
              className={`fleet-device ${selected ? "is-selected" : ""}`}
              key={key}
              onClick={(event) => studio.selectDevice(key, event.ctrlKey || event.metaKey)}
            >
              <span className={`device-index ${robot.className}`}>{String(index + 1).padStart(2, "0")}</span>
              <span className="fleet-device-copy">
                <strong>{device.device_id || "未命名设备"}</strong>
                <small>{device.ip}</small>
                <em>{device.title || `动作 ${device.action}`}</em>
              </span>
              <ChevronRight size={15} aria-hidden="true" />
            </button>
          );
        })}
      </div>

      <p className="multi-select-hint">按住 Ctrl 可为多台设备安排同一个动作。</p>
    </aside>
  );
}
