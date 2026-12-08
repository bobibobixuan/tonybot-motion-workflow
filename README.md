# Tonybot Unified Monorepo (`admin/tonybot`)

Hiwonder Tonybot（16-DOF 人形机器人）统一研发仓库，整合**240 Hz 物理仿真工作台**、**真机桌面控制端 & Rust 协议核心**、**多机群控客户端**、**ACT-40 / EYPT 动作编解码工具链**与**原创动作 Sim-to-Real 研发技能**。

## 目录结构

| 路径 | 职责 | 原始来源 |
|---|---|---|
| `packages/tonybot-sim/` | 240 Hz Rapier3D 物理仿真核心库 + Three.js 空间化深色 iOS 工作台（1.5 kg 实机配重、非相邻肢体自碰撞阻挡 + 3D OBB SAT 穿模红框告警、实时物理 HUD / 2D 动态重心雷达） | `admin/bot` |
| `apps/studio/` | Hiwonder Studio v0.2.0 真机桌面上位机（Tauri 2 + React 19 + Rust `hiwonder-core` 55B UART 实时串流 / MM32 USB-HID Flash 烧录 / 手掰示教 / `hiwonder-cli` / `scripts/preflight.py`） | `admin/hiwonder-studio@4e781d7` |
| `apps/group-control/` | Tonybot 多机群控 PC 端（Tauri + React + 编舞排练台 + 设计系统） | `admin/group-control-pc@748a270` |
| `.agents/skills/tonybot-action-dev/` | 全新原创动作研发技能：`pose-kit.mjs`（86 动作实机铝架包络 + 单脚配平）+ `sim-action.mjs`（零穿模硬门禁 + 6 工况 Sim-to-Real 域随机化压测 + ACT-40 编译） | `admin/bot` |
| `custom-actions/` | 经 240 Hz Rapier3D 与零穿模验证的原创 `.rob` 动作库（前滚翻、机械街舞、地板陀螺街舞、5 个高难度单脚平衡 Sim-to-Real 基准） | `admin/bot` |
| `tools/python/` & `python-toolkit/` | ACT-40 `.rob` / TEA-32 EYPT 逆向解析、生成与 `rob_safety.py` 硬件包络审计 | `admin/bot` |
| `data/` & `knowledge/` | 200 个官方动作 JSON 数据库、舵机映射与动作库目录文档 | `admin/bot` |
| `simulator/` & `legacy/` | 旧版纯 FK 预览页面（v0.7.14）与历史兼容代码 | `admin/bot` |

## 快速开始

### 1. 物理仿真工作台 (`packages/tonybot-sim`)
```bash
cd packages/tonybot-sim
pnpm install
pnpm test        # 45 项物理与配置回归测试
pnpm dev         # 启动浏览器工作台
```

### 2. 原创动作验证与编译 (`tonybot-action-dev`)
```bash
# 在仓库根目录执行（含 0 穿模门禁 + 86 动作实机铝架限位 + 6 工况 Sim-to-Real 压测）
node .agents/skills/tonybot-action-dev/scripts/sim-action.mjs custom-actions/原创-机械街舞.rob --strict-hardware --sim2real
```

### 3. 真机上位机与 Rust 协议核心 (`apps/studio`)
```bash
cd apps/studio/src-tauri
cargo test       # 运行 hiwonder-core 协议与编解码单测
```

> **安全边界**：Rapier3D 物理仿真与 Sim-to-Real 压测通过代表在标定刚体动力学模型下具备稳定裕度，**不等同于真机硬件免护持认证**。原创或高难度动作首次上真机必须做好人工轻扶与低速测试。
