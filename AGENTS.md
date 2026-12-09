# Tonybot Unified Monorepo — Agent 协作规范

本文件是 Tonybot 统一单仓的长期协作规则。**本文件是唯一版本**，取代早期「Tonybot Action Simulator」与「Unified Monorepo Guide」两段并存造成的任何旧表述；如与陈旧文档冲突，以本文件与当前源码为准。

> 严格禁止向本仓库提交 `node_modules/`、`dist/`、`dist-demo/`、`release/`、`target/`、`*.exe`、`*.apk`、`*.zip` 或临时日志。

---

## 1. 项目定位与职责边界

本仓库是 **Tonybot 统一单仓**，围绕 Hiwonder Tonybot 16-DOF 人形机器人。产品已收口为 **1 个统一旗舰桌面端 + 1 个可嵌入物理引擎库 + 离线动作研发底座 + 2 个前代历史版**：

| 定位 | 子系统 | 职责 | 关键入口 |
|---|---|---|---|
| 可嵌入物理仿真引擎库 | `packages/tonybot-sim/`（`@avorenq/tonybot-sim`） | 240 Hz Rapier3D 自由刚体物理、非相邻肢体自碰撞阻挡 + 3D OBB SAT 穿模检测、CoM/支撑面分析、`.rob` 解析与时间轴、框架无关 Three.js 场景与浏览器工作台；既可独立作为工作台与无头压测引擎，也作为 `apps/studio/` 的 3D 物理仿真内核 | `src/index.ts`、`src/workbench/app.ts`、`data/physics.json` |
| **唯一统一旗舰桌面端** | `apps/studio/`（Hiwonder Studio v0.2.0） | Tauri 2 + React 19 + Tailwind + Rust `hiwonder-core` / `hiwonder-cli`；USB 串口（ESP32）/ USB-HID（MM32F103）双链路与 `scripts/preflight.py` 零依赖预检；**已完整收编多机群控**（UDP 9027/9025 群控/编排 + 新一代 TCP 9028 实时姿态群控 + 3 份 SQLite 动作库），并**已正式接入 `@avorenq/tonybot-sim` 240 Hz Rapier3D 物理引擎**（`TonybotSim3DViewport.tsx` 嵌入 `ActionStudioView.tsx`，3D 物理 / 3D FK / 2D 骨骼一键切换、实时穿模红框告警、CoM 裕度 HUD、地板模式自动识别） | `apps/studio/docs/technical_spec_v0.2.0.md` |
| 前代历史版①（已收编） | `apps/group-control/`（GroupControl Studio v1.5.1） | 前代独立纯 UDP 群控端；核心协议与 SQLite 动作库已被 Studio 吸收，不再与 Studio 并列为平级新主线，本目录作为轻量独立稳定版 / 历史对照保留 | `apps/group-control/docs/architecture-and-protocol.md` |
| 离线动作研发底座 | `.agents/skills/tonybot-action-dev/` + `custom-actions/` + `tools/python/` + `data/official-actions/` | 原创动作从零研发闭环（`pose-kit.mjs` 参数化合成、`sim-action.mjs` 240 Hz 验证与 6 工况 Sim-to-Real 压测）、8 个原创 `.rob` 制品、ACT-40/EYPT 编解码与 `rob_safety.py` 硬件包络审计 | `SKILL.md`、`custom-actions/README.md` |

**前代历史版②**：`simulator/` 为旧版纯 FK 预览器，仅保留历史参考，**不用于物理验证**。

**支撑与归档目录**：`data/official-actions/`（200 官方动作 JSON 数据库）、`simulator/`（旧版纯 FK 预览页，保留历史参考，**不用于物理验证**）、`knowledge/`（权威文档中心）、`python-toolkit/`、`wondercode-toolkit/`（保留不动）、`legacy/`（去重归档）。不要把本项目误判为普通 Web、Java、Gradle 或 Minecraft 模组项目。

---

## 2. 权威文档必读地图

进入项目后按下列索引建立上下文；**`knowledge/` 是权威知识中心**，根 README 是门户：

