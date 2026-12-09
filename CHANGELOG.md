# Changelog

## 0.11.2 - 2026-12-09

### Fixed

- 桌面端兼容早期网页导出的零版本 ACT-40 动作文件，包括《科目三》等现有原创动作。原版标记、EYPT 解密和异常帧检查继续有效。
- 网页端导出 ACT-40 时写入规范的文件版本、帧标记和填充槽，桌面端可直接导入。

## 0.11.1 - 2026-12-09

### Fixed

- 修复阵列场景及群控 3D 预览在高 DPI 下画布放大、阵型偏离可见区域的问题。镜头按机位包围范围和操作面板留白构图，环绕固定围绕同一中心。
- 机器人关节动作以机位为锚，模型只沿竖直方向贴地。拖动时保留抓取偏移，播放和点击选中时机位保持稳定。
- 恢复右键平移、滚轮缩放与镜头回正，播放期间保留手动构图。新增宽幅预演，调整舞台台面、LED 背板、地面灯光与各场景地坪细节。

## 0.11.0 - 2026-12-09

### Added

- Hiwonder Studio 新增独立「阵列场景」，支持 4 至 10 台 Tonybot、五种阵型、四种舞台、固定与环绕机位、拖动站位、角色分组、时间轴、错拍、镜像和本地伴奏。预设包含 5 机《科目三》与 10 机红毯挥手。
- 「多机群控」加入内嵌 3D 预览，支持单动作、节目轨道以及从阵列打开生成的 UDP 9027／TCP 9028 节目。

### Fixed

- 两种协议的阵列节目按绑定的台账 UID 寻址。原创、上传与镜像动作留在预演，板载节目仅编译指定官方动作。编译时检查近距、未绑定、重复绑定和同机动作重叠。
- 修复快速切换阵型时的模型加载提示残留，以及生产包缺少官方动作目录和舵机表的问题。

### Verified

- 本地 Windows 通过 25 项 Rust 核心测试、3 项阵列回归测试、Tauri `cargo check` 及 Vite 生产构建。
- 生产 Web 构建通过 7 台与 10 台阵型切换和群控预览。使用模拟桌面接口核验 UDP／TCP 的目标名单与 TCP 节目移交。实体机群错拍、板载动作编号和现场急停待验收。

## 0.10.4 - 2026-12-09

### Added

- **动作生成柔和/省力审计体系（`pose-kit.mjs` + `sim-action.mjs` + `SKILL.md`）**：新增 `GENTLE_SOFT_MARGIN`（`[25, 975]` 软限位保护）、`clampPoseGentle()`、`appendEasedTransition()`（余弦 S-曲线多段缓入缓出）、`auditGentleMotion()` 静态预审，以及 `sim-action.mjs` 全量 `effortAudit` 扭矩/冲击评分与 `--gentle` 低耗损硬门禁。
- **2 个新一代「巧劲/大开大合低耗损」原创 `.rob` 动作**：新增 `custom-actions/巧劲-功夫鹤拳.rob`（49f / 17.92s，`maxTilt=36.1°`、双侧 `8.79s` 真单脚白鹤亮翅+空中前踹、`maxJointError=7.5°`、`shock=0.19g`）与 `custom-actions/巧劲-街舞大秀.rob`（48f / 16.56s，`maxTilt=34.2°`、大落差 Drop+双侧 `3.96s` B-Boy 单脚侧踢 Freeze、`maxJointError=7.2°`、`shock=0.23g`），均通过 `--strict-hardware --gentle --sim2real` **6/6 全绿**、0 穿模、`headHazard=safe` 与 `rob_safety.py violations=0`。

### Verified

- 两个已编译 `.rob` 二进制经 `sim-action.mjs --strict-hardware --gentle` 与 `rob_safety.py` 复测全绿。

## 0.10.3 - 2026-12-09

### Security & Hardware Safety (V3 三层安全审计)

- **实机损伤反馈闭环**：记录 2026-12 实体 Tonybot 测试 `custom-actions/原创-前滚翻.rob` 结论——动作虽可完成但倒立承重冲击极大，**已实际导致头部/颈部转动马达损坏**；将 `原创-前滚翻.rob` 标记为高危实验归档，严禁带头直上真机。
- **240 Hz 物理头颈冲击遥测与硬门禁**：`packages/tonybot-sim` 新增 `HeadHazardTelemetry`（实时监测头顶 5 点离地高、下行撞击速度与躯干倒立 `≥ 135°` 状态）；`sim-action.mjs` 默认拦截 `headHazard === 'critical'`（`--allow-head-impact` 仅限拆头软垫实验）；Studio 3D 顶栏新增「头颈极危 / 头部低隙」实时告警胶囊。
- **三端静态 `.rob` 安全审计同步升级**：`tools/python/rob_safety.py`、`apps/studio/src-tauri/crates/hiwonder-core/src/rob_safety.rs` 与 `ActionStudioView.tsx` 同步新增 `HEAD_NECK_INVERSION_HAZARD`（硬拦截）与 `GROUND_RECOVERY_CHASSIS_IMPACT`（软垫提醒），全仓 100+ 官方动作 0 误报、`原创-前滚翻.rob` 精准拦截。
- **规范与文档同步**：更新 `custom-actions/README.md`、`knowledge/docs/03-安全模型与约束.md`、`.agents/skills/tonybot-action-dev/SKILL.md` 与 `AGENTS.md`（升级为三门禁）。

### Verified

- `packages/tonybot-sim`: `pnpm test` (**46/46** 通过) + `pnpm typecheck` 0 错误；
- `apps/studio`: `npm run check` 0 错误、`cargo test -p hiwonder-core` (**23/23** 通过)；
- `tools/python/rob_safety.py` 与 `sim-action.mjs` 全量复测通过（`原创-前滚翻.rob` 双层硬拦截，直立/舞蹈/俯卧撑全部 `safe` 放行）。

## 0.10.2 - 2026-12-09

### Fixed

- **中文 Windows 局域网自动扫网与 TCP RTT 保留（Rust `hiwonder-core`）**：
  - `apps/studio/src-tauri/crates/hiwonder-core/src/fleet_udp.rs` 抽离 `parse_windows_ipconfig_subnets()`，修复中文 Windows `ipconfig` 输出含 `(首选)` 后缀导致 IPv4 解析失败的问题，并对 `vEthernet` / `WSL` / `Hyper-V` / `Docker` / `Mihomo` / `Clash` / `Tailscale` 等虚拟网卡降权排序，优先扫描真实局域网 `/24` 网段；
  - `apps/studio/src-tauri/crates/hiwonder-core/src/fleet_tcp.rs` 新增 `discover_with_rtt()`，修复仅 TCP 响应设备在 `merge_smart_scan_results()` 中 `rtt_ms` 被硬编码清零为 `0ms` 的问题。
- **动作工作台核心算法与交互修复（`ActionStudioView.tsx` + `KinematicPuppet2D.tsx` + `App.tsx`）**：
  - 修复 `handleMirrorPose()` 左右镜像公式在 ID1/ID5/ID6/ID9/ID13/ID14 通道方向符号不一致导致的 6 路舵机反向错误，统一按 `target.neutral - (srcVal - src.neutral)` 换算；
  - 修复 `KinematicPuppet2D.tsx` 正视图 `hipCor`/`ankleRoll` 左右对称方向相反的问题，优化正/侧视脚踝关节标签（`ID1`/`ID2`/`ID9`/`ID10`）防遮挡，并新增拖拽实时角度/RAW 浮标与双击关节回中立位；
  - 修复右栏 16 路关节角度换算（优先使用 `sim_direction_sign`）、`App.tsx` 降级舵机表补全真实 16 路中文名、保持 `ActionStudioView` 切页保活（切 Tab 不丢 3D 物理与编辑状态）、底部多帧时间轴横向可滚动、物理热调浮卡外部点击/Esc/切视图自动关闭、官方 JSON 中文分类横向滚动条、Web 预览本地安全审计与动作拼接完整可用。
- **多机群控、ESP32 配网与设备自检细节完善（`UnifiedFleetView.tsx` + `Esp32ProvisionView.tsx` + `DiagnosticsView.tsx` + `index.css`）**：
  - 统一 `UnifiedFleetView.tsx` TCP/UDP 节目编排分组下拉与 TCP 可编辑动作/次数/追加节点、隐藏空方案下拉、补齐 UDP Web 预览动作列表并移除 `type 1` 内部术语、「扫描发现」全部入库后自动切换「已全部入库」、未轮询 TCP 显示「待检测」；
  - 修复 `Esp32ProvisionView.tsx` 与 `DiagnosticsView.tsx` 在 React StrictMode 挂载时的重复探针/重复日志；`Esp32ProvisionView.tsx` 新增 Wi-Fi 密码显隐、删文件二次确认、`scriptDirty` 防覆盖与 Web 预览演练；
  - `DiagnosticsView.tsx` 修复窄屏头部、动态 `<mpath>` 路径提升至单一 `<defs>`、右抽屉节点徽章中文化与终端限高滚底；清理 `index.css` 残留 `@xyflow/react` 死样式并修复 Windows 深色原生 `<select>` 选项可读性。

### Verified

- `cargo test --manifest-path apps/studio/src-tauri/crates/hiwonder-core/Cargo.toml`：**22/22** 通过；
- `cargo check --manifest-path apps/studio/src-tauri/Cargo.toml`（配合 `hiwonder-cli` sidecar）：0 错误通过；
- `cd apps/studio && npm run check && npm run build`：`tsc --noEmit` 0 错误、Vite 生产构建 0 错误；
- Headless Chrome CDP 端到端交互与深浅双主题 11 屏视觉验收（`http://localhost:1420`，1280×800）：0 控制台错误。

