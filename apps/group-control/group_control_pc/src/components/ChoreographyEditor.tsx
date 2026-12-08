import { BookMarked, Play, Save, Trash2 } from "lucide-react";
import { useState } from "react";
import type { ControlStudio } from "../hooks/useControlStudio";
import { Button, ConfirmDialog, IconButton, TextInput } from "./ui";

export function ChoreographyEditor({ studio }: { studio: ControlStudio }) {
  const [deleteOpen, setDeleteOpen] = useState(false);
  const current = studio.resolvedGroup;

  return (
    <section className="choreography-editor" aria-label="动作编排编辑">
      <header className="inspector-section-heading">
        <div>
          <span className="eyebrow">ACTION EDITOR</span>
          <h2>动作编排</h2>
        </div>
        {current && <IconButton label="删除当前动作编排" onClick={() => setDeleteOpen(true)}><Trash2 size={15} /></IconButton>}
      </header>

      <div className="group-fields">
        <label>编号<TextInput value={studio.groupNumber} inputMode="numeric" onChange={(event) => studio.setGroupNumber(event.target.value)} /></label>
        <label>名称<TextInput value={studio.groupName} onChange={(event) => studio.setGroupName(event.target.value)} placeholder="开场队形" /></label>
      </div>

      <div className="group-actions">
        <Button variant="primary" onClick={studio.saveGroup}><Save size={15} />保存动作</Button>
        <Button onClick={studio.referenceGroup} disabled={!current}><BookMarked size={15} />引用</Button>
      </div>

      <div className="editor-preview">
        {!current && <span>填写编号和名称即可创建动作编排。</span>}
        {current && <><strong>#{String(current.number).padStart(3, "0")} · {current.name}</strong><span>{current.assignments.length} 台设备分配</span></>}
      </div>

      <Button variant="primary" className="send-group-button" onClick={studio.sendGroup} disabled={!current || studio.calibrating}><Play size={15} fill="currentColor" />校准后发送</Button>
      <ConfirmDialog open={deleteOpen} onOpenChange={setDeleteOpen} title="删除动作编排" description={current ? `确定删除 #${current.number} ${current.name}？该操作会更新本地动作组文件。` : ""} confirmLabel="确认删除" onConfirm={() => { setDeleteOpen(false); studio.deleteGroup(); }} />
    </section>
  );
}
