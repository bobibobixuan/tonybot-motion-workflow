# TonybotTool

**Hiwonder Tonybot 16-DOF 人形机器人全栈研发工具箱与统一单仓（Monorepo）**

整合 **240 Hz Rapier3D 物理仿真工作台**、**非相邻肢体自碰撞与穿模检测**、**从零原创动作合成与 Sim-to-Real 压测技能**、**真机桌面上位机 & Rust 协议核心（Hiwonder Studio）**、**多机群控客户端**以及 **ACT-40 / TEA-32 EYPT 动作编解码与安全审计工具链**。

---

## 核心特性

### 1. 240 Hz Rapier3D 物理仿真引擎 & 空间化工作台 (`packages/tonybot-sim`)
- **实机物理拓扑与配重标定**：基于真实 16-DOF Tonybot 机械结构（每腿 5-DOF 串联链：`hip_roll → hip_pitch → knee → ankle_pitch → ankle_roll`，`ID1/ID9` 为踝侧摆 Z 轴；`1.500 kg` 实机 BOM 质量分布；LX-824HV `240°` 行程与多轴同步速度插补）。
- **真实肢体自碰撞阻挡 + 3D OBB SAT 穿模告警**：
  - 物理引擎默认启用 6 组非相邻肢体碰撞阻挡（手臂↔双腿、左臂↔右臂、左腿↔右腿真实互挡，杜绝“穿手穿腿”假通过）。
  - 内置 15 轴 3D OBB SAT 精确穿透深度检测，发生 `≥ 4 mm` 穿模时 3D 视口自动亮起**红色碰撞盒线框**并在 HUD 实时告警。
- **可自定义实时物理 HUD & 3D 叠加层**：
  - 空间化深色 iOS 风格全屏工作台，支持拖入任意 `.rob` 文件直接仿真（自动识别俯卧/仰卧/滚翻/地板陀螺类动作并切换跌倒断电策略）。
  - 实时显示重力加速度矢量、动态 3D 重心轨迹与速度箭、2D X–Z 重心支撑多边形投影雷达、姿态角、稳定裕度、地面摩擦、最大舵机追踪误差与自碰撞状态。
- **物理回归测试**：45/45 项自动化测试覆盖 `STAND_POSE`、`10号鞠躬`、`17号大鹏展翅`（纯开环单脚站立 `6.5 s` 不倒）、`7号俯卧撑`、`8号仰卧起坐`（对照 18 张实机实拍标定）。

### 2. 原创动作物理研发技能 & Sim-to-Real 压测 (`/.agents/skills/tonybot-action-dev`)
- **参数化运动学合成库 (`pose-kit.mjs`)**：
  - 内置从 86 个官方明文动作（2,960 帧）提取的实机铝架限位包络 `HARDWARE_ENVELOPE`（`min / max / maxDelta`）与 `checkHardwareEnvelope()` 审计。
  - 提供非对称蹬地单脚重心转移 `shiftWeightToFoot()`、声明式单脚配平构建器 `singleLegPose()`、闭链平脚下蹲 `squatAndLean()`、精确左右镜像 `mirrorPose()` 与自动防超步拆帧 `appendTransition()`。
- **Headless 物理验证与 ACT-40 编译器 (`sim-action.mjs`)**：
  - 硬门禁：`--strict-hardware`（实机包络零越界）+ 默认 `--max-clip 4.0`（非相邻肢体零穿模）+ 速度/跌倒校验。
  - `--sim2real` **6 工况域随机化压力矩阵**：`loop_2x`（连续 2 轮）、`low_friction_0.45`（光滑瓷砖）、`soft_servo_80pct`（电量下降/齿轮背隙）、`slow_0.75x`（准静态）、`fast_1.2x`（动态惯性冲击）、`slope_1.5deg`（1.5° 倾斜地面扰动）。

