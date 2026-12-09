# Tonybot Unified Monorepo

**Hiwonder Tonybot 16-DOF 人形机器人开源统一单仓（v0.9.0）**

产品已收口为 **1 个统一旗舰桌面端 Hiwonder Studio（`apps/studio/`，已完整收编多机群控并正式接入 `@avorenq/tonybot-sim` 240 Hz Rapier3D 物理）+ 1 个可嵌入物理引擎库 `@avorenq/tonybot-sim`（独立工作台 / 无头压测）+ 离线动作研发底座 + 2 个前代历史版（`apps/group-control`、`simulator`）**。
整合**非相邻肢体自碰撞与穿模检测**、**从零原创动作合成与 6 工况 Sim-to-Real 压测**、**真机上位机与 Rust 协议核心**、**UDP 9027/9025 + TCP 9028 多机群控**，以及 **ACT-40 / TEA-32 EYPT 动作编解码与安全审计工具链**。当前版本：`0.9.0`；仓库状态与交接基线见 [HANDOFF.md](HANDOFF.md)。

> 物理仿真、稳定裕度与域随机化结果仅供研发参考，**不是实机安全认证**。

---

## 全仓架构

```mermaid
flowchart TB
    subgraph SRC["单一事实源"]
        GLB["simulator/assets/tonybot_rigged.glb<br/>16 舵机枢轴 + 15 mesh AABB"]
        DATA["data/official-actions/<br/>200 官方动作 JSON"]
        PJ["packages/tonybot-sim/data/physics.json<br/>17 刚体 / 16 关节 / 1.5 kg"]
    end

    subgraph CORE["离线研发底座 + 可嵌入物理引擎库"]
        SIM["packages/tonybot-sim / @avorenq/tonybot-sim<br/>Rapier3D 240Hz + OBB SAT + CoM/支撑面<br/>独立工作台 + 无头压测 + 可嵌入 3D 物理内核"]
        SKILL[".agents/skills/tonybot-action-dev<br/>pose-kit + sim-action.mjs"]
        CA["custom-actions/<br/>8 个原创 .rob"]
        PY["tools/python/<br/>ACT-40/EYPT + rob_safety.py"]
    end

    subgraph APP["唯一统一旗舰桌面端"]
        STUDIO["apps/studio — Hiwonder Studio v0.11.2<br/>Tauri 2 + React 19 + Rust hiwonder-core<br/>UDP 9027/9025 + TCP 9028 · 4–10 台阵列场景<br/>@avorenq/tonybot-sim 3D 物理（240Hz）"]
    end

    subgraph HIST["前代历史版（保留对照，不再平级并列）"]
        FLEET["apps/group-control<br/>GroupControl Studio v1.5.1<br/>前代独立纯 UDP 群控，协议与 DB 已被 Studio 收编"]
        VIEW["simulator/<br/>旧版纯 FK 预览器<br/>历史参考，不用于物理验证"]
    end

    DOC["knowledge/ 权威文档中心<br/>白皮书 01–19 + README"]
    LEG["legacy/ 去重归档<br/>apps/group-control/legacy/"]

    GLB --> PJ
    GLB --> SIM
    DATA --> SIM
    PJ --> SIM
    SIM --> SKILL
    SKILL --> CA
    CA --> PY
    DATA --> PY
    SIM -->|"3D 物理内核嵌入"| STUDIO
    FLEET -.->|"协议与 SQLite DB 已吸收"| STUDIO
    VIEW -.-> GLB
    DOC -.-> CORE
    DOC -.-> APP
    LEG -.-> HIST

    classDef src fill:#eef4ff,stroke:#4c78a8;
    classDef core fill:#eafaf1,stroke:#2e8b57;
    classDef app fill:#fff5e6,stroke:#d48806;
    classDef hist fill:#f5f5f5,stroke:#999999;
    class GLB,DATA,PJ src;
    class SIM,SKILL,CA,PY core;
    class STUDIO app;
    class FLEET,VIEW hist;
```

---

## 产品收口与模块总表