## 0.10.1 - 2026-12-09

### Changed

- **设备自检页炫酷重做（`DiagnosticsView.tsx` + `index.css`）**：
  - 全新设计「硬件链路自检中心」空间遥测界面：顶部配备发光圆环健康评分仪（`0–100 SCORE`）+ 三路可点击硬件链路卡片（ESP32 串口 / MM32 HID / Wi-Fi 机群）+ 一键入库与三阶段动态深度自检按钮；
  - 用自研交互式 **SVG 硬件总线拓扑蓝图** 替代默认 ReactFlow 方框：含 PCB 蓝图微点阵与径向氛围辉光、沿贝塞尔曲线流动的发光数据包脉冲（`<animateMotion>` + CSS 虚线能量流）、**16-DOF LX-824HV 实时舵机 LED 矩阵（ID 1–16 四肢分色）**、**旋转双模局域网雷达仪**与动态在线机器人卡片（TCP/UDP 双徽章 + RTT 延迟），底部附 4 路实时信号波形监测条；
  - 后端无线自检升级为 **`api.fleetSmartScan`**（自动探测本机 `/24` 网段 + 并行 TCP 9028/UDP 9027），并支持右侧「节点深度遥测」抽屉的 **单路重测**、一键入库与 DHCP IP 同步，以及 Web 预览模式的三阶段动态演练探针（带「演示探针」徽章区分真机）；
  - 底部「探针终端」新增扫描进度条与一键复制日志。

### Verified

- `cd apps/studio && npm run check && npm run build`：`tsc --noEmit` 0 错误、Vite 生产构建 0 错误；
- 浏览器实机视觉验收（`http://localhost:1420`，1280×800）：深色与浅色双主题下「硬件链路自检中心」与右侧节点深度遥测抽屉均 0 控制台报错、0 重叠裁切。

## 0.10.0 - 2026-12-09

### Added

- **多机群控双模智能局域网扫描（Rust + 前端发现面板）**：
  - `apps/studio/src-tauri/crates/hiwonder-core/src/fleet_udp.rs` 新增 `detect_local_subnets()`（Windows 默认路由 + `ipconfig` 隐藏窗口解析 / Unix `hostname -I`，自动识别所有私有局域网 `/24` 网段）、`parse_subnet_prefix()` 与 `scan_robots_with_hints()`（同时对全局广播 `255.255.255.255:9027`、各子网广播 `a.b.c.255:9027` 与单播 `/24` 并发扫描）；
  - `apps/studio/src-tauri/crates/hiwonder-core/src/fleet_tcp.rs` 升级 `discover()` 为「自动识别本机 `/24` + UDP 发现 + 48 线程并行直连 TCP 9028 握手探测」三路合一，并新增 `smart_scan()` 与 `merge_smart_scan_results()` 合并同一 IP 的 TCP/UDP 双协议能力、MAC 与 RTT；
  - 新增 Tauri 命令 `fleet_smart_scan`（`commands.rs` / `main.rs` / `src/types/studio.ts` / `src/lib/tauri.ts`）；
  - `apps/studio/src/components/UnifiedFleetView.tsx` 接入 `fleetSmartScan`、可折叠自定义扫描网段输入框、「扫描发现」双协议徽章卡片（TCP 绿标 / UDP 蓝标 / MAC 匹配 DHCP 换 IP 一键更新 / 全部入库）、UDP 分组批量 RTT 校准、自定义分组快捷胶囊以及 Web 预览模式演示机群。
- **动作工作台增强功能**：
  - `apps/studio/src/components/ActionStudioView.tsx` 与 `TonybotSim3DViewport.tsx` 新增 60fps `requestAnimationFrame` 帧间连续线性插补平滑播放、顶部胶囊「物理参数热调」毛玻璃浮卡（重力 Y / 地面摩擦 / 舵机刚度倍率 / `servoHold` 开关 / 前推与侧推扰动 / 恢复默认）、一键「左右镜像」（按 `mirror_id` + `neutral` + `direction_sign` 对称换算）、全局快捷键（`Space` 播放/暂停、`←`/`→` 切帧、`R` 复位物理）以及 Web 预览模式纯前端 `.rob` 导入/导出（直调 `@avorenq/tonybot-sim` `parseRobBuffer` / `buildRobBytes` / `encryptActionBytes`）。

### Changed

- **高精度双视角可拖拽 2D 骨骼蓝图重做（`KinematicPuppet2D.tsx`）**：
  - 彻底重写 `apps/studio/src/components/KinematicPuppet2D.tsx`，按 `packages/tonybot-sim/src/config.ts` `SERVO_LAYOUT_BASE` 纠正全部 16 路舵机通道、中立位与方向映射（修复旧版 `pose[2]/[3]/[4]/[13]` 错位与 `±85°` 错误缩放），统一 `0..1000 → 0°–240°`（`0.24°/unit`）；
  - 新增「双视图（正面冠状面 X–Y + 侧面矢状面 Z–Y）/ 正视图 / 侧视图」三模切换、纯数学正运动学地面自动贴齐、2D 质量加权 CoM 铅垂线与支撑区间标注、Pointer Events 拖拽关节环实时回写舵机角度（`onChangeServo`），并全量改用 Spatial iOS CSS 变量适配深浅双主题。
- **硬件关节显示名同步**：`data/servo-map.json` 将 ID1 / ID9 的 `label_zh` / `label_en` 更新为实机真实的「右踝侧摆轴 / 左踝侧摆轴」（保留 `joint: "r_hip_yaw" / "l_hip_yaw"` 键名以维持向后兼容）。

### Verified

- `cargo test --manifest-path apps/studio/src-tauri/crates/hiwonder-core/Cargo.toml`：**21/21** 通过（新增子网前缀解析与 TCP/UDP 合并单测）；
- `cargo check --manifest-path apps/studio/src-tauri/Cargo.toml`（配合 `hiwonder-cli` sidecar）：0 错误通过；
- `cd apps/studio && npm run check && npm run build`：`tsc --noEmit` 0 错误、Vite 生产构建 0 错误、`tonybot_rigged.glb` 自动打包确认；
- 浏览器实机视觉验收（`http://localhost:1420`，1280×800）：已逐屏核验「3D 物理 + 物理热调浮卡」「2D 骨骼双视角（深色 + 浅色，行走步态与挥手姿态）」「多机群控智能扫描发现面板与在线 RTT」，0 控制台报错、0 重叠裁切；真机局域网多机实测与桌面安装包打包待硬件环境执行。

## 0.9.1 - 2026-12-09

### Changed

- **Hiwonder Studio 全界面 Spatial iOS / macOS 毛玻璃重设计**（与 `packages/tonybot-sim` 视觉语言 100% 统一，默认深色并支持一键切换浅色外观）：
  - 重写 `apps/studio/src/index.css`：引入完整 Spatial iOS CSS Design Tokens（`--bg`、`--glass`、`--glass-strong`、`--card`、`--specular`、`--accent`、`--accent-2`、`--danger` 及 `[data-theme="light"]`）与 `.ios-glass` / `.ios-card` / `.ios-seg` / `.ios-btn` / `.ios-input` / `.ios-slider` 组件样式，彻底去除旧版赛博网格、霓虹外发光与硬编码深色类；
  - 重写 `apps/studio/src/App.tsx`：毛玻璃顶栏、4 页 iOS 分段导航（默认打开「动作与仿真」）、深浅主题切换（联动 3D 场景 `applyTheme`）与右上角常驻红色胶囊「全员急停」；
  - 重写 `apps/studio/src/components/ActionStudioView.tsx` 与 `TonybotSim3DViewport.tsx`：升级为全屏 3D 画布为主体 + 顶部遥测状态胶囊 + 左右可折叠毛玻璃浮层（动作库/拼接/文件审计 & 16 关节/烧录直连/示教零位）+ 底部悬浮时间轴 Dock，保留 `3D 物理 / 3D FK / 2D 骨骼` 切换与全屏 `.rob` 拖拽；
  - 新建 `apps/studio/src/components/UnifiedFleetView.tsx` 并移除旧 `TcpFleetView.tsx` 与 `FleetSchedulerView.tsx`：重构为极简三栏「我的机群 → 主控舞台（即时遥控九宫格 / 节目编排 + 本地音乐同步与倒计时）→ 动作库挑选」，同时支持 **TCP 9028 实时** 与 **UDP 9027/9025 广播**双协议无缝切换，底层握手探测 / 单帧姿态 JSON / 原样 ACK 明细收进底部可折叠「高级调试」抽屉；
  - 重写 `apps/studio/src/components/Esp32ProvisionView.tsx`（macOS「设置」分组两栏布局）与 `apps/studio/src/components/DiagnosticsView.tsx`（Apple 健康状态总览卡 + 毛玻璃 ReactFlow 拓扑）。

### Verified

- `cd apps/studio && npm run check`（`tsc --noEmit`，`strict` + `noUnusedLocals` + `noUnusedParameters`）0 错误；
- `cd apps/studio && npm run build`（Vite 生产构建）0 错误，自动拷贝 `simulator/assets/tonybot_rigged.glb` 至 `dist/tonybot-assets/tonybot_rigged.glb`；
- 全 `apps/studio/src/` 扫描残留硬编码 `slate`/赛博样式：0 命中。

