import { Crosshair, Send, UsersRound, Wifi } from "lucide-react";
import type { ControlStudio } from "../hooks/useControlStudio";
import { deviceKey, ROBOT_META, ROBOTS } from "../lib/robot";
import { Button, SelectField } from "./ui";

export function RehearsalStage({ studio }: { studio: ControlStudio }) {
  return (
    <section className="rehearsal-stage" aria-label="现场排练">
      <header className="stage-heading">
        <div>
          <span className="eyebrow">LIVE REHEARSAL</span>
          <h2>设备编队舞台</h2>
        </div>
        <div className="stage-heading-actions">
          <span className="selection-count"><UsersRound size={15} />{studio.selectedKeys.size} 已选</span>
          <SelectField
            value={studio.assignmentRobot}
            options={ROBOTS.map((robot) => ({ value: robot, label: ROBOT_META[robot].label }))}
            onValueChange={(robot) => studio.setAssignmentRobot(robot as typeof studio.assignmentRobot)}
            ariaLabel="分配后的机器人类型"
          />
          <Button variant="primary" onClick={studio.applySelectedAction} disabled={!studio.selectedAction || studio.selectedKeys.size === 0}>
            <Crosshair size={16} />分配 cue
          </Button>
        </div>
      </header>

      <div className="stage-surface">
        <div className="stage-label stage-label-top">队形 A</div>
        <div className="stage-label stage-label-bottom">观众区</div>
        <div className="stage-line stage-line-one" />
        <div className="stage-line stage-line-two" />
        <div className="stage-line stage-line-three" />
        {studio.devices.length === 0 && (
          <div className="stage-empty">
            <UsersRound size={28} />
            <strong>编队尚未就位</strong>
            <span>扫描设备后，在这里选择并安排动作。</span>
          </div>
        )}
        <div className="stage-devices">
          {studio.devices.map((device, index) => {
            const key = deviceKey(device);
            const robot = ROBOT_META[device.robot];
            const selected = studio.selectedKeys.has(key);
            return (
              <button
                type="button"
                className={`stage-device ${robot.className} ${selected ? "is-selected" : ""}`}
                key={key}
                onClick={(event) => studio.selectDevice(key, event.ctrlKey || event.metaKey)}
              >
                <span className="stage-device-number">{String(index + 1).padStart(2, "0")}</span>
                <span className="stage-device-name">{device.device_id || device.ip}</span>
                <span className="stage-device-action">{device.title || `动作 ${device.action}`}</span>
              </button>
            );
          })}
        </div>
      </div>

      <footer className="stage-footer">
        <span>每个编号都是一台可单独编排的机器人。</span>
        <div>
          <Button onClick={() => void studio.sendSelected()} disabled={!studio.selectedEntries.length || studio.calibrating}><Wifi size={15} />校准后发送</Button>
          <Button variant="primary" onClick={() => void studio.sendFormation()} disabled={!studio.devices.length || studio.calibrating}><Send size={15} />发送全编队</Button>
        </div>
      </footer>
    </section>
  );
}
