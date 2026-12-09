# design-system/ — 历史设计探索参考

本目录保存群控端（GroupControl）早期的设计系统生成结果，属于**历史设计探索参考**，
**不是当前 UI 的强制规范**。当前前端实现以 `../group_control_pc/`（Tauri 2 + React 19）为准。

## 目录内容

- `groupcontrol-tauri/`：Tauri 版群控台的设计系统（MASTER.md + `pages/control-console.md`）。
  其中 `MASTER.md` 的页面规则引用已修复为相对路径 `./pages/control-console.md`。

## 已清理内容

以下目录为重复或错配产物，已删除：

- `robot-group-control/`：与 `groupcontrol-tauri/` 设计规则重复的副本。
- `groupcontrol-studio-rehearsal/`：错配的医疗行业模板（Healthcare App），与机器人群控场景不符。

如需重新生成设计系统，请以当前前端代码实际使用的样式与组件为准，不要直接照搬本目录的历史规则。