## 0.9.0 - 2026-12-09

### Added

- **Hiwonder Studio 正式接入 `@avorenq/tonybot-sim` 240 Hz Rapier3D 物理引擎**：`apps/studio/src/components/TonybotSim3DViewport.tsx` 嵌入 `ActionStudioView.tsx`，支持「3D 物理 (240Hz) / 3D FK / 2D 骨骼」一键切换、实时穿模红框告警、CoM 裕度 HUD、地板模式自动识别；Vite 开发映射与构建期自动拷贝 `simulator/assets/tonybot_rigged.glb`（3,606,460 B）至 `dist/tonybot-assets/tonybot_rigged.glb`。同步将 `ActionStudioView` 舵机角度读数从 180° 修正为真实 240°，`App.tsx` 徽章更新为 `v0.2.0`。
- **产品收口定位**：明确为「1 个统一旗舰桌面端 Hiwonder Studio（已完整收编多机群控 + 接入 3D 物理仿真）+ 1 个可嵌入物理引擎库 `@avorenq/tonybot-sim`（独立工作台 / 无头压测）+ 离线动作研发底座 + 2 个前代历史版（`apps/group-control`、`simulator`）」。`apps/group-control/`（GroupControl Studio v1.5.1）不再与 Studio 并列为平级新主线，标注为前代独立纯 UDP 群控版本，核心协议与 SQLite 动作库已被 Studio 吸收，作为轻量独立稳定版 / 历史对照保留。

### Changed

- **群控能力统一并入 Studio**：Rust `hiwonder-core` 同时内置 UDP 9027/9025 群控/编排 + 新一代 TCP 9028 实时姿态群控 + 3 份 SQLite 动作库；根 `README.md`、`AGENTS.md`、`HANDOFF.md` 与 `knowledge/docs/01-项目总览.md` 同步上述产品收口定位。
- **验证口径同步**：`knowledge/docs/06-验证与发布.md`、`17-工具链路径与开发指南.md`、`19-常见问题与故障排查.md` 将此前标注的「`hiwonder-core` Windows 缺 `hidapi` 待修复阻塞」更新为「v0.9.0 已修复并通过 19/19 单测」，并补充 `apps/studio` 集成 `@avorenq/tonybot-sim` 的前端校验命令 `npm run check && npm run build`。

### Fixed

- **`hiwonder-core` Windows 构建阻塞**：`apps/studio/src-tauri/crates/hiwonder-core/Cargo.toml` 补全 `[target.'cfg(target_os = "windows")'.dependencies] hidapi`（`windows-native`），并补齐 `fleet_udp.rs` 缺失常量 `SCAN_TIMEOUT_MS_DEFAULT = 1200`、`DISPATCH_COPIES_DEFAULT = 3`；Windows 下 `cargo test` **19/19 全绿**且 `hiwonder-cli` 编译通过。

### Verified

- `apps/studio/src-tauri/crates/hiwonder-core`：Windows 下 `cargo test` **19/19** 全绿，`hiwonder-cli` 编译通过。
- `packages/tonybot-sim`：`pnpm typecheck`、`pnpm test`（**45/45**）、`pnpm build:lib`、`pnpm build` 全部通过；`sim-action.mjs custom-actions/原创-机械街舞.rob --strict-hardware` `[PASS]`（`selfCollision=0mm`、`hwOk=true`、`endTilt=0.6°`）。
- `apps/studio`：`npm run check`（`tsc --noEmit`）与 `npm run build`（Vite 生产构建）0 错通过，`tonybot_rigged.glb`（3,606,460 B）自动打包至 `dist/tonybot-assets/tonybot_rigged.glb`。
- 以上均为本机 Windows 2026-12-09 实测结果；**真机实测仍待核验**。

## 0.8.0 - 2026-12-09

### Changed

- **统一单仓元文件重整**：根 `AGENTS.md` 重写为单一自洽的《Tonybot Unified Monorepo — Agent 协作规范》，消除旧版「Tonybot Action Simulator」与「Unified Monorepo Guide」前后两段互相矛盾的定位、入口与验证口径；根 `README.md` 升级为开源统一单仓总门户（全仓 Mermaid 架构图、四大子系统概览、完整文档导航总表、与实际结构一致的目录树、8 原创动作总表、四大子系统快速开始）；`HANDOFF.md` 移除自相矛盾的「修正前调查日志」、个人本机路径与旧仓地址，重写为 `v0.8.0` 当前交接基线。
- **去重归档**：`legacy/` 收敛为索引式归档；群控历史实现归入 `apps/group-control/legacy/`（python-tkinter / rust-egui）；`knowledge/` 明确定位为权威文档中心，`simulator/assets/tonybot_rigged.glb` 保持单一事实源、禁移动。

### Added

- **仿真工作台与核心库完整文档**：新增 `packages/tonybot-sim/docs/workbench-and-api.md` —— Mermaid 架构图、浏览器工作台逐面板操作手册（FK/Rapier3D、7 组标定姿态、16 路舵机滑杆、200 动作库、全屏 `.rob` 拖入与地板/滚翻断电策略、2D CoM 雷达、3D 叠层、物理参数热调范围、冲量测试、`servoHold`、`physics.json` 导出、主题/视角复位）、TypeScript 核心库 API 参考、`physics.json` Schema 与 6 组碰撞位掩码 / 38 对自碰撞清单、`glbRig` 运行时重挂说明。
- **原创动作库档案**：新增 `custom-actions/README.md`，完整建档 8 个 `.rob`（文件大小 / 帧数 / 时长 / 穿模深度 / Sim-to-Real 6 工况成绩 / 编排亮点），附统一复测命令、`rob_safety.py` 审计、工作台预览与首次真机护持清单。
- **核心技术文档纠错**：`packages/tonybot-sim/README.md` 测试数 `41 → 45`（config 11 / fkGroundAlign 4 / physics 21 / stability 9）、端口统一为 Vite 默认 `5173`、增加双层文档导航；`tonybot-action-dev` 技能修正工作台端口 `15173 → 5173`、旧仓路径注释 `bot/ → tonybot/`、补齐 2 个原创街舞基准动作使 8 个原创动作 100% 覆盖，并使 `sim-action.mjs` 顶部 6 工况注释与实际 `matrix` 代码（第 369 行）对齐。

### Verified

- `packages/tonybot-sim`：**45/45** 项测试通过（config 11 / fkGroundAlign 4 / physics 21 / stability 9）；`apps/studio` `hiwonder-core` 15/15 单测通过；4 个官方 `EYPT` 样本往返逐字节一致；8 个原创 `.rob` 零穿模且 `rob_safety.py violations = 0`。
- 物理根因（ID1/ID9 踝侧摆 Z 轴、0–240° 行程、折算电枢惯量、多轴同步限速）与详细推导见 `knowledge/docs/15-物理建模与仿真架构.md`；真机实测仍待核验。

## 0.7.15 - 2026-12-08

### Added

- **Studio 群控调度中心合并与 TCP 实时控制**：合并 UDP / TCP 两个群控调度入口为单一「群控调度」中心；新增 TCP 实时帧、板载动作组播放、IMU 执行确认、可视化 cue 时间线、官方动作库检索、台账管理与实时在线/RTT。固件侧：看门狗在动作组播放期间挂起，WiFi 自动重连，UDP 发现，断线与闲置连接处理。详见 `changelog/0.7.15.md` 与 `apps/studio/CHANGELOG.md`。

- **独立可维护模拟子包 `packages/tonybot-sim`（`@avorenq/tonybot-sim`）**：
  - 将机器人动作模拟核心拆分为框架无关的 TypeScript 子包（ESM/CJS + `.d.ts`），直连源仓库单源 `simulator/assets/tonybot_rigged.glb` 与 `data/official-actions/`，未触碰既有 `simulator/` 与 `avorenq/creator`。
  - **Rapier3D WASM 刚体物理引擎（`src/physics/rapierEngine.ts`、`data/physics.json`）**：从 `tonybot_rigged.glb` 精确抽取 17 刚体（15 视觉刚体 + 2 过渡载架）与 16 路转动副枢轴（SI 米/千克单位，`dt = 1/240s`），支持 PD 位置伺服电机、机械限位、地面/脚掌摩擦联动热调、外力冲量扰动、倾倒判定与可选倒地断电开关（`cutMotorsOnFall`）。
  - **准静态稳定性与 3D 叠层（`src/physics/stability.ts`、`src/render/physicsOverlay.ts`）**：实时计算加权 3D 质心 CoM、Andrew 凸包真实脚掌支撑多边形与稳定裕度，提供 3D 质心球/投影垂线/支撑面/双脚接地环可视化（明确标注为仿真参考，非实机安全认证）。
  - **统一双模式渲染场景与独立调试工作台（`src/render/tonybotScene.ts`、`src/workbench/`）**：支持 `FK 运动学 / Rapier3D 物理` 无缝热切、`.rob`（ACT-40 / EYPT）拖拽解析、200 官方动作搜索回放、16 路舵机实时滑块、物理参数热调与 `physics.json` 导出。
  - **物理模型写实标定**：`data/physics.json` 支持每个刚体独立 `comOffset`（缺省回退 `collider.center`），碰撞几何仍严格贴合 GLB AABB；按真实 Hiwonder Tonybot 重调质量分配与腿部/踝部 PD。10 号鞠躬、51 号左侧踢不再前扑，立正微晃降至约 1°。物理为自由刚体，允许单脚/双脚真实离地与重新着地，无磁铁/焊接/外部扶正约束。
    - **标定值冲突注记（v0.8.0 核正）**：本版本当时记录的「整机 `1.86 kg` / 躯干 `0.62 kg` / 质心 `Y=0.23, Z=-0.02 m` / 合成 CoM 约 `17 cm`」为当时的旧值；后续按用户实测要求统一标定为**整机 `1.5 kg`、躯干 `0.45 kg`、`torso.comOffset = [-0.000037, 0.275, -0.01]`、合成 CoM 约 `19 cm`**，以当前 `data/physics.json` 与 `packages/tonybot-sim/README.md` 为准（详见 `knowledge/docs/15-物理建模与仿真架构.md`）。
  - **FK 支撑脚贴平对齐**：`TonybotScene` 新增 `fkGroundAlign?: 'support-foot' | 'torso-locked'`（默认前者）与 `setFkGroundAlign/getFkGroundAlign`；纯函数 `computeSupportFootAlignment` 依据双脚底法线的最短弧四元数把支撑脚掌铺平，躯干自然呈现鞠躬/侧倾（10 号鞠躬第 3 帧躯干前倾约 21°）。工作台增加「支撑脚贴平 / 躯干锁定」切换按钮与「双脚接地 / 单脚支撑 / 腾空」遥测。