- 门户：[README.md](README.md) — 全仓架构、文档导航总表、原创动作库、快速开始。
- 文档中心：[knowledge/README.md](knowledge/README.md)（当前经 `knowledge/docs/README.md` 维护）— 白皮书实时索引。
- 核心白皮书 **01–19**（`knowledge/docs/`）：
  - `01-项目总览.md`、`02-动作文件与逆向.md`、`03-安全模型与约束.md`、`04-编舞规范与工作流.md`、`05-设备控制算法.md`、`06-验证与发布.md`；
  - `07-动作库目录.md`（**官方动作库完整索引，编舞选段第一参考**）、`08-编舞标准化工作流.md`、`09-Python开发指南.md`（**Python API 参考**）、`10-队列安全动作分组.md`（多机并排禁用动作）；
  - `11-Motion-Studio架构规划.md`、`12-motion-json格式规范.md`、`13-3D动作预览器规范.md`、`14-servo-layout.md`；
  - `15-物理建模与仿真架构.md`（**物理根因、240 Hz 引擎推导与 Sim-to-Real 证据链**）及 `16`–`19` 号本轮统一单仓新增的仿真工作台 / 原创动作 / 上位机 / 群控白皮书（以 `knowledge/README.md` 实时索引为准）。
- 各模块 `docs/`：`packages/tonybot-sim/docs/workbench-and-api.md`（工作台操作手册 + 库 API + `physics.json` Schema + 38 对自碰撞清单）、`apps/studio/docs/technical_spec_v0.2.0.md`、`apps/studio/docs/cli-and-troubleshooting.md`、`apps/group-control/docs/architecture-and-protocol.md`、`custom-actions/README.md`、`wondercode-toolkit/README.md`。
- 交接状态：[HANDOFF.md](HANDOFF.md) — 当前版本、已验证基线与待真机核验项。
- 历史入口：`knowledge/` 根下原有专题文档、`data/official-actions/schema.md`、`simulator/README.md`，仅作详细补充。

---

## 3. 已确认的硬件 / 逆向 / 物理不变量

以下结论已从逆向分析与当前源码双向核验，**不得在未经新证据的情况下推翻**：

1. **容器**：`.rob` 外层为 `ACT-40`，结构为 `16 B 文件头 + frameCount × 248 B 帧区`；帧前 8 B 为帧头（u16 duration），16 个有效动作通道各占 3 个 u16 槽位，后 24 槽为 filler；小端解析。
2. **加密**：`EYPT` 使用标准 `TEA-32`，正确密钥为 `ENCRYPT_ARRAY = [0x00003d09, 0x00000017, 0x00001ccd, 0x3b7b8488]`（见 `tools/python/rob_crypto.py` 与 `packages/tonybot-sim/src/robParser.ts`）；仅加密 `data[16:]`，文件头不参与 TEA；4 个官方 `EYPT` 样本必须能解密再重加密且逐字节一致。
3. **关节拓扑**：真机每条腿为 5-DOF 串联链 `hip_roll → hip_pitch → knee → ankle_pitch → ankle_roll`；**ID1 / ID9 是踝侧摆（Z 轴）**，不是髋偏航（Y 轴）。`glbRig.ts` 在加载时对旧 GLB 的 `hip_yaw → ankle_roll` 做运行时重挂，FK 与物理模型均以此为准。
4. **舵机**：LX-824HV / LX-16A 总线舵机原始计数 `0–1000` 对应真实行程 **`0°–240°`（0.24°/unit）**，不是 180°；腿速 5.2 rad/s、臂速 7.3 rad/s，多轴同步比例插补。
5. **物理模型**：`simulator/assets/tonybot_rigged.glb` 是模型单一事实源，**禁止移动、复制或替换后不重新生成 `data/physics.json`**；17 刚体（15 视觉 + 2 `ankle_carrier`）、16 转动副、固定步长 `1/240 s`（60 fps × 4 子步）、整机标定约 `1.5 kg`；`comOffset` 与碰撞 AABB 分离；`maxForce` 为仿真安全裕度而非实机力矩额定值。
6. **跌倒与断电**：`maxTiltDeg = 48`、`minTorsoHeightMeters = 0.14`，`cutMotorsOnFall` 默认 `true`；地板/陀螺动作需显式关闭。
7. **头部/颈部非承重红线（实机损伤已证实）**：躯干顶部 `y ∈ [0.315, 0.380] m` 的 2-DOF 头部/颈部转动马达属于非承重云台舵机。2026-12 实体 Tonybot 测试 `custom-actions/原创-前滚翻.rob` 确认动作可完成但对机体伤害极大，**已造成头部/颈部转动马达损坏**；严禁将倒立滚翻/头顶承重动作下发至带头实机。

