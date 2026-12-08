# Tonybot Simulator 交接文档

## 0. 一句话现状（2026-12-08 已解决）

**根因已重新定位并彻底解决**：问题**不是**缺少主动平衡控制（真机 `.rob` 为纯开环播放），而是模拟器存在四项物理/运动学建模错误：

1. **ID1 / ID9 关节拓扑错误**：真机 16-DOF Tonybot 每条腿为 5-DOF 串联链（`hip_roll → hip_pitch → knee → ankle_pitch → ankle_roll`），`ID1` / `ID9` 是位于脚踝的 **踝侧摆轴（Z 轴）**，而非髋偏航（Y 轴）。跨全部 200 个官方动作统计，`ID1/ID5` 与 `ID9/ID13` 分别在 94.2%（2577/2736）和 97.3%（2385/2452）的帧中同向联动构成平行四边形侧移；`action-17` f1–f2 仅移动 ID1/ID9 将质心侧移到左脚上方（修正后 f4 静态稳定裕度 `+26.8 mm`）。
2. **舵机行程刻度错误**：LX-824HV / LX-16A 总线舵机 `0–1000` 对应真实 **`0°–240°`（`0.24°/unit`）**，而非 `180°`。
3. **小连杆电枢惯量缺失导致 Rapier PGS 求解塌陷**：原双轴过渡刚体惯量仅 `1.5e-6 kg·m²`（与躯干相差千倍），现加入 `1e-4 kg·m²` 折算齿轮箱电枢惯量并校准腿部 PD/限位。
4. **多轴非同步限速**：`applyMotorTargets` 改为多轴比例同步插补（按实机 `5.2 rad/s` 腿速 / `7.3 rad/s` 臂速对齐到达时间），避免大小行程关节不同步导致俯仰踢翻。

**验证结果**：在**纯开环 Rapier3D 物理**（`servoHold` 关闭、无外力）下，`17号大鹏展翅` 完整 30 帧（10.7 s）全程不倒，`maxTilt = 27.7°`，左脚单脚稳定站立 **`6.46 s`**（右脚离地最高 `15.8 cm`），结束平稳落回双脚（`endTilt = 3.8°`）；`pnpm test` **41/41 通过**，`pnpm typecheck` / `pnpm build:lib` / `pnpm build` 全部通过。

---

### 历史交接记录（修正前调查日志）

物理仿真工作台（`packages/tonybot-sim`）已搭起来、能跑，37→38 个测试全绿；当时「17号大鹏展翅」在模拟器里约 2.05 s 崩，曾怀疑缺少主动平衡控制。以下保留当时记录供参考。

仓库：`https://code.avorenq.com/admin/bot.git`（分支 main）
本地：`c:\Users\bobibobixuan\.t3\scratch\2026-12-07-home-agent-workspace-games-tonybot-04cad28e\bot`

---

## 1. 环境 / 启动

```bash
cd packages/tonybot-sim
pnpm install                  # 已装好，rapier3d-compat@0.21.0 / three@0.187 / vite@7 / vitest@3
pnpm dev --host 127.0.0.1      # http://127.0.0.1:5173
pnpm test                      # 38 passed
pnpm typecheck                 # clean
```

另一个旧版纯 FK 页面：`simulator/start-simulator.ps1` → `http://127.0.0.1:8123/simulator/`（无物理引擎，不要用它验证物理）。

工作台使用：顶部切 `Rapier3D 物理`，右侧「物理标定」Tab 里有「倒地自动断电」（测倒地动作要取消勾选）和新增的「伺服保持」开关。

---

## 2. 已完成且已提交的改动（8 个文件）