### Fixed

- **修复双脚踝（ID2 `r_ankle` / ID10 `l_ankle`）俯仰符号反转导致脚尖翘起腾空**：将 `packages/tonybot-sim/src/config.ts` 与 `simulator/js/robot-scene.js` 中 `VISUAL_SIGN_BY_JOINT.r_ankle / l_ankle` 由 `+1` 修正为 `-1`；经全库 8,051 帧非地面官方动作校验，脚底水平误差中位数从 `38.52°` 降至 `1.80°`（如 104 号直立校准由 `-39.1°` 恢复至 `+1.5°`），并补充回归测试。
- **`mergeConfig` 返回共享默认配置导致引擎间串扰**：改为深拷贝，避免一个引擎的 `updateConfig` 热调（如重力改为 `-1 m/s²`）污染后续引擎的基线，消除测试顺序依赖。

### Verified

- `cd packages/tonybot-sim && pnpm test`：4 个测试文件全过（**当前基线 45 条用例：config 11 / fkGroundAlign 4 / physics 21 / stability 9**；本版本发布时为 37 条，后续新增官方动作物理回归、离地落回与 FK 支撑脚对齐用例）。含真实 Rapier3D WASM 立正稳态、举臂平衡、外力推倒、`cutMotorsOnFall`、摩擦热调与复位确定性校验。
- `pnpm typecheck`、`pnpm build:lib`（ESM 66.44 kB / CJS 53.77 kB）与 `pnpm build`（独立工作台 `dist-demo`）全部通过。
- 修复复核中发现的多 primitive 脚掌节点 `createGroundProbe` 兼容问题与首帧 `dt` 保护；尚未在真实浏览器 WebGL 中目视交互验收及接入 `avorenq/creator`。

## 0.7.14 - 2026-12-04

### Added

- **写实 3D 刚体模型接入**：新增 `simulator/assets/tonybot_rigged.glb`（3.44 MB，77,526 三角面，含完整 16 路 `servo_01`–`servo_16` FK 枢轴层级与 15 个独立刚体分件）。
- **模型模式一键切换**：`simulator/js/robot-scene.js` 通过 `GLTFLoader` 加载写实 GLB 模型并默认展示，同时保留原有程序化工程舵机结构模型；顶部工具栏新增「🤖 写实模型 / 🔧 工程结构」切换按钮（同步更新中英文 i18n），支持双模式共享 16 路实时姿态驱动、舵机标签显隐与双脚贴地计算。
- `simulator/start-simulator.ps1` 的回退静态服务补充 `.glb` 的 `model/gltf-binary` MIME 类型映射。

### Verified

- `node --check simulator/js/*.js` 语法检查全部通过。
- `data/servo-map.json`、`simulator/i18n/zh-CN.json`、`simulator/i18n/en-US.json` JSON 校验通过。
- 校验 `simulator/assets/tonybot_rigged.glb` 完整包含全部 16 路 `servo_XX_*` 枢轴节点与左右脚掌网格，且所有枢轴节点无初始旋转/非均匀缩放。

## 0.7.13 - 2026-11-05

### Added

- **173号舞狮少年**：新增醒狮/舞狮主题 60 秒完整展示编舞。严格按用户给定的核心顺序编排：49号原地踏步 → 举手(9号挥手) → 27号伸右手 → 50号扭腰 → 21号循环前进 → 51号左侧踢 → 17号大鹏展翅 → 62号捶胸 → 19号快速立正 → 234巡场段落(23号左转+24号右转) → 60号下蹲拳 → 10号鞠躬。
- 采用传统醒狮“起鼓起势、擎头探爪、摇尾抖毛、踏桩出巡、武术飞踢、狮王展威、咆哮捶胸、急刹立桩、狮转乾坤、伏狮扑青、祥瑞谢幕”的完整程式拓展节奏，共 171 帧，总时长 58,500 ms（约 59 秒）。
- 生成配套工程产物：`python-toolkit/编舞/173号舞狮少年.json`、`.report.json`、`.timeline.html` 和 `python-toolkit/动作/173号舞狮少年.rob`。

### Fixed

- 修复 `tools/python/rob_safety.py` 和 `python-toolkit/rob_safety.py` 中 `--actions-dir` 参数对 Windows 绝对路径硬编码的问题，默认使用 `None` 自动回退至目标文件所在目录，提升跨平台兼容性。

### Verified

- `python-toolkit/dance_workflow.py build` 成功编译生成 `173号舞狮少年.rob`，171 帧，58500 ms，violations=0。
- `tools/python/rob_safety.py` 独立安全审计通过：reference_files=89, reference_frames=3187, target_max_l1=3302, violations=0。
- 4 个官方 EYPT 密文样本往返无损一致。

## 0.7.12 - 2026-06-20

### Added

- **199号军礼_3s**：基于 `军礼_原创.rob`（action-199，5帧880ms）等比例拉伸至 3000ms 的慢速版军礼。pose 完全一致，duration 缩放为 682+409+511+545+853=3000ms。
- **172号军歌霹雳敬礼舞_慢速军礼**：将 172 号舞蹈中三段嵌入的军礼（帧 2-6、40-44、144-148）均替换为 3s 慢速版，其余帧不变。总时长 52770→59130ms。
- 生成 `python-toolkit/动作/199号军礼_3s.rob`、`python-toolkit/动作/172号军歌霹雳敬礼舞_慢速军礼.rob` 和 `tools/python/编舞/199号军礼_3s.json`。

### Verified

- `rob_safety.py` 审计 199号军礼_3s：violations=0, target_max_l1=724
- `rob_safety.py` 审计 172号军歌霹雳敬礼舞_慢速军礼：violations=0, target_max_l1=3421

## 0.7.11 - 2026-06-20

### Added

- **172号军歌霹雳敬礼舞**：新增军歌主题展示编舞，使用 `军礼_原创.rob` 作为开场、中段 freeze 和结尾收束；主体复用短拍踏步、街舞片段、左右勾拳组合、咏春拳、下蹲拳、俯卧撑短句、仰卧起坐短句和捶胸强调，形成“军礼定题 + 霹雳舞卡点 + 军歌强拍”的结构。
- 生成配套产物：`python-toolkit/编舞/172号军歌霹雳敬礼舞.json`、`.report.json`、`.timeline.html` 和 `python-toolkit/动作/172号军歌霹雳敬礼舞.rob`。

### Verified

- `python-toolkit/dance_workflow.py build`：154 帧，总时长 52770 ms，violations=0。
- `python-toolkit/rob_safety.py` 独立审计：reference_files=87, reference_frames=3028, target_max_l1=3421, violations=0。

## 0.7.10 - 2026-06-15

### Changed

- **171号军体拳机械方阵 — 基于官方动作模式重写**：`171号军体拳机械方阵.rob` 在深度解析14个官方动作的关节模式后完全重写。关键发现：镜像对中性值不同且方向相反（j2↑/j10↓同时=双膝弯曲，j7↓/j15↑=出拳前伸）；出拳为全身协调动作（髋旋转+膝弯+踝补偿）；踢腿主要靠髋部yaw/roll舵机。每式配有mid-state准备帧满足语义安全要求。
- **gen_custom_171.py 重写**：定义17个基于官方模式的姿态常量，每式包含准备帧→动作帧序列→收回，机械snap风格但遵守完整的安全约束。

### Verified

- `rob_safety.py` 审计：violations=0, target_max_l1=1413
- 所有17个姿态均在 joint_min/max 包络内
- `python -m py_compile tools/python/gen_custom_171.py rob_compose.py rob_safety.py rob_reverse.py` 通过

## 0.7.9 - 2026-06-14

### Changed

- **171号军体拳机械方阵 — 简易8式纯自定义重写**：`171号军体拳机械方阵.rob` 完全按简易8式机器人军体拳规格重写。60帧纯手写，机械卡顿风格：每招终点定格500ms、手脚全直线移动、躯干整块转动不扭腰甩肩。覆盖预备姿势、弓步冲拳、穿喉弹踢、马步横打、内拨下勾、交错侧踹、虚步砍肋、弹裆顶肘、仆步撩掌和收势。
- **gen_custom_171.py 重写**：改为从自定义姿态常量生成机械风格帧序列，snap 式切换（无平滑插值），适合展示机器人硬直动作质感。

