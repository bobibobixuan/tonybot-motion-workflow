# apps/group-control/legacy/ — 群控端遗留实现归档

本目录归档 GroupControl PC 端两代已被取代的遗留实现，便于历史追溯，不代表当前活跃版本。

## 归档内容

### 1. Python tkinter 版

- 位置：`python-tkinter/group_control_pc.py`
- 说明：基于 Python tkinter 的最早桌面实现。

### 2. Rust egui 版（v1.1.0）

- 位置：`rust-egui/`
- 文件：`Cargo.toml`（包名 `group-control-pc`，版本 `1.1.0`）、`Cargo.lock`、`src/main.rs`
- 说明：基于 eframe/egui 0.31 的第二代桌面实现。

## 当前活跃版本

**`../group_control_pc/`** — Tauri 2 + React 19 v1.5.1，是当前唯一维护的群控 PC 端实现。
其 `src-tauri/`（Rust 后端）、`package.json` 与 `src/*.tsx`、`components/`、`hooks/`、`lib/`、`styles.css`（React 前端）
均为活跃代码，请勿与上述遗留实现混淆。
