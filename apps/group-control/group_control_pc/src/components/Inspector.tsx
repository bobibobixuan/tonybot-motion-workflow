import { CircleAlert, Gauge, RefreshCcw, Sparkles, Wifi } from "lucide-react";
import type { ControlStudio } from "../hooks/useControlStudio";
import { actionTitle, ROBOT_META } from "../lib/robot";
import { ChoreographyEditor } from "./ChoreographyEditor";
import { Button, StatusDot } from "./ui";

export function Inspector({ studio }: { studio: ControlStudio }) {
  const tone = studio.notice.tone === "danger" ? "danger" : studio.notice.tone === "warning" ? "warning" : "success";
  return (
    <aside className="rehearsal-inspector" aria-label="排练信息与动作组">
      <section className="current-cue">
        <div className="inspector-section-heading">
          <div>
            <span className="eyebrow">NOW SELECTED</span>
            <h2>当前动作</h2>
          </div>
          <Sparkles size={17} />
        </div>
        {studio.selectedGroup ? (
          <div className="current-cue-copy">
            <span className="robot-dog">已保存编排</span>
            <strong>#{String(studio.selectedGroup.number).padStart(3, "0")} · {studio.selectedGroup.name}</strong>
            <small>{studio.selectedGroup.assignments.length} 台设备分配</small>
          </div>
        ) : studio.selectedAction ? (
          <div className="current-cue-copy">
            <span className={ROBOT_META[studio.activeRobot].className}>{ROBOT_META[studio.activeRobot].label}</span>
            <strong>{actionTitle(studio.selectedAction)}</strong>
            <small>动作 {studio.selectedAction.action} · 类型 {studio.selectedAction.type}</small>
          </div>
        ) : <p>从动作编排库选择一个动作。</p>}
      </section>

      <section className="calibration-settings">
        <div className="inspector-section-heading"><span><Gauge size={16} />Wi-Fi 校准</span></div>
        <label>探测轮数<input type="number" min="2" max="5" value={studio.probeCount} onChange={(event) => studio.updateProbeCount(event.target.value)} /><small>轮</small></label>
        <label>响应窗口<input type="number" min="80" max="1500" value={studio.probeTimeoutMs} onChange={(event) => studio.updateProbeTimeoutMs(event.target.value)} /><small>ms</small></label>
        <Button className="calibrate-button" onClick={() => void studio.calibrateFormation()} disabled={!studio.devices.length || studio.calibrating}><Wifi size={15} />{studio.calibrating ? "校准中" : "校准编队"}</Button>
        <CalibrationSummary calibration={studio.calibration} />
      </section>

      <div className={`studio-notice notice-${studio.notice.tone}`}><StatusDot tone={tone} /><CircleAlert size={15} /><span>{studio.notice.message}</span><Button variant="quiet" className="reload-data" onClick={() => void studio.loadInitialData()}><RefreshCcw size={14} /></Button></div>
      <ChoreographyEditor studio={studio} />
    </aside>
  );
}

function CalibrationSummary({ calibration }: { calibration?: ControlStudio["calibration"] }) {
  if (!calibration) return <span className="calibration-summary">尚未校准</span>;
  const ready = calibration.entries.filter((entry) => entry.copies > 0).length;
  const unstable = calibration.entries.filter((entry) => entry.status === "unstable").length;
  const latencies = calibration.entries
    .map((entry) => entry.medianRttMs)
    .filter((value): value is number => typeof value === "number")
    .sort((left, right) => left - right);
  const latency = latencies[Math.floor(latencies.length / 2)];
  return <span className={`calibration-summary ${ready === calibration.entries.length ? "is-ready" : "is-warning"}`}>{ready}/{calibration.entries.length} 就绪{unstable ? ` · ${unstable} 波动` : ""}{latency !== undefined ? ` · ${latency}ms` : ""}</span>;
}