### Verified

- `rob_safety.py` 审计：violations=0, target_max_l1=1049
- `python -m py_compile tools/python/gen_custom_171.py rob_compose.py rob_safety.py rob_reverse.py` 全部通过

## 0.7.8 - 2026-06-14

### Changed

- **171号军体拳机械方阵纯自定义重写**：`171号军体拳机械方阵.rob` 完全改用自定义手写帧生成，不再依赖任何官方动作段。通过 `tools/python/gen_custom_171.py` 从语义锚点插值生成全部 177 帧、16 个编舞段，覆盖立正、点头、踏步、左右拳组、勾拳组合、咏春快打、下蹲拳、侧踢、交替拳、口号展臂、定格和鞠躬收尾。
- **自定义帧生成工具**：新增 `tools/python/gen_custom_171.py`，可完全从 `SEMANTIC_ANCHORS` 和 safety envelope 约束生成手写 .rob 动作文件。

### Verified

- `rob_safety.py` 审计 `171号军体拳机械方阵.rob`：violations=0, target_max_l1=1258
- `rob_compose.py` 编译自定义帧 JSON spec 生成 .rob：177 帧，全 16 段边界均为 ok 级别
- `python -m py_compile tools/python/gen_custom_171.py` 语法检查通过

## 0.7.7 - 2026-06-14

### Changed

- **模拟器按实测关节表重构**：`simulator/index.html` 改为三栏校对结构，新增实时 Pose、当前舵机详情、镜像对照和 16 路映射速查卡片，不再只是单纯的滑块面板。
- **配置层对象化**：`simulator/js/config.js` 重写为以 `SERVO_LAYOUT` 为核心的 16 路舵机对象数组，再派生 `neutral/direction/channel/joint/group`，避免多处散落硬编码。
- **数据源补齐校对字段**：`data/servo-map.json` 现包含 `neutral`、`direction_sign`、`tested_change`、`tested_motion_zh`、`group`、`mirror_id`，可直接用于页面与文档交叉审核。
- **渲染层去重**：`simulator/js/robot-scene.js` 改为从 `SERVO_LAYOUT` 派生 `JOINT_TO_SERVO_ID` 和渲染元数据，不再单独维护第二套舵机定义。
- **文档重写**：`simulator/README.md`、`knowledge/docs/13-3D动作预览器规范.md`、`knowledge/docs/14-servo-layout.md` 已按新关节映射和新页面结构重写；`README.md` 的启动方式与版本说明同步更新。

### Verified

- `node --check` 验证 `simulator/js/config.js`、`i18n.js`、`rob-parser.js`、`robot-scene.js`、`simulator-app.js`、`main.js`
- `ConvertFrom-Json` 验证 `data/servo-map.json`、`simulator/i18n/zh-CN.json`、`simulator/i18n/en-US.json`
- `python -m py_compile tools/python/tonybot_physics.py`
- 本地打开 `http://127.0.0.1:8126/simulator/`，确认页面可加载、映射卡片与滑块名称一致、控制台无错误

## 0.7.6 - 2026-06-14

### Changed

- **舵机映射结论落库**：`data/servo-map.json` 现将 `ID2/ID10` 明确为踝俯仰轴，`ID7/ID15` 明确为肩侧向轴，`ID8/ID16` 明确为肩根部旋转轴，并同步更新中英文标签与说明。
- **模拟器命名与分组同步**：`simulator/js/config.js`、`robot-scene.js`、`i18n/*.json` 与 `index.html` 已改用新的关节命名和中文标签；腿部滑块分组现直接展示全部 5 个腿部舵机，不再把 `ID1/5/9/13` 归为“未使用”。
- **规范文档更新**：`knowledge/docs/09-Python开发指南.md`、`12-motion-json格式规范.md`、`13-3D动作预览器规范.md`、`14-servo-layout.md` 已统一为新的实测结论，并保留 `ID1/2/9/10` 正方向细节需按真机重心微调的保守说明。
- **物理模型注释校正**：`tools/python/tonybot_physics.py` 去除了踝轴“未确认”的旧注释，使代码注释与当前实测结论一致。

### Verified

- `node --check` 验证 `simulator/js/config.js`、`i18n.js`、`rob-parser.js`、`robot-scene.js`、`simulator-app.js`、`main.js`
- `ConvertFrom-Json` 验证 `data/servo-map.json`、`simulator/i18n/zh-CN.json`、`simulator/i18n/en-US.json`
- `python -m py_compile tools/python/tonybot_physics.py`

## 0.7.5 - 2026-06-08

### Changed

- **FK 骨架升级为舵机驱动模型**：`simulator/js/robot-scene.js` 不再只把层级节点当普通关节 pivot，而是将每个 ID 渲染为 `servoCase + servoHorn + childRoot`。
- **setPose 语义修正**：当前姿态更新直接驱动各舵机的 `hornGroup.rotation`，例如 `ID3/ID11` 驱动膝舵机输出，`ID6/ID14` 驱动肘舵机输出，而不是转动抽象关节球。
- **串联机构重构**：腿部现在按 `ID1 -> ID5 -> ID4 -> ID3 -> ID2` / `ID9 -> ID13 -> ID12 -> ID11 -> ID10` 的舵机串联装配；手臂按 `ID8 -> ID7 -> ID6` / `ID16 -> ID15 -> ID14` 的舵机串联装配。
- **未确认轴仍保守处理**：`ID2/ID10` 与 `ID7/ID15` 继续保留为待实测轴向，但渲染层也已改成舵盘单轴输出，不再用普通万向关节近似。
- **文档同步**：`knowledge/docs/14-servo-layout.md` 已改为明确说明 3D 预览器当前采用的是分层单轴 FK 的舵机驱动模型。

### Verified

- 对 `simulator/js/config.js`、`i18n.js`、`rob-parser.js`、`robot-scene.js`、`simulator-app.js`、`main.js` 建立临时 `.mjs` 镜像后执行 Node `--check`，结果 `syntax_check=ok`。

## 0.7.4 - 2026-06-08

### Changed

- **新增本地启动脚本**：添加 `simulator/start-simulator.ps1` 和 `simulator/start-simulator.cmd`，可从仓库根目录启动本地静态服务并打开 `http://127.0.0.1:8123/simulator/`。
- **启动说明更新**：`simulator/README.md` 现优先推荐使用启动脚本，而不是只依赖双击 `index.html`。

### Verified

- `pwsh -NoLogo -NoProfile -File .\simulator\start-simulator.ps1 -NoBrowser -Port 8125 -AutoStopAfterSec 2`
- `Invoke-WebRequest http://127.0.0.1:8125/simulator/ | Select-Object StatusCode`

## 0.7.3 - 2026-06-08

### Changed

- **模拟器入口拆模块**：`simulator/index.html` 改为通过 `./js/main.js` 启动，FK 骨架、i18n、`.rob` 解析和交互逻辑拆分到独立模块，便于后续维护。
- **FK 骨架实现落地**：3D 预览器现已使用分层单轴 FK；腿部层级为 `ID1 -> ID5 -> ID4 -> ID3 -> ID2` / `ID9 -> ID13 -> ID12 -> ID11 -> ID10`，手臂层级为 `ID8 -> ID7 -> ID6` / `ID16 -> ID15 -> ID14`。
- **未确认轴保守渲染**：`ID2/ID10` 与 `ID7/ID15` 继续保留为待实测轴向，但渲染层已统一改为临时单轴近似，不再回退到万向近似。
- **文档结论同步**：`knowledge/docs/14-servo-layout.md` 已从“当前仍使用简化 FK”更新为“已采用分层单轴 FK，未确认轴仍为临时单轴近似”。

### Verified

- 对 `simulator/js/config.js`、`i18n.js`、`rob-parser.js`、`robot-scene.js`、`simulator-app.js`、`main.js` 建立临时 `.mjs` 镜像后执行 Node `--check`，结果 `syntax_check=ok`。

## 0.7.2 - 2026-06-08

### Changed

- **FK 骨架改为分层单轴关节**：`simulator/index.html` 从“按端点摆段”的万向近似改为 `THREE.Group` 分层 pivot 骨架。
- **腿部层级明确化**：右腿采用 `ID1 -> ID5 -> ID4 -> ID3 -> ID2`，左腿采用 `ID9 -> ID13 -> ID12 -> ID11 -> ID10` 的层级结构；膝盖严格单轴 hinge，踝部继续保留为待实测单轴。
- **手臂层级明确化**：右臂采用 `ID8 -> ID7 -> ID6`，左臂采用 `ID16 -> ID15 -> ID14` 的层级结构；肘部严格单轴 hinge，肩第二轴继续保留为待实测单轴。
- **视觉更新逻辑重构**：`updateRobotModel` 现在只改各 pivot 的 `rotation`，不再直接给肢体 mesh 叠多轴旋转。
- **舵机模块挂载修正**：各 `ID` 模块随对应 pivot 层级一起运动，`ID1/ID9` 不再错误挂在脚部语义位置。
- **地面对齐保留**：通过脚底 mesh 的世界包围盒最低点做视觉落地对齐，但未引入 COM、支撑面、平衡分或安全结论。

### Verified