---

## 4. 动作研发与安全规则

**两条路线，不得混用验收口径：**

1. **复用官方帧（默认保守策略）**：优先从 `data/official-actions/` 检索、裁剪、重复、拼接官方动作段；不默认手写全新舵机轨迹；如确需自定义帧，所有字段必须落在官方样本包络内；输出 `.rob` 前必须运行安全审计。
2. **从零原创合成（`tonybot-action-dev` 六步闭环）**：`pose-kit.mjs` 参数化合成（`HARDWARE_ENVELOPE` 实机铝架包络、`shiftWeightToFoot` / `singleLegPose` / `squatAndLean` / `mirrorPose` / `appendTransition`）→ `sim-action.mjs` 逐帧 `--trace` 诊断 → `--strict-hardware --sim2real` 6 工况压测 → 编译 ACT-40 `.rob` → 零穿模硬门禁 + `rob_safety.py` 复检 → 工作台可视化与实机对照诊断 → 交付清单。详见 `SKILL.md` 与 `custom-actions/README.md`。

**三门禁（缺一不可）**：

- **零穿模**：`sim-action.mjs` 默认以 3D OBB SAT 逐帧检测全部非相邻肢体，物理引擎同时开启真实碰撞阻挡；任何 `> 4.0 mm`（默认 `--max-clip 4.0`）穿透直接 `[FAIL]`，严禁跳过。
- **零头颈倒立承重冲击**：`rapierEngine.ts` + `sim-action.mjs` 默认监测头顶 5 点离地高度与倒立冲击，任何 `headHazard = critical`（倒立 `≥ 135°` 且头顶 `≤ 4.5 cm`，或头顶高速触地冲击）直接 `[FAIL]`（`--allow-head-impact` 仅限拆头+厚软垫实验）；Studio 3D 顶栏同步触发「头颈极危」红标告警。
- **`rob_safety.py` / `hiwonder-core` 审计**：硬件包络 0 越界、0 帧间超速、0 `HEAD_NECK_INVERSION_HAZARD` 高危滚翻拦截、帧数 `≤ 510`、每帧 `duration ≥ 80 ms`，输出 `violations = 0`。原创体操/地板动作触发旧 `semantic` 或 `GROUND_RECOVERY_CHASSIS_IMPACT` 提示须在报告中如实注明。

仿真与域随机化通过 **不等于真机免护持认证**；首次上真机按 `custom-actions/README.md` 的安全清单执行。

---

## 5. 全仓库验证规则

修改哪一层，跑哪一层的测试；跨层改动全部跑。

```powershell
# packages/tonybot-sim：45 项（config 11 / fkGroundAlign 4 / physics 21 / stability 9）
cd packages/tonybot-sim; pnpm test; pnpm typecheck; pnpm build:lib; pnpm build

# apps/studio：hiwonder-core 19 项单测（通信协议 / HID / UART / TEA-32 / 群控 UDP+TCP）
cargo test --manifest-path apps/studio/src-tauri/crates/hiwonder-core/Cargo.toml
# apps/studio：集成 @avorenq/tonybot-sim 的前端校验（tsc --noEmit + Vite 生产构建，自动打包 tonybot_rigged.glb）
cd apps/studio && npm run check && npm run build

# tools/python：语法检查 + 4 个 EYPT 样本往返 + 安全审计
cd tools/python
uv run python -m py_compile rob_reverse.py rob_crypto.py rob_compose.py rob_safety.py dance_workflow.py main.py
uv run python -c "import pathlib, rob_crypto; root=pathlib.Path('../../python-toolkit/动作'); files=[p for p in root.glob('*.rob') if p.read_bytes()[8:12]==b'EYPT']; failed=[p.name for p in files if rob_crypto.encrypt_action_bytes(rob_crypto.decrypt_action_bytes(p.read_bytes())) != p.read_bytes()]; print('eypt_files=', len(files)); print('failed=', failed); raise SystemExit(0 if len(files)==4 and not failed else 1)"
uv run python rob_safety.py "../../python-toolkit/动作/159号自制舞蹈.rob"

# 原创动作：硬件包络 + 零穿模 + 6 工况 Sim-to-Real
node .agents/skills/tonybot-action-dev/scripts/sim-action.mjs custom-actions/原创-机械街舞.rob --strict-hardware --sim2real
node .agents/skills/tonybot-action-dev/scripts/sim-action.mjs custom-actions/原创-前滚翻.rob --floor --strict-hardware --loops 2 --trace
```