| 文件 | 改动 |
|---|---|
| `data/physics.json` | 整机质量 1.86→**1.5 kg**（按用户要求）；躯干 `comOffset` 从 `[0,0.23,-0.02]` 改为 `[0,0.285,-0.035]`（上抬到胸腔、后移）；16 关节阻尼统一 ×0.6（0.8–2.6 → 0.48–1.56） |
| `types.ts` | 新增 `ServoHoldConfig` 类型 + `PhysicsConfigPatch.servoHold` + `PhysicsConfig.servoHold` |
| `physics/rapierEngine.ts` | 新增可开关的伺服保持闭环：按躯干 pitch/roll 与质心 x/z 误差，每步重算踝/髋/髋侧摆的目标角修正（`servoHoldCorrection` + `applyMotorTargets`）；`JointRecord` 加 `motorTargetRad` 让遥测反映实际下发目标 |
| `render/tonybotScene.ts` | `mergeConfigPatch` 深合并 `servoHold` |
| `workbench/app.ts` | 物理标定面板加「伺服保持（通电平衡闭环）」开关 |
| `tests/config.test.ts` | 质量断言 1.86 → 1.5 |
| `tests/physics.test.ts` | CoM 断言 <0.18 → <0.21（实测 19.1 cm）；新增 servoHold 单元测试 |
| `README.md` | 质量/CoM 说明更新 |

**重要**：所有物理参数改动都是用户明确要求的；测试断言随之更新，`pnpm test` 38/38 通过。

---

## 3. 核心未解问题与证据链

### 3.1 现象

- 真机照片（用户提供的动作序列 1–29，编号 7/8/9/10 对应 frame 4–26）：真机在 f4 姿态**单脚站立约 7 秒**——支撑脚（机器人左腿）整只脚掌平贴桌面，右腿抬起弯膝悬空，躯干大幅侧倾、双臂展开配重。没有外力支撑。
- 模拟器：action-17 跑到 **f4（第 4 帧，1000 ms 帧）约 2.05 s 就倒**。f4 姿态下质心跑到 `z≈-0.247 m`、`l_foot x≈0.15 m`（腿被甩出），判定摔倒。

### 3.2 真机资料（已核对）

- 原始 `.rob` 文件 `17号大鹏展翅.rob`（ACT-40，7456 字节，30 帧）用项目解析器 `parseRobBuffer` 解析后，与 `data/official-actions/actions/action-17-17.json` **30 帧逐字节完全一致** → 动作数据无误。
- 真机舵机 LX-824HV：17 kg·cm @11.1V ≈ **1.67 N·m**，转速 0.2 s/60° ≈ 5.2 rad/s。
- 官方规格：整机约 1.8 kg（17DOF）/ 1.4 kg（16DOF 版）。用户实测要求按 **1.5 kg**。

### 3.3 已排除的因素（全部实测，勿重复）

| 假设 | 实验 | 结果 |
|---|---|---|
| 关节符号/方向映射错 | 翻转 `VISUAL_SIGN_BY_JOINT` 的 hip_pitch | 更糟（0.52 s 倒），当前映射正确；与 `simulator/js/robot-scene.js` 两表一致 |
| 关节层级错 | 对比 physics.json body 链 vs GLB node 层级 | 完全一致（yaw→roll→pitch→knee→ankle） |
| 力矩不够 | `maxForce` 10→20→40→80→160 | **完全无变化**（始终 2.05 s） |
| 刚度不够 | `stiffness` 15→50→100→300 | 关节误差能降，但整机仍倒 |
| 摩擦不够 | ground.friction 0.95→1.5→2.5→4 | 无变化 |
| 质心位置不对 | 扫 6 组 torso comOffset（y 0.2–0.3, z -0.05–0.2） | 当前 0.285/-0.035 已是最优；全部仍倒 |
| 帧时长用错 | 用 .rob 真实帧时长（400/500/200/700/1000/100 ms）替代固定 800 ms | 无变化 |
| 帧间跳变太猛 | 帧间线性插值 `interpolatePose` | 延到 2.92 s，仍倒 |
| 关节转速太快 | 限速 10→5→3→2 rad/s | 最多 2.12 s，仍倒 |
| 电机模型不对 | 弹簧 PD 换成软件闭环速度伺服（外环 P + `configureMotorVelocity`） | `r_hip_pitch` 误差从 -0.755→**-0.043 rad**（关节几乎完美跟随），**但整机仍 1.82 s 倒** → 证明关节跟随不是瓶颈 |
| 反推质量分布 | 坐标下降搜索 torso 质量/质心/腿重 5 参数共几十组 | 最佳 2.27 s（基线 2.05），无解 |

### 3.4 关键诊断数据

