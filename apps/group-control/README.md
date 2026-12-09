# GroupControl（`apps/group-control/`）

> **产品收口定位（重要）**：本目录为**前代独立纯 UDP 多机群控 PC 端（GroupControl Studio v1.5.1）**。其 **UDP 9027/9025 群控核心** 与 **三机种（Tonybot / MechDog / LeArm）SQLite 动作库** 均已吸收进统一旗舰上位机 **[`apps/studio/`（Hiwonder Studio）](../studio/README.md)**；Studio 内进一步新增 **TCP 9028 实时姿态群控** 与 **内置 3D 刚体物理仿真**。本目录目前作为**轻量独立稳定版与历史对照**保留，不再是旗舰演进主入口。

幻尔机器人 PC 群控端的历史独立单仓入口。当前保留实现为 **GroupControl Studio v1.5.1**（`group_control_pc/`），另有协议/架构文档、设计稿与两代历史归档实现；其群控核心已收编进 Hiwonder Studio（见上方收口定位）。

---

## 目录总览

```text
apps/group-control/
├── group_control_pc/      # 当前活跃版本：Tauri 2 + React 19 v1.5.1
│   ├── src-tauri/         # Rust 后端（models/catalog/store/network/state/commands）
│   ├── src/               # React 前端（hooks/useControlStudio.ts + 6 大组件）
│   ├── databases/         # MechDog.db / Tonybot.db / LeArm.db
│   ├── action_groups.json # v1 Document 动作组存储
│   └── 启动.vbs / 启动.bat
├── docs/                  # architecture-and-protocol.md（架构与协议规格）
├── design-system/         # 三份设计稿（仅参考，不参与构建）
│   ├── groupcontrol-tauri/
│   ├── groupcontrol-studio-rehearsal/
│   └── robot-group-control/
├── legacy/                # 历史归档（不维护）
│   ├── python-tkinter/    # Python tkinter 版 group_control_pc.py
│   └── rust-egui/         # eframe/egui 实现，v1.1.0
├── CHANGELOG.md           # 版本变更记录
└── 更新日志/              # 按日期的发布记录（如 2026-07-30.md）
```

> 旧 Python tkinter 与 Rust egui v1.1.0 实现已归档至 `legacy/`；`design-system/` 只保留设计说明。二者均不属于当前构建链路。

---

## 快速启动

前置：Node.js LTS、Rust 工具链、Windows C++ Build Tools（MSVC）、WebView2 Runtime。

```powershell
cd apps/group-control/group_control_pc

# 首次使用：仓库不含预编译 .exe，必须先本地构建
npm install
npm run check
npm run build
cargo test --manifest-path .\src-tauri\Cargo.toml
npm run tauri -- build --no-bundle

# 运行
.\target\release-1.5.1\release\group-control-studio.exe
# 或构建完成后无黑屏启动：双击 启动.vbs
```

需要分发安装包时执行 `npm run tauri -- build`，产物在 `target/release-1.5.1/release/bundle/nsis/`。

基本操作顺序：扫描设备 → 手动补漏 → 选机型与动作 → 分配到选中设备 → 「校准后发送」或「发送全编队」→ 保存动作组。注意机器人协议**没有动作执行回执**，发送报告只代表 UDP 包已写出。

---

## 文档索引

- [Hiwonder Studio 统一旗舰上位机（收口主入口）](../studio/README.md) — 已收编本端 UDP 9027/9025 群控核心与三机种 SQLite 动作库，并新增 TCP 9028 实时群控与内置 3D 物理仿真。
- [GroupControl Studio 架构与协议规格 v1.5.1-r1](./docs/architecture-and-protocol.md) — 8 个 Tauri 命令、前端状态流、UDP 9027/9025 协议、Wi-Fi RTT 校准算法、SQLite 与 `action_groups.json`、构建/版本同步。
- [group_control_pc 使用说明](./group_control_pc/README.md) — 首次构建、控制台操作、协议速查与工程结构。
- [CHANGELOG.md](./CHANGELOG.md) 与 [更新日志/2026-07-30.md](./更新日志/2026-07-30.md) — 版本历史。
- [Hiwonder Studio 技术规格（TCP 9028 链路）](../studio/docs/technical_spec_v0.2.0.md) — 群控另一条实时链路的完整规格。
