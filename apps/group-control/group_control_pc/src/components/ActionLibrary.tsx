import { BookMarked, Radio, Search } from "lucide-react";
import type { ControlStudio } from "../hooks/useControlStudio";
import { actionTitle, ROBOT_META, ROBOTS } from "../lib/robot";
import { Button, TextInput } from "./ui";

export function ActionLibrary({ studio }: { studio: ControlStudio }) {
  const hasEntries = studio.filteredActions.length + studio.visibleGroups.length > 0;

  return (
    <section className="action-library" aria-label="动作编排库">
      <header className="cue-header">
        <div>
          <span className="eyebrow">ACTION LIBRARY</span>
          <h2>动作编排库</h2>
        </div>
        <Button variant="secondary" onClick={() => void studio.broadcastAction()} disabled={!studio.selectedAction || studio.calibrating}>
          <Radio size={15} />单次广播
        </Button>
      </header>

      <div className="cue-controls">
        <div className="robot-tabs" role="tablist" aria-label="机器人动作库">
          {ROBOTS.map((robot) => (
            <button
              type="button"
              role="tab"
              aria-selected={studio.activeRobot === robot}
              className={`robot-tab ${ROBOT_META[robot].className} ${studio.activeRobot === robot ? "is-active" : ""}`}
              onClick={() => studio.changeRobot(robot)}
              key={robot}
            >
              {ROBOT_META[robot].label}
            </button>
          ))}
        </div>
        <label className="cue-search">
          <Search size={15} />
          <span className="sr-only">检索动作和编排</span>
          <TextInput value={studio.libraryQuery} onChange={(event) => studio.setLibraryQuery(event.target.value)} placeholder="检索动作、编号、名称或设备" />
        </label>
      </div>

      <div className="cue-grid unified-library-grid">
        {!hasEntries && <div className="cue-empty">没有找到匹配的动作或编排。</div>}
        {studio.filteredActions.map((action) => {
          const selected = studio.selectedAction?.action === action.action && studio.selectedAction?.type === action.type;
          return (
            <button type="button" className={`cue-tile ${selected ? "is-selected" : ""}`} onClick={() => studio.selectAction(action)} key={`action-${action.type}-${action.action}-${action.id}`}>
              <span className="cue-number">{String(action.action).padStart(3, "0")}</span>
              <span className="cue-title">{actionTitle(action)}</span>
              <span className="cue-type">预设</span>
            </button>
          );
        })}
        {studio.visibleGroups.map((group) => {
          const selected = studio.selectedGroupNumber === group.number;
          return (
            <button type="button" className={`cue-tile group-action-tile ${selected ? "is-selected" : ""}`} onClick={() => studio.selectGroup(group)} key={`group-${group.number}`}>
              <span className="cue-number"><BookMarked size={14} /></span>
              <span className="cue-title">#{String(group.number).padStart(3, "0")} · {group.name}</span>
              <span className="cue-type">{group.assignments.length} 台</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
