# Hiwonder Studio `v0.11.2`

**Hiwonder Studio 是 Tonybot 统一旗舰桌面上位机**，集 **单机硬件运维**（ESP32 配网 / 串口 REPL + MM32 HID Flash 烧录 / 手掰示教 / 零位校准）、**多机群控调度**（已收编前代 UDP 9027/9025 群控核心，并演进新增 TCP 9028 实时姿态群控）与 **内置 3D 刚体物理仿真** 于一体，统一运行在同一 Tauri 2 + React 19 工程内。

桌面应用版本由 `package.json`、`src-tauri/tauri.conf.json` 和 `src-tauri/Cargo.toml` 共同维护。Rust 协议库 `hiwonder-core` 单独维护版本。
> **历史路径**：`admin/hiwonder-studio` 为早期独立仓库的**历史归档**，当前已不再维护；本统一单仓的唯一入口是 **`apps/studio/`**。
> **群控收口**：前代独立群控端 `apps/group-control/`（GroupControl Studio v1.5.1）的 UDP 9027/9025 群控核心与三机种 SQLite 动作库已并入本旗舰端；Studio 另新增 TCP 9028 实时群控与 3D 物理仿真。

---

## 功能模块

| 模块 | 前端视图 | Rust 核心 | 核心能力 |
| :--- | :--- | :--- | :--- |
| **1. ESP32 配网写入** | `src/components/Esp32ProvisionView.tsx` | `esp32_repl.rs` | 串口枚举、DTR/RTS 80ms 复位、Ctrl-C REPL 同步、`main.py` 模板生成、分段转义写入 + `os.stat` 字节校验、远程文件管理 |
| **2. 动作工作室** | `src/components/ActionStudioView.tsx` / `src/components/TonybotSim3DViewport.tsx` | `rob_codec.rs` / `rob_safety.rs` / `hid_servo.rs` | `.rob`（`Plain` / `EYPT` TEA-32）解析导出、16 路关节滑块、内置 `@avorenq/tonybot-sim` 3D 刚体物理视口、动作库检索与片段拼接、安全审计、USB-HID `0x55 0x55` 组包/Flash 烧录/手掰示教/零位校准 |
| **3. 多机群控** | `src/components/UnifiedFleetView.tsx` | `fleet_tcp.rs` / `fleet_udp.rs` | TCP 9028 实时姿态与板载动作组、UDP 9027 群控、节目编排、3D 预览与急停 |
| **4. 设备自检拓扑** | `src/components/DiagnosticsView.tsx` | `hid_servo.rs` / `fleet_udp.rs` | SVG 硬件拓扑、全链路诊断与台账导入 |
| **5. 阵列场景** | `src/components/FormationStageView.tsx` / `FormationStage3D.tsx` | `scheduler.rs` / `fleet_tcp.rs` | 4 至 10 台 3D 编舞、错拍和角色镜像、绑定设备后生成 UDP／TCP 节目 |

> **待清理项**：`src/components/FleetSchedulerView.tsx` 是旧 UDP 群控视图，当前未被 `App.tsx` 引用，属于历史遗留实现，等待后续清理；前代 `apps/group-control/` 的 UDP 9027/9025 群控核心已收编，协议本身仍由 `fleet_udp.rs` 保留用于设备发现与兼容。

---

## 统一旗舰端定位（三大能力域）

| 能力域 | 说明 | 代码落点 |
| :--- | :--- | :--- |
| **单机硬件运维** | ESP32 串口配网 / REPL / 文件管理；MM32 HID 65B 报文：Flash 动作组烧录、手掰示教、零位校准、动作组擦除 | `esp32_repl.rs` / `hid_servo.rs` |
| **多机群控调度** | 已收编前代 UDP 9027/9025 发现与群控；演进新增 TCP 9028 40B `RT` 实时姿态帧、`AG`/`AS` 板载动作组与全员急停 | `fleet_udp.rs` / `fleet_tcp.rs` |
| **内置 3D 刚体物理仿真** | 240 Hz Rapier3D 刚体物理、非相邻肢体自碰撞与穿模检测、CoM/支撑面稳定裕度；动作工作室内置预览 | `@avorenq/tonybot-sim` / `TonybotSim3DViewport.tsx` |

> 群控两条链路并存的口径：UDP 9027/9025 负责设备发现与兼容前代固件，TCP 9028 负责实时姿态群控；两者互不替代。前代独立群控端作为轻量稳定版与历史对照继续保留在 `apps/group-control/`。