- `pwsh -NoLogo -Command "$node='C:\\Users\\21996\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\node\\bin\\node.exe'; $html = Get-Content -Raw -Encoding UTF8 simulator/index.html; $match = [regex]::Match($html, '<script type=\"module\">(?<code>[\\s\\S]*?)</script>\\s*</body>'); $tmp = Join-Path $env:TEMP 'tonybot-simulator-module-check.mjs'; [System.IO.File]::WriteAllText($tmp, $match.Groups['code'].Value, [System.Text.UTF8Encoding]::new($false)); & $node --check $tmp"`

## 0.7.1 - 2026-06-08

### Changed

- **舵机映射建模细化**：新增 `data/servo-map.json`，为 16 个舵机补齐 `id/channel/joint/label_zh/label_en/axis_type/motion_zh/confidence/needs_calibration`。
- **轴向语义明确化**：引入 `yaw_vertical`、`pitch_lateral`、`roll_longitudinal`、`unknown_yaw_or_roll`、`unknown_pitch_or_roll` 五类轴向枚举，避免把所有关节简单写成 pitch/roll。
- **保留待确认轴**：`ID1/ID9` 继续记为 `r_hip_yaw` / `l_hip_yaw`；`ID2/ID10` 记为 `r_ankle_axis` / `l_ankle_axis`；`ID7/ID15` 记为 `r_shoulder_axis_2` / `l_shoulder_axis_2`，不武断写死最终轴向。
- **文档同步**：新增 `knowledge/docs/14-servo-layout.md`，并更新 `knowledge/docs/12-motion-json格式规范.md`、`knowledge/docs/13-3D动作预览器规范.md`、`knowledge/docs/README.md`。
- **模拟器标签同步**：更新 `simulator/index.html` 与 `simulator/i18n/zh-CN.json`、`simulator/i18n/en-US.json` 中的通道标签和内部 joint 命名；肩部第二轴在当前 FK 中仍仅作临时预览近似。

### Verified

- `pwsh -NoLogo -Command "Get-Content -Raw -Encoding UTF8 data/servo-map.json | ConvertFrom-Json | Out-Null; Get-Content -Raw -Encoding UTF8 simulator/i18n/zh-CN.json | ConvertFrom-Json | Out-Null; Get-Content -Raw -Encoding UTF8 simulator/i18n/en-US.json | ConvertFrom-Json | Out-Null"`

## 0.7.0 - 2026-06-06

### Changed