- **f4 关节角（semantic, deg）**：`r_hip_yaw=0 r_ankle=-37.6 r_knee=-7 r_hip_pitch=-31 r_hip_roll=4 l_elbow=-30.8 l_shoulder_roll=72.9 l_shoulder_pitch=20.2 l_hip_yaw=10.1 l_ankle=-20.2 l_knee=35.3 l_hip_pitch=2 l_hip_roll=0 r_elbow=29.2 r_shoulder_roll=76 r_shoulder_pitch=20.2`
- **重力下 f4 关节跟踪误差**：`r_hip_pitch` 目标 +0.540 / 实际 -0.214（误差 -0.755 rad）是最大项；换速度伺服后误差 -0.043 但整机仍倒。
- **无重力时**：f4 脚位置正常（l_foot x=-0.016），说明运动学映射对；有重力才被甩出（l_foot x=+0.146）。
- **f3→f4 是崩溃点**：f3 时双脚着地、质心 z=-0.039、margin +32 mm；f4 开始质心从 z=-0.022 → -0.049（0.25 s）→ -0.129（0.5 s，出界）。
- **反推结论**：f4 姿态质心偏离支撑面约 20 cm，整机 1.5 kg、身高 38 cm、脚宽 8 cm——**无论怎么分配质量，静态质心都不可能进单脚支撑面**。真机靠的是**主动平衡控制**（舵机实时对抗倾倒力矩，类似人单脚站时脚踝微调），不是静态平衡。

---

## 4. 已实现的 servoHold 闭环（现状）

- 默认 **关闭**，不影响任何现有动作/测试。
- 输入：躯干 pitch/roll 误差 + 质心 x/z 误差；输出：叠加到踝/髋/髋侧摆目标角的修正（带限幅、每步重算不累积）。
- 实测效果：把 action-17 倒下时间 2.05 s → 约 **3.5 s**，但救不回来。
- 侧向（roll/comX）反馈加了但默认增益为 0，未调出有效值。
- UI 开关已在物理标定面板。

代码位置：`rapierEngine.ts` 的 `servoHoldCorrection()` / `applyMotorTargets()`，`types.ts` 的 `ServoHoldConfig`。

---

## 5. 建议下一步（给接手人）

**目标**：让 f4 及类似单脚姿态在模拟器里站住。

**方向**：实现真正的**主动平衡控制器**（倒立摆/LQR 风格），而不是继续调物理参数。要点：

1. 状态量：躯干 pitch/roll 及其角速度、CoM 相对支撑脚的偏移、支撑脚接地状态。
2. 控制量：踝 pitch、髋 pitch、髋 roll、手臂配重的目标角修正。
3. 真机是多舵机协同闭环 + 可能上位机有实时平衡算法；需要确认真机控制架构（是否跑 LQR / 姿态 PID）。
4. 实现位置建议：在 `TonybotPhysicsEngine` 里复用 `servoHoldCorrection` 的框架，扩展成完整状态反馈；可用 `getJointLocalQuaternions()` / `getBodyTransforms()` 取状态。
5. 验证标准：action-17 全 30 帧（10.7 s）不倒；同时保持现有 38 个测试全绿。
6. 参考：@inverted pendulum / ankle-hip strategy / ZMP 控制。

**如果证实真机也没有主动平衡**（比如真机其实靠脚掌特殊结构或有人扶），则应回到物理模型核对：脚掌接触模型、质量分布、关节摩擦阻尼的真实值——但需要真机的实测数据（各部件重量、IMU 姿态读数）。

---

## 6. 需要向用户/真机确认的问题（若继续）

1. 真机跑这个动作时，主控是否运行实时平衡算法？（若是，需要算法细节或至少 IMU 读数）
2. 真机单脚站立那 7 秒的躯干 pitch/roll 实际角度是多少度？
3. 真机各主要部件（躯干/大腿/小腿/脚/手臂）的实际重量？或整机质心三维坐标？

---

## 7. 交接状态

- 分支 main，所有改动已提交并推送到 `code.avorenq.com/admin/bot.git`。
- `pnpm test` 38/38 通过，`pnpm typecheck` 通过，无临时诊断文件残留。
- 未提交/未推送的内容：无。