## 动作工作室：内置 3D 刚体物理仿真

动作工作室已正式接入 **`@avorenq/tonybot-sim`**（视口实现 [`src/components/TonybotSim3DViewport.tsx`](src/components/TonybotSim3DViewport.tsx)），`vite.config.ts` 将包别名指向仓库内 `packages/tonybot-sim/src/index.ts`，无需外部分发即可使用统一物理引擎。

- **四态预览切换**：`3D 物理 (240Hz)` / `3D FK` / `2D 骨骼` / `隐藏`（`ActionStudioView.tsx` 的 `previewMode`），3D 物理态默认启用。
- **实时诊断叠层**：穿模红框告警（超阈值帧即时提示）、CoM / 支撑面 / 碰撞盒 3D 叠层与稳定裕度 HUD；跌倒断电与地板/滚翻模式自动识别（滚翻、俯卧撑、仰卧起坐、地板等动作自动切换地板模式并关闭倒地断电）。
- **真实舵机刻度**：按实机包络显示 `0–1000 counts = 0°–240°`（`0.24°/unit`，`SERVO_RANGE_DEG = 240`），纠正旧版 180° 口径。
- **单一模型事实源**：`simulator/assets/tonybot_rigged.glb` 为唯一 GLB 来源；`vite.config.ts` 在 dev/preview 下通过中间件直连该路径，构建期由 `writeBundle` 自动拷贝到 `dist/tonybot-assets/tonybot_rigged.glb`，随 Tauri 一起打包，不在源码树重复二进制资产。

## 阵列场景与真机节目

镜头按实际机位居中，把机器人保留在两侧面板和底部时间轴之间。右键拖动平移、滚轮缩放，再点当前镜头按钮回正。「宽幅预演」可收起两侧面板。模型在指定机位播放关节动作，预览仅沿竖直方向补偿脚底高度。

1. 打开「阵列场景」，可从 5 机《科目三》或 10 机红毯挥手预设起步。拖动站位，在时间轴设置分组、开始时间、错拍和重复次数。
2. 在「机位」绑定已启用的 Tonybot。使用台账自动绑定可保留当前站位。检查站位提示，机位中心距离小于 48 cm 时无法生成真机节目。
3. 在「波浪与群控」选择 UDP 或 TCP，点击「写入群控节目单」进入对应的群控编排。节目按绑定 UID 寻址，支持官方板载 0、9、10、19、27、48 号动作。原创、上传和镜像动作可在舞台预演。
4. 在桌面端核对真实站位、协议及板载动作编号后开演。群控 3D 视图展示本地节目时序。实际动作、间距、错拍精度和急停需在现场验收。

本地验证可运行 `node --test apps/studio/tests/formation.test.mjs`（Node.js 22.18+）以及根目录协作规范中的桌面构建命令。

---

## 工程结构（统一单仓路径）

```text
apps/studio/
├── src/                              # React 19 + TypeScript + Tailwind 前端
│   ├── App.tsx                       # 五个导航视图的装配入口
│   ├── components/                   # 工作台视图与 2D/3D 组件
│   ├── lib/                          # Tauri API 封装、Web Audio 音效
│   └── types/                        # 前端共享类型
├── src-tauri/
│   ├── Cargo.toml / tauri.conf.json  # Tauri 2 壳工程
│   ├── src/                          # commands.rs / main.rs：Tauri 命令桥接
│   └── crates/hiwonder-core/         # 纯 Rust 协议核心（可独立 cargo test）
│       ├── src/                      # rob_codec / rob_safety / hid_servo /
│       │                             # fleet_tcp / fleet_udp / esp32_repl /
│       │                             # catalog / store / scheduler / config
│       └── src/bin/hiwonder-cli.rs   # 独立 14 子命令 CLI
├── resources/
│   ├── databases/                    # Tonybot.db / MechDog.db / LeArm.db
│   └── tonybot/
│       ├── rob-files/                # 现场 101 个 .rob + 1 个 .bak 备份
│       ├── official-actions/         # actions/ 下 200 个官方 JSON + 索引
│       └── servo-map.json            # 16 路舵机映射
├── scripts/preflight.py              # 双 USB + LAN 现场自检探针
├── docs/
│   ├── technical_spec_v0.2.0.md      # 核心技术规格与逆向工程白皮书
│   └── cli-and-troubleshooting.md    # CLI 手册、构建与排错
├── CHANGELOG.md / 更新日志/
├── package.json / package-lock.json
└── index.html / vite / tailwind 配置
```

