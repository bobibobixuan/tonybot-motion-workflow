# Tonybot 统一单仓交接文档

**当前工作区版本 `v0.11.2`（2026-12-09）**

阵列场景与群控预览的操作入口见 [Hiwonder Studio README](apps/studio/README.md#阵列场景与真机节目)。[0.11.1](changelog/0.11.1.md) 修复高 DPI 取景，支持右键平移和宽幅预演，更新舞台布景。[0.11.0](changelog/0.11.0.md) 保留初版与模拟桌面接口的验证记录。以下段落保留 v0.9.0 统一单仓的基线。

Windows x64 NSIS 安装包位于 `apps/studio/release/Hiwonder Studio_0.11.2_x64-setup.exe`，大小 8,432,546 字节，SHA-256 为 `825b4df61f089623aef2fd7cd22a3f03850175c7c6583d6950cb9d4646a09e44`。安装包未签名。已解包核对 308 个资源文件，并从解包目录启动桌面端，验证《科目三》65 帧能通过文件选择器导入，101 个内置动作和 11 个原创动作均可解析。安装向导和实体机群仍待验收。

本文件只记录**当前**交接状态与待核验项。详细物理推导、失败实验与证据链见权威白皮书
[knowledge/docs/15-物理建模与仿真架构.md](knowledge/docs/15-物理建模与仿真架构.md)；
版本历史见 [CHANGELOG.md](CHANGELOG.md) 与 [changelog/](changelog/)。

---

## 1. 一句话现状

仓库已统一为 `v0.9.0` 单仓：**1 个统一旗舰桌面端 Hiwonder Studio（已完整收编多机群控 + 接入 `@avorenq/tonybot-sim` 240 Hz 3D 物理）+ 1 个可嵌入物理引擎库 `@avorenq/tonybot-sim`（独立工作台 / 无头压测）+ 离线动作研发底座 + 2 个前代历史版（`apps/group-control`、`simulator`）**；
`packages/tonybot-sim` 45/45 测试通过，`hiwonder-core` Windows 下 19/19 单测通过且 `hiwonder-cli` 编译通过，
8 个原创 `.rob` 全部零穿模、`rob_safety.py violations = 0`。**仿真已验证，真机仍待实测**（见第 5 节）。

---

## 2. 已解决的四项物理建模根因（摘要）

早期「17 号大鹏展翅约 2 s 崩溃」并非缺少主动平衡控制（真机 `.rob` 为纯开环播放），而是四个建模错误：

1. **ID1 / ID9 关节拓扑错误**：真机每条腿为 5-DOF 串联链 `hip_roll → hip_pitch → knee → ankle_pitch → ankle_roll`，ID1/ID9 是**踝侧摆（Z 轴）**而非髋偏航（Y 轴）。`glbRig.ts` 已在加载时对旧 GLB 做 `hip_yaw → ankle_roll` 运行时重挂；跨 200 个官方动作统计，ID1/ID5 与 ID9/ID13 分别在 94.2% / 97.3% 的帧中同向联动。
2. **舵机行程刻度错误**：LX-824HV / LX-16A 的 `0–1000` 对应真实 **`0°–240°`（0.24°/unit）**，不是 180°。
3. **小连杆电枢惯量缺失导致 Rapier PGS 求解塌陷**：双轴过渡刚体加入 `1e-4 kg·m²` 折算齿轮箱电枢惯量，并校准腿部 PD/限位。
4. **多轴非同步限速**：`applyMotorTargets` 改为多轴比例同步插补（腿 `5.2 rad/s`、臂 `7.3 rad/s`），避免大小行程关节不同步导致俯仰踢翻。

**验证结果**：纯开环 Rapier3D（`servoHold` 关闭、无外力）下，`17号大鹏展翅` 完整 30 帧（10.7 s）
全程不倒，左脚单脚稳定站立约 **6.46 s**（右脚离地最高 `15.8 cm`），结束平稳落回双脚。

---

## 3. 各子系统验证基线

| 子系统 | 基线 | 验证命令 |
|---|---|---|
| `packages/tonybot-sim` | **45/45**：config 11 / fkGroundAlign 4 / physics 21 / stability 9；`pnpm typecheck`、`pnpm build:lib`、`pnpm build` 通过 | `cd packages/tonybot-sim && pnpm test && pnpm typecheck && pnpm build:lib && pnpm build` |
| `apps/studio` `hiwonder-core` | **19/19** 通信协议 / HID / UART / TEA-32 / 群控 UDP+TCP 单测通过（Windows）；`hiwonder-cli` 编译通过 | `cargo test --manifest-path apps/studio/src-tauri/crates/hiwonder-core/Cargo.toml` |
| `apps/studio` 前端集成 3D 物理 | `npm run check`（`tsc --noEmit`）与 `npm run build`（Vite 生产构建）0 错通过；`tonybot_rigged.glb`（3,606,460 B）自动打包至 `dist/tonybot-assets/tonybot_rigged.glb` | `cd apps/studio && npm run check && npm run build` |
| `tools/python` | 4 个官方 `EYPT` 样本往返逐字节一致；`rob_safety.py` 审计 `violations = 0` | 见 [AGENTS.md](AGENTS.md) 第 5 节 |
| 原创动作（8 个） | 全部零穿模、硬件包络零越界；`原创-机械街舞` 等 6 个 6/6 Sim-to-Real 全绿，`高难-芭蕾侧踢高举` 5/6；地板/滚翻类以 `--floor --loops 2` 连滚验证 | `node .agents/skills/tonybot-action-dev/scripts/sim-action.mjs custom-actions/原创-机械街舞.rob --strict-hardware --sim2real` |
| 工作台 | Vite 默认 `http://localhost:5173`；支持 `.rob` 拖入、FK/physics 热切与实时穿模告警 | `cd packages/tonybot-sim && pnpm dev` |

8 个原创动作的完整档案（帧数、时长、穿模深度、单脚时长、Sim-to-Real 成绩）见 [custom-actions/README.md](custom-actions/README.md)。

---

## 4. v0.9.0 本次接入与实测（2026-12-09）

- **Studio 接入 3D 物理引擎**：新增 `apps/studio/src/components/TonybotSim3DViewport.tsx` 并嵌入 `ActionStudioView.tsx`，支持「3D 物理 (240Hz) / 3D FK / 2D 骨骼」一键切换、实时穿模红框告警、CoM 裕度 HUD、地板模式自动识别；Vite 开发映射与构建期自动拷贝 `simulator/assets/tonybot_rigged.glb`（3,606,460 B）至 `dist/tonybot-assets/tonybot_rigged.glb`。同步把 `ActionStudioView` 舵机角度读数由 180° 修正为真实 240°，`App.tsx` 徽章更新为 `v0.2.0`。`apps/group-control`（GroupControl Studio v1.5.1）随之明确为前代独立纯 UDP 群控版本，核心协议与 SQLite 动作库已被 Studio 吸收。
- **修复 `hiwonder-core` Windows 构建阻塞**：`Cargo.toml` 补全 `[target.'cfg(target_os = "windows")'.dependencies] hidapi`（`windows-native`），`fleet_udp.rs` 补齐 `SCAN_TIMEOUT_MS_DEFAULT = 1200`、`DISPATCH_COPIES_DEFAULT = 3`；Windows 下 `cargo test` **19/19 全绿**，`hiwonder-cli` 编译通过。
- **本机全绿实测**：`packages/tonybot-sim` 的 `pnpm typecheck` / `pnpm test`（45/45）/ `pnpm build:lib` / `pnpm build` 全部通过；`sim-action.mjs custom-actions/原创-机械街舞.rob --strict-hardware` `[PASS]`（`selfCollision=0mm`、`hwOk=true`、`endTilt=0.6°`）；`apps/studio` 的 `npm run check` 与 `npm run build` 0 错通过。以上均为本机 Windows 2026-12-09 实测结果，**不等于真机通过**。

---

## 5. 待真机核验项

> 仿真与域随机化通过**不等同于真机安全认证**。以下项目按优先级排列，首次实测必须全程人工轻扶、低速、平整高摩擦地面。

1. **单脚平衡类**（`高难-深度燕式展翼`、`高难-单脚直腿前踢定格`）：真机躯干/电池/双臂质心是否比标定模型更靠前或更重；若前栽，记录倾角并反哺 `torso.comOffset`。
2. **侧踢类**（`高难-芭蕾侧踢高举`，仿真 5/6）：真机髋侧摆 ID5/ID13 是否存在空程背隙、脚掌宽度/踝侧摆刚度是否低于模型；侧向护持必备。
3. **深蹲类**（`高难-单脚深蹲起`）：蹲底 LX-824HV 满载扭矩/电压是否低于仿真 `maxForce` 标定。
4. **地板/滚翻类**（`原创-前滚翻`、`原创-地板陀螺街舞`）：实地面摩擦与旋转角动量一致性；清理头顶与前方硬物，护持者位于侧后方。
5. **通用**：电池电压 `> 11.8 V`；记录实机倾角/漂移/失败帧，作为 Sim-to-Real 误差证据。

详细对照诊断规则见 [custom-actions/README.md](custom-actions/README.md) 第 4 节与第 6 节。

---

## 6. 文档与入口

- 总门户与架构图：[README.md](README.md)
- Agent 协作规范：[AGENTS.md](AGENTS.md)
- 工作台操作手册与库 API：[packages/tonybot-sim/docs/workbench-and-api.md](packages/tonybot-sim/docs/workbench-and-api.md)
- 物理根因与推导（权威）：[knowledge/docs/15-物理建模与仿真架构.md](knowledge/docs/15-物理建模与仿真架构.md)
- 知识中心总索引：[knowledge/README.md](knowledge/README.md)
