---
name: tonybot-action-dev
description: >-
  Use this skill whenever designing, synthesizing, optimizing, or verifying
  brand-new original Tonybot .rob actions from scratch (or modifying existing ones)
  using kinematic synthesis (pose-kit.mjs) and closed-loop Rapier3D physics
  simulation (sim-action.mjs) in packages/tonybot-sim.
---

# Tonybot 全新原创动作物理研发技能

基于 `packages/tonybot-sim` 已标定的 **240 Hz Rapier3D 物理引擎**（1.500 kg 实机配重、240° LX-824HV 行程、5-DOF 踝侧摆腿链、真实接触摩擦）与运动学参数化合成工具，**从零设计、物理闭环调优并编译全新原创 Tonybot `.rob` 动作**——不再局限于裁剪或拼接旧动作库。

> **重要边界**：Rapier3D 仿真通过代表在标定刚体动力学模型下可稳定完成且不超限位，**不等同于真机硬件安全认证**。原创动作首次上真机必须低速或人工扶护测试。

---

## 核心能力与工具

| 工具 | 作用 |
|---|---|
| [references/kinematics-and-servos.md](./references/kinematics-and-servos.md) | 16 路舵机物理轴向、中位、`direction`、`visualSign`、限位与左右镜像公式 |
| [scripts/pose-kit.mjs](./scripts/pose-kit.mjs) | 参数化运动学合成库：按物理角度构造姿态、平脚闭链下蹲/前倾、平行四边形侧移重心、单脚抬腿、双臂姿态、左右镜像与自动舵机速度时长估算 |
| [scripts/sim-action.mjs](./scripts/sim-action.mjs) | 240 Hz Headless Rapier3D 物理验证、逐帧失稳诊断（CoM 偏移/倾角方向/超速/限位）与 ACT-40 `.rob` 二进制编译器 |

---

## 原创动作六步物理研发闭环

### 1. 动作拆解与动力学规划（From Scratch）
将用户的自然语言动作需求拆解为**物理阶段状态机**，先确定动作模式与支撑相位：
- **`upright`（站立/单脚/舞蹈/踢腿/体操/武术）**：
  - 双脚相位 → 任何抬腿/侧踢/金鸡独立前，**必须先插入「重心侧移预备阶段」**，通过 `ID1/ID5`（右踝/髋侧摆）与 `ID9/ID13`（左踝/髋侧摆）同号联动，把 CoM 完整移入支撑脚脚掌内部（裕度 `> +10 mm`）后再离地抬腿。
  - 抬腿相位 → 用异侧或双侧手臂外展（`ID7/ID15`）配重，维持支撑脚平贴地面。
  - 收腿复位相位 → 先落地建立双脚支撑，再回中重心回到 `STAND_POSE`。
- **`floor`（俯卧撑/仰卧起坐/平板撑/倒地起身/翻滚）**：
  - 明确主动失稳入地相位（如前倾压过脚尖或深蹲后仰着背）、地面支撑动作相位（手掌/背部/脚底多点接触）、以及慢速蓄力起身相位（`700–900 ms`，严禁短帧暴起）。
- 仅在需要对照实机极限姿势时，将 `data/official-actions/` 作为物理包络参考，**不作为动作模板上限**。

### 2. 用 `pose-kit.mjs` 参数化合成关键帧
不要手算 `0..1000` 裸数！写一个轻量动作生成脚本（放在临时 scratch 目录或用户指定输出目录），导入 [pose-kit.mjs](./scripts/pose-kit.mjs) 直接用物理角度编程生成动作：

```js
import {
  standPose, setArm, squatAndLean, shiftWeightToFoot, liftLeg,
  mirrorPose, autoDuration, writeActionJson,
} from './.agents/skills/tonybot-action-dev/scripts/pose-kit.mjs';

const f0 = standPose();
// 例：重心左移 -> 右腿前抬 + 左手敬礼 + 右手侧展配重
const fShift = shiftWeightToFoot(f0, 'left', { shiftDeg: 14, counterTiltDeg: 4 });
let fPose = liftLeg(fShift, 'right', { hipPitchDeg: -45, kneeDeg: 45, ankleDeg: 0 });
fPose = setArm(fPose, 'left', { pitchDeg: -110, rollDeg: 25, elbowDeg: -75 });
fPose = setArm(fPose, 'right', { pitchDeg: -10, rollDeg: -65, elbowDeg: -10 });

const frames = [
  { duration: 500, pose: f0 },
  { duration: autoDuration(f0, fShift, { minMs: 550 }), pose: fShift },
  { duration: autoDuration(fShift, fPose, { minMs: 650 }), pose: fPose },
  { duration: 1200, pose: fPose }, // 保持姿态
  { duration: autoDuration(fPose, fShift, { minMs: 600 }), pose: fShift },
  { duration: autoDuration(fShift, f0, { minMs: 550 }), pose: f0 },
];
writeActionJson('my_action.json', { name: '原创动作', mode: 'upright', frames });
```