### 3. Hiwonder Studio 真机上位机与 Rust 协议核心 (`apps/studio`)
- **技术栈**：Tauri 2 + React 19 + TypeScript + Tailwind CSS + Rust (`hiwonder-core` + `hiwonder-cli`)。
- **双 USB 硬件通信拓扑**（详见 `apps/studio/docs/technical_spec_v0.2.0.md`）：
  1. **USB ①（虚拟串口 COM）→ ESP32 主控板**：MicroPython REPL 交互、Wi-Fi 配网、55 字节 UART 16 舵机实时串流播放（`play`）。
  2. **USB ②（免驱 USB-HID `0x0483:0x5750`，用途页 `0x008C/0x0001`）→ MM32F103 舵机控制板**：16 MB Flash 动作组固化烧录、手掰示教电位器读取、零位偏差校准。
- **预检与命令行工具**：包含零依赖 Windows 预检脚本 `apps/studio/scripts/preflight.py` 与 Rust 终端 `hiwonder-cli`（`hiwonder-core` 15/15 单测通过）。

### 4. 多机群控 PC 端 & Python 动作工具链 (`apps/group-control`, `tools/python`)
- **`apps/group-control/`**：Tauri + React 多机集群编舞排练台（`group_control_pc/`）及界面设计系统（`design-system/`）。
- **`tools/python/` & `data/`**：ACT-40 `.rob` 二进制逆向解析/生成、TEA-32 (`EYPT`) 解密、`rob_safety.py` 硬件安全包络审计，以及 200 个官方动作 JSON 数据库。

---

## 仓库目录结构

```text
TonybotTool/
├── packages/
│   └── tonybot-sim/              # 240 Hz Rapier3D 物理引擎、自碰撞检测 & Three.js 工作台
├── apps/
│   ├── studio/                   # Hiwonder Studio v0.2.0 (Tauri 2 + React + Rust hiwonder-core/cli)
│   └── group-control/            # Tonybot 多机群控 PC 端 & 设计系统
├── .agents/
│   └── skills/
│       └── tonybot-action-dev/   # 原创动作研发技能 (pose-kit.mjs + sim-action.mjs + 运动学参考)
├── custom-actions/               # 8 个从零合成并通过物理/零穿模验证的原创 .rob 动作
├── tools/python/                 # ACT-40 / EYPT 编解码与 rob_safety.py 安全包络审计
├── python-toolkit/               # Python 动作编舞与批量工具
├── data/                         # 200 官方动作 JSON 库与舵机映射数据
├── knowledge/                    # 协议分析与动作库目录文档
├── simulator/                    # 旧版纯 FK 预览页面 (v0.7.14 历史参考)
└── legacy/                       # 历史兼容资产
```

---

## 内置原创动作库 (`custom-actions/`)

全部动作均使用 `tonybot-action-dev` 技能从零合成，经 240 Hz Rapier3D 物理仿真与 86 动作实机铝架包络校验（**零真机免护持承诺，首次上机请务必做好护持**）：