合格标准：语法/类型/构建通过；`EYPT` 样本往返无差异；安全审计 `violations = 0`；原创动作零穿模且硬件包络零越界。**本地通过不等于真机通过**，明确区分「已实现 / 已验证 / 部分验证 / 未验证 / 外部阻塞」。

---

## 6. 版本与日志规则

任何功能、文档、资源或规则更新，必须同步维护版本记录：

1. 更新根 `VERSION`（当前 `0.9.0`）；
2. 更新根 `CHANGELOG.md`；
3. 在 `changelog/` 下新增对应版本条目，保持与 `CHANGELOG.md` 章节 100% 同步。

版本默认按 patch 递增；较大功能更新升 minor；major 只在用户明确要求时提升。未发布的纯文档变更可记 `Unreleased`，不得伪造上线版本。

---

## 7. Windows 环境规则

1. 默认优先 PowerShell 7（`pwsh`），中文输出更稳定；明确不可用时才退回其他 shell。
2. 读取/写入中文 UTF-8 的 JSON、Markdown、语言文件必须显式指定 UTF-8；禁止 ANSI 方式读写。
3. 终端中文文件名可能显示乱码，但实际文件名仍是 UTF-8。
4. 飞牛同步目录中的新文件可能带自定义 NTFS `reparse` 标签，导致 Gradle/生成器报 `not a regular file`；在同步目录外、**同一磁盘**的普通临时目录生成完整文件后精确替换目标，不要在同步目录内部创建临时替换文件。
5. 编辑后如怀疑文件属性异常，用 `[System.IO.File]::ReadAllBytes` + `WriteAllBytes` 原地重写正式路径；`apply_patch` 不要在同一补丁内对同一路径同时 Delete 和 Add。
6. 二维数组避免 `@($x + 1, $y)`，使用 `@(($x + 1), $y)`；反射调用含数组参数的 .NET 方法时留意 PSObject 装箱。

---

## 8. Git 工作区规则

1. 仓库可能存在用户已有未提交改动，不要回滚无关文件。
2. 禁止 `git reset --hard`、`git checkout --` 等破坏性命令，除非用户明确要求。
3. 修改前后用 `git status --short` 识别自己负责的文件范围。
4. 不要把临时验证产物留在 `data/official-actions/actions/` 目录。
5. 合并冲突优先解决而非丢弃；遇到陌生文件/分支/锁文件先调查再处理。

---

## 9. 预览器与安全审计分离原则

1. `simulator/index.html` 是纯 FK 骨骼姿态预览器，定位「Tonybot 3D 动作预览器 / Motion Viewer」。
2. 预览器**不得**输出安全审计、平衡结论、COM 结论或支撑面结论；`packages/tonybot-sim` 工作台的 CoM/稳定裕度属于**仿真参考**，同样不是实机安全认证。
3. 预览器中的「帧跳变提示」仅列出舵机值突变（ID + 变化量），不得附带安全判断语句。
4. 真正的安全审计始终由 `tools/python/rob_safety.py` 负责；规范文档见 `knowledge/docs/13-3D动作预览器规范.md`。

---

## 10. 代码风格规则

1. Python 脚本尽量只依赖标准库；常量置于文件顶部，复用已有格式常量（帧长、槽位数、TEA 参数）。
2. 二进制解析明确小端规则，不引入隐式平台端序；新增错误信息直接指出文件、帧、槽位或字段。
3. TypeScript 保持 DOM-free 核心库与渲染层分离；SI 单位贯穿物理与稳定性计算。
4. 文档用中文说明工程结论，用可复现命令块给出验证步骤；引用源码一律带路径与行号。