**关键运动学法则**：
1. **`.rob` 帧时长语义**：第 `i` 帧在 `frames[i].duration` ms 内从 `frames[i-1].pose` 线性插值到 `frames[i].pose`。停顿帧只负责保持，下一帧大动作必须独立给足 `duration`（`>= 80 ms`，大跨度 `450–900 ms`）。
2. **平脚闭链公式**：双脚着地下蹲/前倾时，单腿 `Δhip_pitch + Δknee + Δankle ≈ 0`（`squatAndLean` 自动保证）；前倾补偿重心时可用踝俯仰微调（`±3°~8°`）。
3. **角速度约束**：腿 `≤ 5.2 rad/s`（`1.24 counts/ms`），臂 `≤ 7.3 rad/s`（`1.74 counts/ms`）；优先用 `autoDuration(..., { safetyFactor: 1.5 })` 留足带载裕量。
4. **左右对称与镜像**：对称动作直接用 `setArm(pose, 'both', ...)`；非对称动作（如先左后右）直接用 `mirrorPose(pose)` 零误差翻转。

### 3. Headless Rapier3D 物理闭环仿真与迭代调优
运行 [sim-action.mjs](./scripts/sim-action.mjs)（在仓库根目录 `bot/` 执行）：

```powershell
# 验证原创动作并输出逐帧物理诊断（失败时自动指出失稳帧与重心偏移方向）
node .agents/skills/tonybot-action-dev/scripts/sim-action.mjs path/to/my_action.json --trace

# 多轮循环稳定性测试 + 导出标准 ACT-40 .rob
node .agents/skills/tonybot-action-dev/scripts/sim-action.mjs path/to/my_action.json --loops 2 --out path/to/my_action.rob

# 地面/倒地类原创动作
node .agents/skills/tonybot-action-dev/scripts/sim-action.mjs path/to/floor_action.json --floor --trace --out path/to/floor_action.rob
```

**闭环调优策略（根据 `--trace` 输出自动迭代脚本参数直到 `[PASS]`）**：
- **前栽（`pitch > +25°` / `comZ` 过前）**：减小前倾角、将双臂向后摆动配重、或略调踝俯仰使躯干后仰 `2°–5°`。
- **后仰（`pitch < -20°` / `comZ` 过后）**：增大屈髋前倾 `3°–8°` 或双臂前伸配重，延长减速帧时长消除惯性后甩。
- **单脚侧倒（`roll` 偏移过大）**：
  - 倒向悬空脚一侧 → 支撑侧重心没移够，增大 `shiftDeg`（每次 `+2°`）或延长预备侧移帧到 `600–800 ms`，并加大异侧臂外展配重。
  - 倒向支撑脚外侧 → 侧移过头，减小 `shiftDeg` 或加大 `counterTiltDeg` 让上身反向微倾。
- **起身弹跳/后翻（`airborne > 0.1s` 或 `maxComSpeed > 60 cm/s`）**：拆分大跳变帧、将起身帧拉长至 `700–900 ms`，检查是否误用了 `100 ms` 短帧承接大位移。
- **关节追踪滞后（`maxJointError > 20°`）**：说明角速度或负载过高，提高 `autoDuration` 的 `safetyFactor`（如 `1.6 → 2.2`）。
- **高级玩法**：可将 `sim-action.mjs --json` 嵌入 Node 优化脚本，对关键参数（如 `shiftDeg`、配重臂角、过渡时长）做 5–15 步参数扫描，自动挑选 `minMarginMm` 最大且 `maxTiltDeg` 最小的最优解。

### 4. 编译 ACT-40 `.rob` 与格式/安全检查
1. 通过 `sim-action.mjs --out <output.rob>` 输出标准 ACT-40 二进制（`16 + frameCount * 248` 字节，自动填充合法帧头与 24 个 filler 槽位）。
2. 运行结构与通道安全检查：
   ```powershell
   cd tools/python
   python rob_safety.py "<output.rob路径>" --actions-dir "../../python-toolkit/动作"
   ```
   - **解读口径**：对于完全原创动作，**硬性底线**是通道范围 `[0, 1000]`、帧数 `≤ 510`、机械限位、舵机速度包络与 **240 Hz Rapier3D 全程不倒**；`rob_safety.py` 中基于旧 14 个官方语义锚点的 `semantic` 类提示仅作参考，若触发须在报告中说明原因并确认无真实结构/物理风险。

### 5. 工作台可视化与动态重心复核
将生成的 `.rob` 拖入 `packages/tonybot-sim` 工作台（`pnpm dev --host 127.0.0.1 --port 15173`，切 **Rapier3D** 模式），开启「实时参数面板」「动态重心轨迹 & 速度」「重力矢量箭头」，直观检查：
- 动作姿态是否符合用户审美与意图；
- 2D 动态重心投影点是否全程稳妥落在支撑多边形内（绿/黄区）；
- 连续循环播放 2 遍是否衔接自然无漂移摔倒。

### 6. 交付清单
向用户交付时提供：
1. 生成的 `.rob` 文件路径、帧数、总时长与动作分段说明；
2. Headless Rapier3D 验证指标（`maxTiltDeg`、`endTiltDeg`、`minMarginMm`、`singleFootSeconds`、`maxJointError`、`loops` 结果）；
3. `rob_safety.py` 检查摘要；
4. 明确标注：**物理仿真已验证，真机硬件未实测**。