| 定位 | 模块 | 说明 |
|---|---|---|
| **唯一统一旗舰桌面端** | `apps/studio/`（Hiwonder Studio v0.11.2） | UDP 9027/9025 与 TCP 9028 群控、4 至 10 台阵列预演和节目编排，动作工作台集成 `@avorenq/tonybot-sim` 240 Hz Rapier3D 物理引擎 |
| 可嵌入物理仿真引擎库 | `packages/tonybot-sim/`（`@avorenq/tonybot-sim`） | 既可独立作为浏览器工作台与无头压测引擎，也作为 `apps/studio/` 的 3D 物理仿真内核 |
| 离线动作研发底座 | `.agents/skills/tonybot-action-dev/` + `custom-actions/` + `tools/python/` + `data/official-actions/` | 参数化合成、240 Hz 零穿模门禁、ACT-40/EYPT 编解码与安全审计、200 官方动作数据库 |
| 前代历史版① | `apps/group-control/`（GroupControl Studio v1.5.1） | 前代独立纯 UDP 群控，核心协议与 SQLite 动作库已被 Studio 吸收，作为轻量独立稳定版 / 历史对照保留，**不再与 Studio 并列为平级新主线** |
| 前代历史版② | `simulator/` | 旧版纯 FK 预览器，仅作历史参考，**不用于物理验证** |

### 1. 可嵌入 240 Hz Rapier3D 物理仿真引擎与工作台 — `packages/tonybot-sim`

- **实机物理拓扑与配重标定**：每腿 5-DOF 串联链（`hip_roll → hip_pitch → knee → ankle_pitch → ankle_roll`，**ID1/ID9 为踝侧摆 Z 轴**）；整机约 `1.5 kg`；LX-824HV `0–1000 = 0°–240°`（0.24°/unit）；多轴同步速度插补；自由刚体，**无磁铁/焊接/扶正弹簧**。
- **真实碰撞阻挡 + 3D OBB SAT 穿模告警**：默认启用 6 组非相邻肢体碰撞阻挡（手臂↔双腿、左臂↔右臂、左腿↔右腿），15 轴 SAT 检测 38 对肢体；穿模 `≥ 4 mm` 自动亮红碰撞盒并在 HUD 告警。
- **空间化工作台**：FK / Rapier3D 双模式、7 组标定姿态、200 官方动作检索、16 路舵机滑杆、全屏 `.rob` 拖入（自动识别地板/滚翻类并切换断电策略）、2D CoM 支撑多边形雷达、可开关 3D 叠层（`com/trail/gravity/colliders`）、物理参数热调、前推/侧推冲量测试、`servoHold` 闭环开关、`physics.json` 导出。
- **验证基线**：45/45 项自动化测试（config 11 / fkGroundAlign 4 / physics 21 / stability 9），含 17 号大鹏展翅完整 30 帧（10.7 s）开环单脚站立约 6.5 s 不倒。

### 2. 原创动作研发技能与动作库 — `.agents/skills/tonybot-action-dev` + `custom-actions/`

- `pose-kit.mjs`：从 86 个官方明文动作（2,960 帧）提取实机铝架包络 `HARDWARE_ENVELOPE`，提供 `shiftWeightToFoot`、`singleLegPose`、`squatAndLean`、`mirrorPose`、`appendTransition` 等参数化合成器。
- `sim-action.mjs`：240 Hz Headless Rapier3D 验证 + ACT-40 编译器；硬门禁为 `--strict-hardware`、零穿模（`--max-clip 4.0`）与 `--sim2real` **6 工况域随机化矩阵**（`loop_2x` / `low_friction_0.45` / `soft_servo_80pct` / `slow_0.75x` / `fast_1.2x` / `slope_1.5deg`）。
- `custom-actions/`：8 个从零合成、零穿模、经仿真验证的原创 `.rob`，见下表。

### 3. 唯一统一旗舰桌面端 Hiwonder Studio — `apps/studio`

