import { Activity, RadioTower } from "lucide-react";
import type { ControlStudio } from "../hooks/useControlStudio";
import { ActionLibrary } from "./ActionLibrary";
import { FleetSidebar } from "./FleetSidebar";
import { Inspector } from "./Inspector";
import { RehearsalStage } from "./RehearsalStage";
import { StatusDot } from "./ui";

export function StudioShell({ studio }: { studio: ControlStudio }) {
  const tone = studio.notice.tone === "danger" ? "danger" : studio.notice.tone === "warning" ? "warning" : "success";
  return (
    <main className="studio-app">
      <header className="studio-header">
        <div className="studio-brand">
          <div className="studio-brand-mark"><RadioTower size={21} /></div>
          <div><span>GROUPCONTROL STUDIO</span><h1>机器人排练台</h1></div>
        </div>
        <div className="studio-session">
          <span><StatusDot tone={tone} />本地 UDP 控制</span>
          <small>9025 / 9027</small>
          <b><Activity size={15} />{studio.devices.length} 台设备</b>
        </div>
      </header>

      <div className="studio-layout">
        <FleetSidebar studio={studio} />
        <div className="studio-main">
          <RehearsalStage studio={studio} />
          <ActionLibrary studio={studio} />
        </div>
        <Inspector studio={studio} />
      </div>
    </main>
  );
}
