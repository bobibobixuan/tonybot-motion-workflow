---
name: tonybot-action-dev
description: >-
  Use this skill whenever designing, composing, modifying, debugging, or verifying
  new Tonybot .rob actions (standing, dancing, kicking, walking, squats, floor push-ups/sit-ups)
  using the calibrated Rapier3D physics simulator in packages/tonybot-sim and the
  ACT-40 / rob_safety.py toolchain.
---

# Tonybot 物理驱动新动作开发技能

基于 `packages/tonybot-sim`（已按真机 1.50 kg 实机配重、240° 行程与 5-DOF 腿部链标定的 Rapier3D 物理仿真引擎）与 `tools/python/rob_safety.py` 安全审计工具链，闭环设计、仿真调优、编译并验收全新 Tonybot `.rob` 动作。

> **重要边界**：Rapier3D 仿真通过代表在标定刚体动力学模型下可完成且不倒，**不等同于真机上板安全认证**。真机首次运行仍须低速/保护观察。

---

## 标准六步工作流

### 1. 动作定界与官方库检索
1. 明确动作类型：
   - **`upright`**（站立、招手、鞠躬、下蹲、踢腿、侧滑、舞蹈、行走）：全程不触发 `fallen`（躯干倾角 `< 48°` 且高度 `>= 14 cm`），结束时双脚稳立（`endTilt < 8°`）。
   - **`floor`**（俯卧撑、仰卧起坐、倒地起身等主动趴/躺地动作）：仿真启用 `--floor`（关闭 `cutMotorsOnFall`），验证目标姿态达成（如俯卧撑起伏、仰卧起坐卷腹）且最终平稳站回双脚。
2. 优先检索 `data/official-actions/index.json` 与 `data/official-actions/actions/*.json`：
   - 遵循仓库 `AGENTS.md` 保守复用原则：能复用/拼接/微调官方已验证关键帧时，先抽取官方帧再叠加自定义修改。
   - 不要把临时产物写入 `data/official-actions/actions/`。

### 2. 运动学编排（查阅参考表）
在编写或修改 16 通道姿态前，先按需阅读 [16-DOF 舵机与运动学参考](./references/kinematics-and-servos.md)，牢记 5 条硬约束：
1. **`.rob` 帧时长语义**：第 `i` 帧的 `(duration, pose)` 表示「从 `frames[i-1].pose` 用 `duration` ms 线性过渡到 `frames[i].pose`」。停顿帧（如连续两帧同姿态）时长只作用于停顿，下一帧大动作必须单独给足 `duration`（一般 `400–900 ms`，严禁 `< 80 ms`）。
2. **舵机速度包络**：LX-824HV 腿部 `≤ 5.2 rad/s`（约 `1.24 counts/ms`），手臂 `≤ 7.3 rad/s`（约 `1.74 counts/ms`）。单帧最大跳变 `Δraw` 应满足 `duration >= Δraw / 1.0` ms（留出带载裕量）。
3. **单脚动作必先侧移重心**：抬右脚前必须先用左/右踝侧摆（`ID1`、`ID9`）与髋侧摆（`ID5`、`ID13`）同号平行四边形联动，把 CoM 移入支撑脚脚掌内（稳定裕度 `> +10 mm`），再抬起摆动腿。
4. **双脚平贴地闭链**：站立/深蹲/鞠躬时保持脚掌水平，近似满足 `Δθ_hip_pitch + Δθ_knee + Δθ_ankle ≈ 0`（以各自 `visualSign` 计）。
5. **首尾归位**：第 0 帧与末帧应回到 `STAND_POSE`（`[500, 387, 500, 593, 500, 575, 800, 724, 500, 612, 500, 406, 500, 425, 200, 275]`，`duration: 400–600 ms`），总帧数 `≤ 510`。

### 3. 编写动作 Spec JSON
在临时目录或目标输出目录创建 JSON 草案（格式与官方动作兼容）：

```json
{
  "name": "自定义动作名",
  "mode": "upright",
  "frames": [
    { "duration": 500, "pose": [500, 387, 500, 593, 500, 575, 800, 724, 500, 612, 500, 406, 500, 425, 200, 275] },
    { "duration": 600, "pose": [500, 387, 500, 593, 500, 950, 640, 120, 500, 612, 500, 406, 500, 425, 200, 275] },
    { "duration": 600, "pose": [500, 387, 500, 593, 500, 575, 800, 724, 500, 612, 500, 406, 500, 425, 200, 275] }
  ]
}
```

### 4. Headless Rapier3D 物理仿真验证与迭代
运行技能内置的验证与编译脚本 [sim-action.mjs](./scripts/sim-action.mjs)（在仓库根目录 `bot/` 下执行）：

```powershell
# 站立类动作：验证并编译为 .rob
node .agents/skills/tonybot-action-dev/scripts/sim-action.mjs path/to/action.json --out path/to/output.rob

# 倒地/地面类动作（俯卧撑、仰卧起坐、倒地起身）
node .agents/skills/tonybot-action-dev/scripts/sim-action.mjs path/to/action.json --floor --out path/to/output.rob

# 直接复检已有 .rob 文件并输出逐帧遥测
node .agents/skills/tonybot-action-dev/scripts/sim-action.mjs path/to/existing.rob --trace
```

**物理闭环调优指南（若仿真 FAIL）**：
- **前倾/后仰摔倒**：检查 `comZ` 与支撑边界；前倾过多则略减 `hip_pitch` 前倾、加长过渡时间或双臂后摆配重；后仰则反之。
- **侧倾摔倒（单脚抬腿失败）**：增大支撑侧 `ID1/ID9` + `ID5/ID13` 侧移量，先插入一帧 `400–600 ms` 的纯重心侧移预备帧，再抬另一条腿；同时用异侧手臂外展（`ID7/ID15`）做配重。
- **起身弹飞/后翻**：检查是否存在短时长帧（`< 250 ms`）承接大角度变化；将起身帧拆分并拉长到 `700–900 ms`。
- **追踪误差过大（`maxJointError > 25°`）**：说明该帧要求角速度超限或撞到 `limitsRad` 机械限位，拉长该帧 `duration` 或收缩通道幅值。

### 5. 官方安全包络审计
对生成的 `.rob` 执行仓库权威安全审计（`AGENTS.md` 必选门禁）：

```powershell
cd tools/python
uv run python rob_safety.py "<输出.rob的绝对路径>"
```

- 常规站立/舞蹈/武术动作须达到 `violations=0`（若出现超包络告警，按提示收紧通道幅值、插过渡帧或延长时长后重新执行步骤 4 & 5）。
- 地面特殊动作若因大幅俯躺触发某些站立语义告警，须在交付说明中逐条标注原因与物理仿真结果。

### 6. 工作台可视化复核与交付
1. 将生成的 `.rob` 直接拖入 `packages/tonybot-sim` 工作台（`pnpm dev --host 127.0.0.1 --port 15173`，切 **Rapier3D** 模式），开启「实时参数面板」与「动态重心轨迹」观察动作流畅度与姿态美感。
2. 最终交付时同时报告：
   - 输出 `.rob` 文件路径、总帧数、总时长
   - Headless Rapier3D 关键指标（`maxTiltDeg`、`endTiltDeg`、`minMarginMm`、`maxJointError`、落地双脚状态）
   - `rob_safety.py` 审计结果
   - 明确区分「仿真已验证」与「真机未验证」。