- **主线重构**：项目从「Tonybot Motion Studio / AI 编舞工作台」收敛为「Tonybot Action Simulator / 动作模拟器」。
- **新主入口**：`simulator/index.html` — 3D 动作模拟器，含 i18n 国际化（zh-CN/en-US）。
- **新数据结构**：`data/official-actions/` — 204 个官方动作组 JSON 数据库（index.json + categories.json + actions/*.json）。
- **工具集中化**：`tools/python/` — 复制 rob_*.py 等核心脚本，路径去中文依赖，rob_library.py 新增 export-official-actions 命令。
- **知识归档**：`knowledge/docs/`（原文档）、`knowledge/wondercode/`（原 WonderCode 工具）。
- **历史归档**：`legacy/choreography/`（编舞）、`legacy/motion-studio/`（Motion Studio 规划）。
- **更新日志迁移**：`更新日志/` → `changelog/`。
- **原目录保留不动**：`python-toolkit/` 和 `wondercode-toolkit/` 保持原样。
- **README/AGENTS 全面更新**以反映新定位。
- **未引入**：COM/支撑面/平衡分、React/Vite、AI 编舞。

## 0.6.0 - 2026-06-05

### Changed

- **项目定位升级**：从「Tonybot Motion Workflow 自动编舞工具链」升级为「Tonybot Motion Studio：AI 辅助动作创作工作台」。
  - 核心闭环：需求 → AI/motion.json → 3D 预览 → 关键帧微调 → 安全审计 → 导出 .rob。
  - 标题、简介、适用场景、GitHub 描述全面更新。
- **四层架构定义**：motion-core（核心层）→ motion-viewer（预览层）→ motion-editor（编辑层，规划中）→ motion-workflow（工作流层）。
- **motion.json 格式规范**：新增可编辑动作工程格式，含完整 schema、pose 映射、约束规则和示例（`12-motion-json格式规范.md`）。
- **架构规划文档**：新增 `11-Motion-Studio架构规划.md`，含项目新定位、目标用户、四层架构、三阶段路线图（格式标准化 → 编辑层 → AI 集成）。
- **文档体系重构**：
  - 预览器规范从 `11-3D动作预览器规范` 重编号为 `13-3D动作预览器规范`（参照 Motion Studio 新编号体系）。
  - `文档/README.md` 阅读顺序扩展为 1–13，新增 Motion Studio 架构规划、motion.json 格式规范和预览器规范。
  - `可视化模拟器/README.md` 补充 Motion Studio 预览层定位和架构文档引用。
- **现有脚本行为不变**：`rob_reverse.py`、`rob_crypto.py`、`rob_safety.py`、`dance_workflow.py` 保持原有行为。
- **预览器无审计功能回归**：未重新加入 COM、支撑面、平衡分等安全审计模块。
- **AGENTS.md** 更新架构定位和文档引用。

## 0.5.2 - 2026-06-05

### Changed

- **3D 动作预览器规范化**：将 `动作模拟器.html` 正式定位为「Tonybot 3D 动作预览器 / Motion Viewer」。
  - 标题统一为「Tonybot 3D 动作预览器」，保留「无安全审计版」提示。
  - 新增 📋 复制 Pose 按钮：一键复制当前 16 舵机值到剪贴板（JSON 数组格式）。
  - 新增帧信息条：顶部显示总帧数、当前已播时长、总时长。
  - 新增帧跳变提示区：相邻帧舵机值变化超过阈值时列出 ID 列表，仅展示突变不输出安全结论。
  - 更新启动控制台日志。
- **文档体系更新**：
  - 新增 `python-toolkit/文档/11-3D动作预览器规范.md`：模块定位、输入格式、舵机映射、UI 功能清单、禁止事项、验证流程、与 rob_safety.py 关系。
  - 新增 `python-toolkit/可视化模拟器/README.md`：打开方式、CDN 依赖、操作说明、定位声明。
  - 更新 `python-toolkit/文档/README.md`：阅读顺序追加第 11 项。
  - 更新根目录 `README.md`：修正预览器描述，删除 COM/支撑面/平衡仪表表述。

### Verified

- `python-toolkit/可视化模拟器/动作模拟器.html` 结构检查通过，JS 语法完整。

## 0.5.1 - 2026-06-05

### Changed

- **3D 模拟器去审计化**：从 `动作模拟器.html` 彻底删除安全审计/平衡判断/支撑面分析功能，定位改为纯 FK 骨骼姿态预览器。
  - 删除顶部平衡分显示（`bal-score`/`bal-status`/平衡仪表）。
  - 删除物理切换按钮（`btn-toggle-physics`/⚖️）。
  - 删除 COM 质心可视化（红球 + 投影虚线）。
  - 删除支撑多边形可视化（绿色半透明面 + 边框）。
  - 删除双脚地面指示环（`rFootRing`/`lFootRing`）。
  - 删除 `updatePhysicsLayer()` 和 `updateBalanceUI()` 函数。
  - 删除 `physicsGroup` 及全部子对象。
  - 标题改为「Tonybot 3D 动作预览器 · 无安全审计版」。
  - 保留全部 FK 骨骼渲染、16 舵机滑块、.rob 加载/帧播放、预设姿态。

## 0.5.0 - 2026-01-20

### Added

- 新增 `python-toolkit/可视化模拟器/动作模拟器.html`：基于 Three.js 的 Tonybot 3D FK 动作模拟器，支持实时姿态预览、平衡分析和 `.rob` 动作帧播放。
  - 16 舵机滑块面板，按右臂/左臂/右腿/左腿分组，实时驱动 3D 骨骼模型。
  - 完整翻译 `tonybot_physics.py` 正向运动学（FK）到 JavaScript，包含 `SERVO_NEUTRAL`、`SERVO_DIRECTION`、关节角度映射、质心计算、支撑多边形和平衡评分。
  - 物理可视化层：红色 COM 球 + 投影虚线、半透明绿色支撑多边形、双脚地面指示环、0–100 平衡得分实时仪表。
  - 支持加载 `.rob` 文件（ACT-40 二进制 + EYPT TEA-32 解密），逐帧播放/自动循环播放，速度可调。
  - 7 组预设姿态一键切换（立正/军礼/展臂/捶胸/正步/伸手/大鹏展翅）。
  - OrbitControls 相机控制、拖拽/快捷键操作、深浅色主题自适应。

## 0.4.9 - 2026-05-22

### Changed

- 按新要求把 `python-toolkit/build_industrial_school_song_queue_safe_merged.py` 和 `169号工业校歌队列广播体操合并版` 重构为 `1分16秒精简版`：保留前半段主歌到第一轮收束，删除后半段重复展开。
- 调整 `169` 的收尾结构，改为 `beat-30-torch-passing` 之后直接接短收势，再用 `19号快速立正` 回正，不再保留原先更长的后半段和最终立正保护段。
- 重新生成 `python-toolkit/动作/169号工业校歌队列广播体操合并版.rob`、对应 `report.json` 和 `timeline.html`；新版为 `193` 帧、总时长 `76000ms`，且保持 `violations=0`。

### Verified

- `C:\\Users\\21996\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\python\\python.exe python-toolkit/build_industrial_school_song_queue_safe_merged.py`

## 0.4.8 - 2026-05-22

### Changed

- 将 `python-toolkit/build_industrial_school_song_queue_safe_merged.py` 重构为 `169号工业校歌官方上半身队列版` 生成器，不再从 `167/168` 直接拼接旧规格，而是只允许引用官方 `0-104` 号动作库。
- 重写 `python-toolkit/编舞/169号工业校歌队列广播体操合并版.json`，把原有手写模块和预设模块全部替换为官方动作切片；主体仅保留 `9/26/27/48/53/54/57/58/62` 等上肢主导动作，并移除鞠躬、扭腰、交替拳手写段等非纯官方来源。
- 重新生成 `python-toolkit/动作/169号工业校歌队列广播体操合并版.rob`、对应 `report.json` 和 `timeline.html`；新版为 `369` 帧、总时长 `150500ms`，相对旧版 `150490ms` 的差值为 `+10ms`，这是纯官方上半身片段 `50ms` 裁切粒度下的最近可实现值。

### Verified

- `C:\\Users\\21996\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\python\\python.exe python-toolkit/build_industrial_school_song_queue_safe_merged.py`

## 0.4.7 - 2026-05-18

### Fixed

- `python-toolkit/编舞/167号工业校歌队列广播体操版A.json` 的 `beat-07-reform-spring` 从 `389号手写低位提振` 改为 `391号手写开场点头`，修正真机在约 `17s~18s` 出现的失稳风险。
- `python-toolkit/编舞/169号工业校歌队列广播体操合并版.json` 同步移除 `389号手写低位提振`，确保合并版不再带入该危险段。

### Changed

- 更新 `python-toolkit/文档/10-队列安全动作分组.md`，将 `389号手写低位提振` 从队列推荐动作中移出并标记为谨慎动作，避免继续误判为稳定队列段。

## 0.4.6 - 2026-05-17

### Added

- 新增 `python-toolkit/build_industrial_school_song_queue_safe_merged.py`，自动生成并构建 `169号工业校歌队列广播体操合并版`，把 A/B 两段队列安全版压缩到单文件 510 帧限制以内。
- 新增 `python-toolkit/build_breakdance_showcase.py`，自动生成并构建 `170号霹雳舞炫技版`。

### Changed

- 将 PowerShell 7 偏好追加到全局 `C:\\Users\\21996\\.codex\\AGENTS.md`，后续默认优先用 `pwsh`，必要时可由 `cmd` 拉起，避免中文输出乱码。

## 0.4.5 - 2026-05-17

### Added

- 新增 `python-toolkit/文档/10-队列安全动作分组.md`，把动作库整理为禁用动作、谨慎动作和多人队列表演推荐动作，明确将 `17号/326号大鹏展翅`、侧滑、前进、转向等列为队列安全黑名单。
- 新增 `python-toolkit/编舞/167号工业校歌队列广播体操版A.json`，作为工业校歌多人队列表演安全版 Part A。
- 新增 `python-toolkit/编舞/168号工业校歌队列广播体操版B.json`，作为工业校歌多人队列表演安全版 Part B。

### Changed

- 更新 `python-toolkit/文档/README.md` 和根目录 `README.md`，补充队列安全动作分组文档入口。
- 工业校歌新的队列版明确禁用 `326号大鹏展翅`、`311号左右侧滑往返`、`342号前行两步` 以及全部转向/位移动作，改用展示姿态、招手问候、捶胸强调、伸右手、手写扭腰和交替拳构成广播体操风格上半身编舞。

## 0.4.4 - 2026-05-17

### Added

- 新增 `wondercode-toolkit/文档/03-融合工作流.md`，明确 `python-toolkit/` 负责生成新动作组，`wondercode-toolkit/` 负责以官方转换风格主程序调用这些动作组。
- 新增 `wondercode-toolkit/examples/tonybot_custom_action_bridge.py`，示范如何从官方风格主程序里调用已由 `python-toolkit` 生成并部署到设备上的自定义动作组。

### Changed

- 更新 `wondercode-toolkit/README.md`，把目录定位从“仅官方转换记录”扩展为“官方调用层 + 自定义动作组桥接层”。

## 0.4.3 - 2026-05-17

### Fixed

- 通过 `python-toolkit/` 动作库索引与 `wondercode-toolkit/` 官方转换样例交叉验证后，修正 `wondercode-toolkit/examples/tonybot_simple_dance.py` 的鞠躬动作编号：`303` 改为原厂 `10`，避免把预设模块编号误当成出厂动作号直接调用。

### Changed

- 更新 `wondercode-toolkit/README.md`，补充当前交叉验证结论，明确原厂动作号与预设模块号的区别。

## 0.4.2 - 2026-05-17

### Added

- 新增 `wondercode-toolkit/examples/tonybot_simple_dance.py`，提供一个可直接试跑的 Tonybot 简易舞蹈示例：立正 -> 原地踏步 -> 扭腰 -> 挥手 -> 鞠躬 -> 立正。

### Changed

- 更新 `wondercode-toolkit/README.md` 示例索引，补充简易舞蹈入口。

## 0.4.1 - 2026-05-17

### Added

- 新增 `wondercode-toolkit/` 子目录，专门整理 WonderCode / Tonybot 官方积木转换工具导出的 Python 路线。
- 新增 `wondercode-toolkit/README.md`，明确该目录以官方转换结果为准，不再以反向编译为核心。
- 新增 `wondercode-toolkit/文档/01-官方转换工具路线.md`，说明积木 -> 官方转换工具 -> Python 的工作流边界。
- 新增 `wondercode-toolkit/文档/02-完整积木指令映射.md`，整理 Tonybot 主程序、蜂鸣器、IMU、蓝牙、UART 的积木到 Python API 映射。
- 新增 `wondercode-toolkit/examples/tonybot_complete_blocks.py`，收录你提供的完整官方转换示例代码。
- 新增 `wondercode-toolkit/examples/tonybot_control_flow_blocks.py`，收录流程控制积木的官方转换示例代码。

### Changed

- 更新 `README.md` 目录结构说明，补充 `wondercode-toolkit/` 的定位。
- 更新 `wondercode-toolkit/文档/02-完整积木指令映射.md`，补充等待、系统时间、循环、条件、返回、结束循环的导出规则。

## 0.4.0 - 2026-05-17

### Changed

- 将现有 Python 工具链整合到 `python-toolkit/` 目录，为新的 Python 架构腾出根目录空间。
- 所有源码（`rob_*.py`、`dance_workflow.py`、`main.py`、`bip_industrial_school_song.py`）、动作库、编舞、文档、更新日志统一迁移到 `python-toolkit/`。

## 0.3.2 - 2026-05-13

### Fixed

- 工业校歌 Python 版替换 2 处会位移的动作，确保多机同步表演时机器人原地不动：
  - beat-08（启新航）：`342号前行两步` → `328号伸右手×2`（用手势指向前方替代真走）
  - beat-36（青春无悔）：`342号前行两步` → `308号标准踏步×1`（原地踏步保持节奏不位移）

## 0.3.1 - 2026-05-13

### Fixed

- 工业校歌 Python 版替换全部 8 处不稳定动作模块：
  - 7 处 `326号大鹏展翅`（双臂大展开 + 可能单脚支撑 → 会摔）替换为 `305号展示姿态` 或 `325号捶胸强调`（双臂近身，双脚站稳）
  - 1 处 `311号左右侧滑往返`（侧滑单脚重心偏移 → 会摔）替换为 `304号招手问候`（双脚不离地）
- 修复后两段均通过安全审计（violations=0），且符合 510 帧设备加载限制

## 0.3.0 - 2026-05-13

### Added

- 新增 [bip_industrial_school_song.py](bip_industrial_school_song.py)，工业校歌机器人展示舞 Python 版。严格按《工业校歌编舞.md》逐拍展开 57 个 8 拍 + 谢幕，自动依 510 帧限制拆为 Part A（368 帧，前奏+第一段主歌+第一段副歌）和 Part B（291 帧，间奏+第二段主歌+最后副歌+谢幕）。
- `rob_compose.py` 和 `rob_safety.py` 新增 `MAX_ACTION_FRAMES = 510` 设备加载帧数上限检查，编译和审计时超限会阻断。

### Changed

- 修正 510 限制语义：是设备端加载帧数上限（≤510 帧/文件），非动作组编号上限。超限可构建但无法加载到机器，需拆段。
- 更新 [文档/09-Python开发指南.md](文档/09-Python开发指南.md) 重要约束表，明确帧数上限的阻断原因。

## 0.2.3 - 2026-05-13

### Added

- `rob_compose.py` 和 `rob_safety.py` 新增 `MAX_ACTION_FRAMES = 510` 设备端帧数上限常量，编译和审计时自动检查，超限会阻断并给出明确错误信息。

### Changed

- [文档/09-Python开发指南.md](文档/09-Python开发指南.md) 新增重要约束表，列出五项硬限制：单文件帧数 ≤510、舵机值 0–1000、单帧时长 40–1800ms、安全审计 violations=0、前后回正。

## 0.2.2 - 2026-05-13

### Added

- 新增 [文档/09-Python开发指南.md](文档/09-Python开发指南.md)，完整覆盖三种用 Python 代码生成 `.rob` 动作文件的方式：引用已有动作段、语义锚点写帧、自定义舵机值。含关节映射表、完整 API 参考和端到端示例。

## 0.2.1 - 2026-05-13

### Added

- 新增 [文档/07-动作库目录.md](文档/07-动作库目录.md)，按功能分类整理全部官方动作（0-104号）、预设模块（301-350号）、手写模块（351-400号）和完整编舞（150-165号），编舞选段可直接查表。
- 新增 [文档/08-编舞标准化工作流.md](文档/08-编舞标准化工作流.md)，从舞蹈创意到 `.rob` 的六步 SOP，桥接官方 Hiwonder SDK 与项目工具链。
- 从官方示例和 `main.py` 设备端源码提取完整 Hiwonder Python SDK API 参考（`Hiwonder.Tonybot`、`Hiwonder.Buzzer`、`Hiwonder_IIC`、`Hiwonder_BLE` 等），写入项目记忆。

### Changed

- 更新 [AGENTS.md](AGENTS.md)，补充 SDK 层知识来源引用和动作库目录文档的阅读顺序。
- 更新 [文档/README.md](文档/README.md) 和 [README.md](README.md)，补充新增文档入口。
- 项目定位从"纯逆向工程"升级为"逆向工程 + SDK 对齐"，工具链与设备端 API 知识互补。

## 0.2.0 - 2026-05-12

### Added

- 新增 [编舞/165号工业校歌逐拍精细版.json](编舞/165号工业校歌逐拍精细版.json)，严格按《工业校歌编舞》拆成 `beat-01` 到 `beat-57`，并单独保留最后半个 8 拍谢幕。
- 生成对应产物：
  - `动作/165号工业校歌逐拍精细版.rob`
  - `编舞/165号工业校歌逐拍精细版.report.json`
  - `编舞/165号工业校歌逐拍精细版.timeline.html`

### Changed

- 工业校歌从 `164号工业校歌初稿` 的结构化概括版升级为逐拍精细版，逐组覆盖前奏、两段主歌、两段副歌、间奏、结尾和谢幕。
- 固定记忆动作按设计文档稳定复用：“福建工校”“精英殿堂”“桃李芬芳”“播种希望”均有独立动作组和复现说明。
- 将总时长调整到 `247320 ms`，贴近设计文档标注的 `4:07`。

### Verified

- `uv run python dance_workflow.py build "编舞\\165号工业校歌逐拍精细版.json"`
- `uv run python rob_safety.py "动作\\165号工业校歌逐拍精细版.rob"`

## 0.1.9 - 2026-05-12

### Added

- 新增 [编舞/164号工业校歌初稿.json](编舞/164号工业校歌初稿.json)，按《工业校歌编舞》要求生成一版可运行的机器人校歌展示舞初稿。
- 生成对应产物：
  - `动作/164号工业校歌初稿.rob`
  - `编舞/164号工业校歌初稿.report.json`
  - `编舞/164号工业校歌初稿.timeline.html`

### Changed

- 初稿采用“结构先行”的编舞策略，先落下前奏、两段主歌、两段副歌、间奏与谢幕结构，再把“福建工校”“精英殿堂”“桃李芬芳”“播种希望”四个记忆动作写成可重复母题。
- 编舞继续沿用前后自动回正规范，开场和收尾都通过 `guards` 注入保护段。

### Verified

- `uv run python dance_workflow.py build "编舞\\164号工业校歌初稿.json"`
- `uv run python rob_safety.py "动作\\164号工业校歌初稿.rob"`

## 0.1.8 - 2026-05-12

### Removed

- 删除 `动作/` 目录下 10 个与原件逐字节一致的重复 `.rob` 文件，文件名带 ` (1)` 后缀。
- 删除仓库根目录 `__pycache__/` 缓存目录。

### Changed

- 对 `动作/` 和 `动作库解析/` 中带 ` (1)` 后缀的重复项做内容比对，只清理已确认和原件完全一致的二进制动作文件。
- 保留内容不一致的解析 JSON，避免误删可能仍有研究价值的差异样本。

## 0.1.7 - 2026-05-12

### Added

- 新增 `文档/` 目录，集中维护仓库级专题文档索引与整合说明。
- 新增 6 份专题文档，覆盖项目总览、动作逆向、安全模型、编舞工作流、设备控制算法、验证与发布。

### Changed

- 更新 `README.md` 的首屏导读，默认从 `文档/README.md` 和各专题文档进入。
- 保留根目录原有专题文档作为详细正文和历史兼容入口，不再让说明结构分散在仓库首页。

### Verified

- `uv run python -m py_compile rob_reverse.py rob_crypto.py rob_compose.py rob_safety.py dance_workflow.py main.py`

## 0.1.6 - 2026-05-12

### Added

- `rob_safety.py` 新增“控制语义 + 运动学/硬件约束”审计层：
  - 基于语义锚点把帧分类为站姿、侧滑、扭腰、出拳、踢腿、下蹲、鞠躬等控制状态。
  - 学习官方动作库中的语义状态半径和状态迁移集合。
  - 对高负载姿态增加准备/回收中间态检查、最小时长检查和左右对冲直切禁止规则。

### Changed

- 安全模型从单层“统计包络”升级为“双层模型”：
  - 第一层仍保留字段范围、单关节跳变和总姿态跳变约束。
  - 第二层新增语义状态与高负载过渡约束，用于拦截统计包络内但控制语义不合理的动作。
- 更新 `动作安全规范.md`，补充新的安全模型口径。

### Verified

- `uv run python -m py_compile rob_reverse.py rob_crypto.py rob_compose.py rob_safety.py dance_workflow.py main.py`
- `uv run python dance_workflow.py build "编舞\\162号科目三完整版.json"`
- `uv run python rob_safety.py "动作\\162号科目三完整版.rob"`

## 0.1.5 - 2026-05-12

### Added

- `rob_compose.py` 新增顶层 `guards` 配置，支持用 `pre_segments` / `post_segments` 在编舞主体前后注入固定保护段，用于自动回正、稳定起拍和稳定收尾。

### Changed

- `编舞/162号科目三完整版.json` 改为通过 `guards` 显式插入“302号快速回正 + 0号立正”的开场和收尾保护段，解决真机开头与结束需要自动回正的问题。
- `编舞工作流说明.md` 补充 `guards` 字段说明，明确前后自动回正应通过保护段机制配置，而不是散落在主体节拍里。

### Verified

- `uv run python -m py_compile rob_reverse.py rob_crypto.py rob_compose.py rob_safety.py dance_workflow.py main.py`
- `uv run python dance_workflow.py build "编舞\\162号科目三完整版.json"`
- `uv run python rob_safety.py "动作\\162号科目三完整版.rob"`

## 0.1.4 - 2026-05-12

### Added

- 新增 [rob_library.py](rob_library.py)，支持批量分析动作库、导出逐动作 JSON，并把 `EYPT` 动作解密到独立目录。
- 新增 `动作库解析报告.json`、`动作库解析/` 和 `动作库解密/` 产物，用于复现完整动作库内容解析和受保护样本破解结果。

### Changed

- 更新 `.rob` 逆向说明，补充当前 204 个动作文件的库级统计、帧头一致性、filler 校验和第 2/3 字段成对出现的观察结论。

## 0.1.3 - 2026-05-11

### Added

- 新增 [AGENTS.md](AGENTS.md)，固化 Tonybot Motion Workflow 项目规则，覆盖项目定位、逆向结论、动作生成、安全验证、版本日志和 Windows 环境注意事项。

## 0.1.2 - 2026-05-11

### Added

- 完善 `.rob` / `EYPT` 逆向工程指南，补充“逆向是否成功”的判定口径、可复现验收清单和未完成边界。
- 新增独立验证命令说明，覆盖 Python 语法检查、`EYPT` 解密、重加密逐字节比对和明文结构解析。
- 同步更新动作安全规范中的当前参考库统计，匹配 `rob_safety.py` 最新审计输出。

## 0.1.1 - 2026-04-27

### Changed

- 将仓库定位从私有初始化状态调整为公开展示状态。
- 更新 [README.md](README.md) 的仓库标题、简介、状态字段和适用场景说明。
- 更新 [LICENSE](LICENSE) 以匹配公开可见但非开源授权的使用方式。
- 准备将 GitHub 仓库名称调整为更贴合项目主题的命名。

## 0.1.0 - 2026-04-27

### Added

- 初始化 Git 仓库并推送到 GitHub 私有远端。
- 新增 [README.md](README.md)、[VERSION](VERSION)、[CHANGELOG.md](CHANGELOG.md) 和 [LICENSE](LICENSE)。
- 新增 [rob_crypto.py](rob_crypto.py)，独立实现 `EYPT` 的 `TEA-32` 加解密。
- 新增 [rob_safety.py](rob_safety.py)，提供官方动作库学习包络与安全审计能力。
- 新增 [dance_workflow.py](dance_workflow.py)，支持从编舞 JSON 生成 `.rob`、报告 JSON 和时间线 HTML。
- 新增 [编舞/159号自制舞蹈.json](编舞/159号自制舞蹈.json) 与对应报告、时间线产物。

### Changed

- 重构 [rob_compose.py](rob_compose.py)，从硬编码配方升级为 JSON 驱动编译入口。
- 整理工作区目录，将官方动作库统一归档到 [动作](动作) 目录。
- 完善文档体系，补充动作逆向说明、安全规范和编舞工作流说明。

### Verified

- `EYPT` 四个官方样本已完成独立解密 / 重加密逐字节校验。
- `动作/159号自制舞蹈.rob` 已通过独立安全审计，当前结果为 `violations=0`。