- 技术栈：Tauri 2 + React 19 + TypeScript + Tailwind CSS + Rust（`hiwonder-core` + `hiwonder-cli`）。
- 双 USB 硬件链路：① 虚拟串口 → ESP32 主控（MicroPython REPL、Wi-Fi 配网、55 字节 UART 16 舵机实时串流）；② 免驱 USB-HID `0x0483:0x5750` → MM32F103 舵机板（16 MB Flash 动作组烧录、手掰示教、零位校准）。含零依赖 Windows 预检脚本 `scripts/preflight.py`。
- **多机群控已完整收编**：Rust `hiwonder-core` 同时内置 UDP 9027/9025 群控/编排 + 新一代 TCP 9028 实时姿态群控 + 3 份 SQLite 动作库；`apps/group-control` 不再作为平级新主线。
- **3D 物理仿真**支持 240 Hz 物理、3D FK、2D 骨骼、头颈与穿模告警、CoM 裕度和地板模式。
- **阵列场景**支持 4 至 10 台 Tonybot 的舞台预演、错拍镜像和 UDP／TCP 节目生成，操作见 [Hiwonder Studio 使用说明](apps/studio/README.md#阵列场景与真机节目)。
- v0.11.0 本地通过 25 项 Rust 单测、3 项阵列回归、Tauri 检查和 Vite 生产构建。机群现场验证边界见 [交接](HANDOFF.md)。

### 4. 前代群控端与 Python 工具链 — `apps/group-control` + `tools/python`

- `apps/group-control/`：前代独立纯 UDP 群控端 GroupControl Studio v1.5.1（Tauri + React 集群编舞排练台 `group_control_pc/` 与界面设计系统 `design-system/`）；核心协议与 SQLite 动作库已被 Studio 吸收，本目录作为轻量独立稳定版 / 历史对照保留，**不再与 Studio 并列为平级新主线**。
- `tools/python/`：ACT-40 / EYPT 编解码、`rob_safety.py` 硬件包络审计、`dance_workflow.py` 编译流程；`data/official-actions/` 提供 200 个官方动作 JSON 数据库。
- `simulator/`：前代历史版②，旧版纯 FK 预览器，仅作历史参考，不用于物理验证（见「仓库目录结构」）。

---

## 完整文档导航总表

| 文档 | 用途 |
|---|---|
| [README.md](README.md) | 本文件：统一单仓总门户 |
| [knowledge/README.md](knowledge/README.md) | 权威知识中心总索引（当前经 `knowledge/docs/README.md` 维护） |
| 白皮书 [01–14](knowledge/docs/README.md) | 项目总览 / 逆向 / 安全 / 编舞 / 设备控制 / 验证发布 / 动作库目录 / 编舞 SOP / Python 指南 / 多机分组 / Motion Studio 规划 / motion.json / 预览器规范 / 舵机布局 |
| [15-物理建模与仿真架构](knowledge/docs/15-物理建模与仿真架构.md) | 四项物理建模根因、240 Hz 引擎推导、Sim-to-Real 证据链 |
| [16–19 号白皮书](knowledge/README.md) | 本轮新增的仿真工作台 / 原创动作 / 上位机 / 群控专题（以知识中心实时索引为准） |
| [工作台操作手册与库 API](packages/tonybot-sim/docs/workbench-and-api.md) | Mermaid 架构图、全部面板操作、TypeScript API、`physics.json` Schema、38 对自碰撞清单、GLB 运行时重挂 |
| [packages/tonybot-sim/README.md](packages/tonybot-sim/README.md) | 仿真子包快速启动、核心 API、校准与 45 项验证 |
| [Studio 技术规范 v0.2.0](apps/studio/docs/technical_spec_v0.2.0.md) | 双 USB 拓扑、Rust 核心、上位机架构 |
| [Studio CLI 与排障](apps/studio/docs/cli-and-troubleshooting.md) | `hiwonder-cli` 命令、预检与常见故障 |
| [群控架构与协议](apps/group-control/docs/architecture-and-protocol.md) | 前代独立纯 UDP 群控版的 UDP 发现 / TCP 实时帧 / 群控调度协议（核心已被 Studio 收编，历史对照） |
| [原创动作库](custom-actions/README.md) | 8 个原创 `.rob` 完整档案、复测命令、真机护持清单 |
| [原创动作研发技能](.agents/skills/tonybot-action-dev/SKILL.md) | 六步研发闭环、6 工况压测与交付规范 |
| [WonderCode 工具箱](wondercode-toolkit/README.md) | WonderCode 示例与文档 |
| [HANDOFF.md](HANDOFF.md) | 当前基线、已解决根因与待真机核验项 |
| [CHANGELOG.md](CHANGELOG.md) / [changelog/](changelog/) | 版本历史与逐版本条目 |

---

## 仓库目录结构

```text
tonybot/
├── AGENTS.md                       # Agent 协作规范（唯一版本）
├── README.md                       # 统一单仓总门户
├── HANDOFF.md                      # 当前交接基线（v0.9.0）
├── VERSION / CHANGELOG.md          # 0.9.0 / 版本日志
├── changelog/                      # 与 CHANGELOG.md 同步的逐版本条目
├── packages/
│   └── tonybot-sim/                # 240Hz Rapier3D 引擎 + OBB SAT + Three.js 工作台 + 可嵌入 3D 物理内核（@avorenq/tonybot-sim）
│       ├── docs/workbench-and-api.md
│       ├── src/                    # config / types / robParser / timeline / physics / rig / render / workbench
│       ├── data/physics.json
│       └── tests/                  # config 11 / fkGroundAlign 4 / physics 21 / stability 9
├── apps/
│   ├── studio/                     # Hiwonder Studio 统一旗舰桌面端 (Tauri 2 + React 19 + Rust)
│   │   ├── docs/                   # technical_spec_v0.2.0.md / cli-and-troubleshooting.md
│   │   ├── scripts/preflight.py
│   │   ├── src/components/         # TonybotSim3DViewport.tsx（已接入 @avorenq/tonybot-sim 3D 物理）
│   │   └── src-tauri/crates/       # hiwonder-core (Windows 19/19) + hiwonder-cli
│   └── group-control/              # 前代独立纯 UDP 群控 v1.5.1（已收编进 Studio，历史对照）
│       ├── docs/                   # architecture-and-protocol.md
│       ├── group_control_pc/       # Tauri + React 主程序
│       ├── design-system/          # 界面设计系统
│       └── legacy/                 # python-tkinter / rust-egui 历史实现（去重归档）
├── .agents/skills/tonybot-action-dev/
│   ├── SKILL.md
│   ├── references/kinematics-and-servos.md
│   └── scripts/                    # pose-kit.mjs + sim-action.mjs
├── custom-actions/                 # 8 个原创 .rob + README.md
├── knowledge/                      # 权威文档中心：白皮书 01–19 + README
│   ├── README.md
│   ├── docs/                       # 01-项目总览 … 15-物理建模与仿真架构 … 19
│   └── wondercode/
├── data/official-actions/          # 200 官方动作 JSON 数据库 + schema.md
├── tools/python/                   # ACT-40 / EYPT 编解码 + rob_safety.py
├── simulator/                      # 旧版纯 FK 预览页（历史参考，不用于物理验证）
│   └── assets/tonybot_rigged.glb   # 单一事实源，禁移动
├── python-toolkit/ / wondercode-toolkit/  # 保留不动的工具与示例
└── legacy/                         # 去重归档（README.md 索引）
```

---

## 内置原创动作库（`custom-actions/`）

全部动作均使用 `tonybot-action-dev` 技能从零合成，经 240 Hz Rapier3D 物理仿真与 86 动作实机铝架包络校验（**零真机免护持承诺，首次上机务必护持**）。完整档案见 [custom-actions/README.md](custom-actions/README.md)。

| 动作文件 | 帧数 / 时长 | 穿模深度 | 仿真验证亮点 |
|---|---:|---:|---|
| `原创-机械街舞.rob` | 58 f / 21.48 s | `0.0 mm` | Popping 波浪 + Locking 指天 + 左右单脚踢步 + B-Boy 侧踢定格；**6/6 Sim-to-Real 全绿**，`violations = 0` |
| `原创-地板陀螺街舞.rob` | 66 f / 23.77 s | `0.0 mm` | 双臂微外弯压地划水 + 空中风车腿 + 后桥爆起；单轮偏航 **+314.1°** / 两轮 **+628.7°**，`endTilt = 0.2°` |
| `原创-前滚翻.rob` | 10 f / 5.23 s | — | 倒立推地翻越 180° + 后桥复位；单轮 **359.9°**（前进 **+57 cm**）/ 两轮 **719.9°** |
| `高难-单脚前抬接燕式.rob` | 26 f / 15.72 s | `0.0 mm` | 单脚不落地连续前抬→42° 水平燕式钟摆（单脚 `9.94 s`，抬脚 `12.6 cm`）；**6/6 全绿** |
| `高难-深度燕式展翼.rob` | 30 f / 18.04 s | `0.0 mm` | 42° 深度水平燕式 + 展翼/超人前伸/后掠臂扫动（单脚 `12.48 s`，抬脚 `12.9 cm`）；**6/6 全绿** |
| `高难-单脚深蹲起.rob` | 30 f / 16.54 s | `0.0 mm` | 支撑膝 `-47° → +42°`（89° 行程）全程零触地单脚深蹲起（单脚 `11.60 s`）；**6/6 全绿** |
| `高难-单脚直腿前踢定格.rob` | 30 f / 16.32 s | `0.0 mm` | 直腿水平前踢空中定格 `1.5 s` + 悬腿敬礼（单脚 `11.45 s`，抬脚 `14.1 cm`）；**6/6 全绿** |
| `高难-芭蕾侧踢高举.rob` | 24 f / 13.52 s | `0.0 mm` | 摆动腿直腿外展 48° + 躯干反倾配重（单脚 `7.76 s`，抬脚 `10.9 cm`）；6 工况 **5/6 通过** |

---

## 快速开始

### 1. 启动 3D 物理仿真工作台（`packages/tonybot-sim`）

需要 Node.js `>= 20` 与 `pnpm`：

```bash
cd packages/tonybot-sim
pnpm install
pnpm test        # 45 项配置、稳定性与 Rapier3D 物理回归测试
pnpm dev         # Vite 默认 http://localhost:5173（支持拖入 .rob 与实时穿模检测）
```

### 2. 验证或编译原创 `.rob` 动作（`tonybot-action-dev`）

在仓库根目录运行：

```bash
# 直立/单脚动作：硬件包络 + 零穿模 + 6 工况 Sim-to-Real
node .agents/skills/tonybot-action-dev/scripts/sim-action.mjs \
  custom-actions/原创-机械街舞.rob --strict-hardware --sim2real

# 地面/滚翻/陀螺动作：关闭跌倒断电并验证 2 轮连播
node .agents/skills/tonybot-action-dev/scripts/sim-action.mjs \
  custom-actions/原创-地板陀螺街舞.rob --floor --strict-hardware --loops 2 --trace
```

### 3. Python 动作安全包络审计（`tools/python`）

```bash
python tools/python/rob_safety.py custom-actions/原创-机械街舞.rob --actions-dir python-toolkit/动作
```

### 4. Hiwonder Studio 旗舰端：Rust 核心 + 3D 物理集成校验（`apps/studio`）

需要 Rust 工具链（`cargo`）与 Node.js：

```bash
# hiwonder-core：Windows 下 19/19 全绿，hiwonder-cli 编译通过
cargo test --manifest-path apps/studio/src-tauri/crates/hiwonder-core/Cargo.toml
# 前端集成 @avorenq/tonybot-sim：tsc --noEmit + Vite 生产构建（自动打包 tonybot_rigged.glb）
cd apps/studio && npm install && npm run check && npm run build
cd apps/studio && npm run dev   # Tauri 桌面开发模式
```

---

## 安全与仿真边界声明

> **重要提示**：本仓库中的 Rapier3D 物理仿真、自碰撞检测、6 工况 Sim-to-Real 域随机化压测与 `rob_safety.py` 包络检查，仅代表动作在标定刚体模型与静态限位下具备合理稳定裕度，**不等同于真机硬件安全认证**。
> - 任何新合成的高难度单脚平衡、翻滚或地板动作首次部署到实体 Tonybot 前，请确认电池电压充足（`> 11.8 V`），在平整防撞地面上低速测试并做好全程人工轻扶护持；详见 [custom-actions/README.md](custom-actions/README.md)。
> - `simulator/index.html` 是纯 FK 姿态预览器，不输出任何安全/平衡/COM/支撑面结论；安全审计始终由 `rob_safety.py` 负责。
> - 如真机出现与仿真不同的倾倒方向或舵机滞后，可将其作为 Sim-to-Real 误差证据反馈用于进一步标定 `packages/tonybot-sim/data/physics.json`。

## 许可证

见根目录 [LICENSE](LICENSE)。