---

## 本地构建与校验

### Windows MSVC（推荐）

前置：Node.js LTS、Rust `x86_64-pc-windows-msvc` target、Visual Studio Build Tools 2022（C++ 桌面开发）、WebView2 Runtime。

```powershell
cd apps/studio
npm install
npm run check            # tsc --noEmit
npm run build            # tsc --noEmit && vite build

# debug profile 下 MSVC -Z7 会触发 D8050（c1.dll），先关闭调试记录
$env:CARGO_PROFILE_DEV_DEBUG = "0"

# 必须用 tauri CLI 打包；直接 cargo build 会装入 devUrl，WebView 显示 localhost 拒绝连接
npx tauri build --target x86_64-pc-windows-msvc --no-bundle --ignore-version-mismatches
```

- `--ignore-version-mismatches` 用于跳过 `@tauri-apps/api 2.13` 与 Rust `tauri 2.12.5` 的版本检查。
- Rust 核心单测（当前源码共 19 个 `#[test]`）：

```powershell
cd src-tauri
cargo test -p hiwonder-core
```

### 当前验证状态（Windows 实测，2026-12-09）

- `hiwonder-core` 已补全 Windows `hidapi` 依赖（`features = ["windows-native"]`，见 `crates/hiwonder-core/Cargo.toml`）与 `fleet_udp` 默认常量（`SCAN_TIMEOUT_MS_DEFAULT = 1200`、`DISPATCH_COPIES_DEFAULT = 3`，见 `fleet_udp.rs:13-14`）。
- Windows `cargo test` **19/19 全绿**，`hiwonder-cli` 编译通过；旧版「常量未定义导致 `unresolved import`」的阻塞提示已解除。
- 前端 `npm run check && npm run build` **0 错通过**。
- 该结果为软件层实测；真机 USB-HID / 串口 / 群控验收仍须按现场清单执行，不因本地通过而豁免。

### GNU 交叉编译 / NSIS 安装包（备选）

```bash
npm run build:win    # 依赖 gcc-mingw-w64-x86-64-win32 + nsis
```

脚本先 `build:cli:win`，再通过 `externalBin` 将 `hiwonder-cli.exe` 打进 NSIS 安装包，产物为 `Hiwonder Studio_0.2.0_x64-setup.exe` 与 `hiwonder-studio.exe`。

> 仓库不保证随附预编译 `release/*.exe`；请以本地实际构建产物为准。

---

## 快速上手

```bash
# 1. 查看两条 USB 链路与局域网状态
python scripts/preflight.py --port COM5

# 2. 串口 REPL 探针
hiwonder-cli probe --port COM5

# 3. 静态安全审计（烧录前必做）
hiwonder-cli audit "resources/tonybot/rob-files/0号立正.rob"

# 4. 干跑校验报文，再真机烧录到动作组 #0
hiwonder-cli flash --file "resources/tonybot/rob-files/0号立正.rob" --group 0 --dry-run
hiwonder-cli flash --file "resources/tonybot/rob-files/0号立正.rob" --group 0

# 5. 运行 / 停止
hiwonder-cli run --group 0
hiwonder-cli hid-stop
```

> 注意：`config.rs` 默认 `ROB_FILE = "1.rob"`，`flash` 不传 `--file` 时会误用该文件，**务必显式传 `--file`**。

---

## 文档索引

- [核心技术规格与逆向工程白皮书（v0.2.0-r2）](./docs/technical_spec_v0.2.0.md) — `.rob` 16B 头 / 248B 帧 / TEA-32 正确密钥、HID 65B 报文口径、TCP 9028 协议、资产现场统计。
- [CLI 完整手册与现场构建/排错指南](./docs/cli-and-troubleshooting.md) — 14 个子命令、MSVC 构建、双 USB 接线与 `preflight.py` 排错。
- [硬件接线与通信协议总览](../../knowledge/docs/16-硬件接线与通信协议总览.md)

---

## 边界说明

- `simulator/index.html` 是纯 FK 骨骼姿态预览器，**不输出安全审计、平衡或 COM 结论**；真正的安全审计由 `rob_safety.rs` / `hiwonder-cli audit` 负责。
- `resources/tonybot/rob-files/` 中 23 个自定义/测试命名文件并非官方动作；旧文档列出的 14 个示例文件名在目录中不存在，已剔除。
- UDP 9025/9027 与 TCP 9028 是两条独立链路，互不替代。