| 动作文件 | 帧数 / 时长 | 穿模深度 | 仿真验证亮点 |
|---|---:|---:|---|
| `原创-机械街舞.rob` | 58f / 21.48 s | `0.0 mm` | Popping 波浪 + Locking 指天 + 左右单脚踢步 + B-Boy 侧踢定格；**6/6 Sim-to-Real 全绿**，`rob_safety.py violations = 0` |
| `原创-地板陀螺街舞.rob` | 66f / 23.77 s | `0.0 mm` | 双臂微外弯对向压地划水 + 空中风车腿 + 后桥爆起；单轮纯刚体偏航旋转 **`+314.1°`** / 两轮 **`+628.7°`**，起身 `endTilt = 0.2°` |
| `原创-前滚翻.rob` | 10f / 5.23 s | — | 倒立推地翻越 180° + 后桥复位；单轮连续前翻 **`359.9°`**（前进 `+57 cm`）/ 两轮 **`719.9°`**，落定 `endTilt = 0.2°` |
| `高难-单脚前抬接燕式.rob` | 26f / 15.72 s | `0.0 mm` | 单脚不落地连续前抬→42° 水平燕式钟摆（单脚 `9.94 s`，抬脚 `12.6 cm`）；**6/6 Sim-to-Real 全绿** |
| `高难-深度燕式展翼.rob` | 30f / 18.04 s | `0.0 mm` | 42° 深度水平燕式 + 展翼/超人前伸/后掠臂扫动（单脚 `12.48 s`，抬脚 `12.9 cm`）；**6/6 Sim-to-Real 全绿** |
| `高难-单脚深蹲起.rob` | 30f / 16.54 s | `0.0 mm` | 支撑膝 `-47° → +42°`（89° 行程）全程零触地单脚深蹲起（单脚 `11.60 s`）；**6/6 Sim-to-Real 全绿** |
| `高难-单脚直腿前踢定格.rob` | 30f / 16.32 s | `0.0 mm` | 直腿水平前踢空中静力定格 `1.5 s` + 悬腿敬礼（单脚 `11.45 s`，抬脚 `14.1 cm`）；**6/6 Sim-to-Real 全绿** |
| `高难-芭蕾侧踢高举.rob` | 24f / 13.52 s | `0.0 mm` | 摆动腿直腿外展 48° + 躯干反倾配重（单脚 `7.76 s`，抬脚 `10.9 cm`）；平地/2x/低摩擦/软舵机/快慢速 5/6 通过 |

---

## 快速开始

### 1. 启动 3D 物理仿真工作台 (`packages/tonybot-sim`)
需要 Node.js `>= 20` 与 `pnpm`：
```bash
cd packages/tonybot-sim
pnpm install
pnpm test        # 运行 45 项配置、稳定性与 Rapier3D 物理回归测试
pnpm dev         # 启动浏览器工作台（支持直接拖入 .rob 播放与实时穿模检测）
```

### 2. 验证或编译原创 `.rob` 动作 (`tonybot-action-dev`)
在仓库根目录运行：
```bash
# 直立/单脚动作：实机铝架包络 + 零穿模红线 + 6 工况 Sim-to-Real 压测
node .agents/skills/tonybot-action-dev/scripts/sim-action.mjs \
  custom-actions/原创-机械街舞.rob --strict-hardware --sim2real

# 地面/滚翻/地板陀螺动作：关闭跌倒断电并验证 2 轮连播
node .agents/skills/tonybot-action-dev/scripts/sim-action.mjs \
  custom-actions/原创-地板陀螺街舞.rob --floor --strict-hardware --loops 2
```

### 3. 运行 Python 动作安全包络审计 (`tools/python`)
```bash
python tools/python/rob_safety.py custom-actions/原创-机械街舞.rob --actions-dir python-toolkit/动作
```

### 4. 运行 Hiwonder Studio Rust 核心单测与开发模式 (`apps/studio`)
需要 Rust 工具链（`cargo`）：
```bash
# 运行 15 项通信协议 / HID / UART / TEA-32 核心单测
cargo test --manifest-path apps/studio/src-tauri/crates/hiwonder-core/Cargo.toml

# 前端与 Tauri 桌面开发
cd apps/studio
npm install
npm run dev
```

---

## 安全与仿真边界声明

> **重要提示**：本仓库中的 Rapier3D 物理仿真、自碰撞检测、6 工况 Sim-to-Real 域随机化压测与 `rob_safety.py` 包络检查，仅代表动作在标定刚体模型与静态限位下具备合理稳定裕度，**不等同于真机硬件安全认证**。
> - 任何新合成的高难度单脚平衡、翻滚或地板动作首次部署到实体 Tonybot 前，请确认电池电压充足（`> 11.8 V`），在平整防撞地面上低速测试并做好全程人工轻扶护持。
> - 如真机出现与仿真不同的倾倒方向或舵机滞后，可将其作为 Sim-to-Real 误差证据反馈用于进一步标定 `packages/tonybot-sim/data/physics.json`。

## 许可证

见根目录 [LICENSE](./LICENSE)。
