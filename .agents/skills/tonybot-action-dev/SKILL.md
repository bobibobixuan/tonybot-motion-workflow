---
name: tonybot-action-dev
description: >-
  Use this skill whenever designing, synthesizing, optimizing, or verifying
  brand-new original Tonybot .rob actions from scratch (or modifying existing ones)
  using kinematic synthesis (pose-kit.mjs) and closed-loop Rapier3D physics
  simulation + Sim-to-Real stress verification (sim-action.mjs) in packages/tonybot-sim.
---

# Tonybot 全新原创动作物理研发与 Sim-to-Real 验证技能

基于 `packages/tonybot-sim` 已标定的 **240 Hz Rapier3D 物理引擎**（1.500 kg 实机配重、240° LX-824HV 行程、5-DOF 踝侧摆腿链、真实接触摩擦）、**86 动作实机铝架硬件包络**与参数化运动学合成库，**从零设计、物理闭环调优、多工况 Sim-to-Real 压测并编译全新原创 Tonybot `.rob` 动作**——完全不依赖旧动作拼接。

> **重要边界**：Rapier3D 仿真与 6 工况域随机化压测通过代表动作在标定刚体模型与扰动下具备高稳定裕度，**不等同于真机硬件免护持认证**。任何高难度或翻滚动作首次上真机测试时必须低速或人工轻扶测试，并可将实机表现反哺回标定模型。

---

## 核心工具链

| 工具 | 作用 |
|---|---|
| [references/kinematics-and-servos.md](./references/kinematics-and-servos.md) | 16 路舵机轴向、86 动作实机铝架限位表（`min/max/maxΔ`）、镜像公式与高难度单脚平衡动力学速查表 |
| [scripts/pose-kit.mjs](./scripts/pose-kit.mjs) | 参数化运动学合成库：内置 `HARDWARE_ENVELOPE` 与 `GENTLE_SOFT_MARGIN`（`[25, 975]` 软限位保护）、`appendEasedTransition`（余弦 S-曲线缓入缓出）、`auditGentleMotion`（省力柔和预审）、`shiftWeightToFoot`、`singleLegPose`、`squatAndLean`、`setArm`、`mirrorPose`、`appendTransition`、`checkHardwareEnvelope` |
| [scripts/sim-action.mjs](./scripts/sim-action.mjs) | 240 Hz Headless Rapier3D 物理验证（支持 `--strict-hardware`、`--gentle` 低耗损柔和门禁、`--sim2real` 6 工况域随机化压测、`headHazard` 头颈冲击监测、`effortAudit` 扭矩/冲击评分、零穿模硬门禁与逐帧 `--trace`）+ ACT-40 `.rob` 二进制编译器 |

---

## 原创动作六步物理研发闭环

### 1. 动作拆解与动力学规划（From Scratch）
先将自然语言动作拆解为**物理相位状态机**，并优先遵守 **「巧劲优先、不要太用力」四原则**：
1. **上身表现力 + 下肢稳底盘（取巧放大观感）**：双臂单侧仅约 `0.16 kg`、惯量极小，优先通过错拍波浪、云手圆弧、节奏律动与礼仪手势放大舞台观感；下肢尽量保持双脚贴地浅屈微移（`squatDeg ≤ 18°`、`shiftLeftDeg ≤ 8°`），避免不必要的极限深蹲或猛力甩腿。
2. **S-曲线缓入缓出（`appendEasedTransition`）**：大幅度切换自动拆为 2–3 段余弦 S-曲线，消除启停急刹与齿轮箱冲击；舵机速度控制在额定速率 `≤ 65%`。
3. **软限位留余量（`clampPoseGentle`）**：所有姿态默认留在 `[25, 975]` 软边界内，禁止把舵机硬顶到 `0` 或 `1000` 物理止挡。
4. **低应变与零头颈风险（`--gentle` 门禁）**：日常展示/舞蹈类新动作默认加跑 `--strict-hardware --gentle --sim2real`，目标达到 `effortAudit = GENTLE`（`maxJointError ≤ 12°`、`shock ≤ 0.85 g`、`selfCollision = 0.0 mm`、`headHazard = safe`、`minMargin ≥ 12 mm`）。

按类别拆解：
- **`gentle / stage`（推荐默认：巧劲太极 / 舞台律动 / 机械波浪 / 礼仪展示）**：
  - 全程双脚稳踏地面，配合 `squatAndLean` 微幅度呼吸起伏（`squatDeg ∈ [-10°, +14°]`、`shiftLeftDeg ∈ [-8°, +8°]`）与 `setArm` 大开合错拍手势，视觉张力极高而舵机负载极低。
- **`upright`（单脚高难平衡 / 体操 / 舞蹈 / 踢腿 / 武术）**：
  - **起势相位**：建议先从 `STAND_POSE` 过渡到 `straightStandPose()`（直腿立正，重心高且膝/踝处于中立参考位），再进行侧移。
  - **非对称重心侧移相位（关键）**：实机支撑踝向内侧摆受铝架限位约 `±15°`（左踝 `≤ +15.1°`、右踝 `≥ -15.4°`），必须采用 **`shiftWeightToFoot(..., { supportAnkleRollDeg: 13.5..14.4, pushOffDeg: 26..27.5 })`**——支撑脚平贴地面、摆动脚加大侧摆蹬地把骨盆推到支撑脚正上方，并 `appendHold(frames, 200)` 稳定后再抬腿。
  - **单脚高难姿态相位**：用 **`singleLegPose()`** 按悬臂方向配平（详见下方单脚专项法则与 `references/kinematics-and-servos.md` 第 4 节）。
  - **无落地连续转换**：若要在单脚上直接从前抬摆到后燕式，中间必须插入**屈膝过中帧**（防止脚底扫地触发意外触地）。
  - **双侧镜像闭环**：左右对称的单脚动作应依次完成左脚支撑 → 居中立稳 → 右脚支撑 → 回归 `STAND_POSE`，确保左右舵机对称性与漂移对称性均受检验。
- **`floor`（俯卧撑 / 仰卧起坐 / 倒地起身 / 地板陀螺）**：
  - 明确主动失稳入地相位、地面多点接触推进相位与慢速蓄力起身相位（`700–900 ms`）；
  - **严禁为标准带头 Tonybot 设计倒立滚翻 / 头顶承重动作**：2026-12 实机测试 `原创-前滚翻.rob` 已证实前滚翻虽能完成，但倒立阶段头顶承受 1.5 kg 整机冲击会**直接损坏头部/颈部转动马达**。任何新动作均须保持 `headHazard !== 'critical'`（禁止躯干倒立 `≥ 135°` 且头顶触地）。

### 2. 用 `pose-kit.mjs` 参数化合成关键帧
不要手算 `0..1000` 裸数！编写轻量生成脚本（放临时 scratch 目录），导入 [pose-kit.mjs](./scripts/pose-kit.mjs) 声明式构造动作：

```js
import {
  standPose, straightStandPose, shiftWeightToFoot, singleLegPose,
  appendTransition, appendHold, checkHardwareEnvelope, writeActionJson,
} from './.agents/skills/tonybot-action-dev/scripts/pose-kit.mjs';

const frames = [{ duration: 420, pose: straightStandPose() }];
const fShift = shiftWeightToFoot(straightStandPose(), 'left', {
  supportAnkleRollDeg: 13.5, pushOffDeg: 26.5, squatDeg: -47.0,
});
const fBalance = singleLegPose({
  supportFoot: 'left',
  supportAnkleRollDeg: 13.5,
  supportSquatDeg: -47.0,
  torsoPitchDeg: 40,          // 40° 燕式前倾
  supportAnkleTrimDeg: 2.0,
  swing: { hipPitchDeg: 56, kneeDeg: -18, ankleDeg: 46, abductDeg: 4 },
  supportArm: { pitchDeg: -40, abductDeg: 98, bendDeg: 0 },
  swingArm:   { pitchDeg: -40, abductDeg: 98, bendDeg: 0 },
});
appendTransition(frames, fShift, { duration: 600 });
appendHold(frames, 200);
appendTransition(frames, fBalance, { duration: 880 }); // 自动按 HARDWARE_ENVELOPE.maxDelta 防超步拆分
appendHold(frames, 1200);
appendTransition(frames, fShift, { duration: 680 });
appendTransition(frames, standPose(), { duration: 500 });

console.log('hw:', checkHardwareEnvelope(frames).ok);
writeActionJson('my_action.json', { name: '原创单脚动作', mode: 'upright', frames });
```

**关键运动学法则**：
1. **`.rob` 帧时长语义**：第 `i` 帧在 `frames[i].duration` ms 内从 `frames[i-1].pose` 线性插值到 `frames[i].pose`。停顿帧只负责保持，下一帧大动作必须独立给足 `duration`（`>= 80 ms`，高难单脚过渡 `500–900 ms`）。
2. **平脚闭链公式**：单/双脚支撑屈膝下蹲时，`Δhip_pitch + Δknee + Δankle = torsoPitchDeg`（`singleLegPose` / `squatAndLean` 自动保持脚底平行地面）。
3. **硬包络与速度约束**：所有合成函数默认 `clampHardware: true`，`appendTransition` 自动按 `HARDWARE_ENVELOPE.maxDelta` 拆帧并按 `1.24 / 1.74 counts/ms` 估算安全时长（高难平衡建议 `safetyFactor: 1.9..2.2`）。

### 3. Headless Rapier3D 闭环调优与 Sim-to-Real 压力验证
在仓库根目录 `tonybot/` 执行 [sim-action.mjs](./scripts/sim-action.mjs)：

```powershell
# 1. 巧劲/低耗损日常展示动作（推荐默认：同时开启硬件包络 + 柔和低冲击门禁 + 6 工况压测）
node .agents/skills/tonybot-action-dev/scripts/sim-action.mjs path/to/action.json --strict-hardware --gentle --sim2real --out custom-actions/action.rob

# 2. 逐帧诊断（必须检查 --trace！确认关键帧姿态、穿模与头颈离地高度）
node .agents/skills/tonybot-action-dev/scripts/sim-action.mjs path/to/action.json --strict-hardware --trace

# 3. 高难单脚动作（6 工况域随机化压测 + 导出标准 ACT-40 .rob）
node .agents/skills/tonybot-action-dev/scripts/sim-action.mjs path/to/action.json --strict-hardware --sim2real --out custom-actions/action.rob

# 4. 地面/倒地类动作（严禁头颈倒立承重）
node .agents/skills/tonybot-action-dev/scripts/sim-action.mjs path/to/floor.json --floor --strict-hardware --loops 2 --trace --out custom-actions/floor.rob
```

**`--sim2real` 6 工况域随机化矩阵（准备上真机前必过）**：
1. `loop_2x`：连续 2 轮循环，验证零累计漂移与可重复落稳；
2. `low_friction_0.45`：光滑瓷砖低摩擦地面（贴近实验室实拍地面）；
3. `soft_servo_80pct`：`stiffnessScale = 0.80, dampingScale = 0.85`，模拟电量下降与齿轮背隙；
4. `slow_0.75x`：慢速准静态测试，杜绝「靠惯性混过关」的假平衡；
5. `fast_1.2x`：快速动态测试，检验惯性过冲是否致倒；
6. `slope_1.5deg`：对角 `1.5°` 倾斜地面重力扰动（`[0.26, -9.81, 0.26]`），检验真实非水平地面容错。

**闭环调优速查**：
- **前栽（`pitch` 过大）**：减小 `torsoPitchDeg`、增大 `supportAnkleTrimDeg`（`+1°..+4°`）、或将双臂向后摆配重。
- **后仰（`pitch` 过负）**：略增前倾或将手臂前伸配重，延长减速帧消除惯性回甩。
- **单脚侧倒向悬空侧（如极限侧踢 `abduct ≥ 45°` 裕度偏低）**：增大 `supportAnkleRollDeg` 至 `14.0°–14.4°`、加入负向 `supportHipRollDeg`（`-6°..-11.5°` 让上身向支撑侧反倾配重），并将支撑侧手臂大幅外展（`abduct = 90°..100°`）。
- **单脚深蹲出现「伪双脚」触地（`--trace` 蹲底显示 `[r_foot,l_foot]`）**：减小躯干前倾改由前伸双臂配平，同时把摆动腿紧收高抬（`hipPitch = -62°, knee = +88°, ankle = -36°`），重跑 `--trace` 确认全程严格单脚且 `lift >= 6 cm`。
- **总倾角触发默认 `48°` 跌倒断电**：若为直立高难燕式平衡，将 `torsoPitchDeg` 控在 `38°–43°`（实测总倾角 `~44° < 48°`），即可在工作台默认开启「倒地自动断电」时无缝播放。

### 4. 编译 ACT-40 `.rob`、零穿模硬门禁与 `rob_safety.py` 复检
```powershell
cd tools/python
python rob_safety.py "../../custom-actions/<动作名>.rob" --actions-dir "../../python-toolkit/动作"
```
- **硬性验收线**：
  1. **零肢体自碰撞（0 穿模防卡死）**：`sim-action.mjs` 默认以 3D OBB SAT 对全部非相邻肢体做逐帧穿透检测，且物理引擎开启非相邻肢体（手臂↔双腿、左臂↔右臂、左腿↔右腿）真实碰撞阻挡。任何超过 `4.0 mm`（可通过 `--max-clip` 调整）的穿透直接判 `[FAIL]` 并打印精确穿模对与帧号，**严禁跳过**！
  2. **零头颈倒立承重冲击（保护头部/颈部转动马达）**：`sim-action.mjs` 默认监测头顶 5 点离地高度与躯干倒立状态，一旦触发 `headHazard = critical`（躯干倒立 `≥ 135°` 且头顶 `≤ 4.5 cm`，或头顶高速撞地）直接判 `[FAIL]`（`--allow-head-impact` 仅限拆头+厚软垫动力学实验）；`rob_safety.py` 同步拦截 `HEAD_NECK_INVERSION_HAZARD`。
  3. **硬件安全包络**：`0` 关节范围越界（`joint_range`）、`0` 帧间超速跳变（`joint_delta`）、帧数 `≤ 510`、每帧 `duration ≥ 80 ms`，且 `sim-action.mjs --strict-hardware --sim2real` 全绿。
- **关于 `semantic` 提示**：`rob_safety.py` 的旧语义分类器仅含 14 个传统站立/格斗锚点，原创单脚体操或滚翻动作触发 `semantic` 类提示属预期现象，需在交付报告中如实注明。

### 5. 工作台可视化与实机 Sim-to-Real 对照诊断
将 `.rob` 拖入 `packages/tonybot-sim` 工作台（`http://127.0.0.1:5173/`，**Rapier3D** 模式），开启「实时参数面板」「动态重心轨迹 & 速度」「重力矢量箭头」，直观核对 2D CoM 投影点全程稳居支撑脚脚掌内部（绿/黄区）。

**当动作上真机复现时，用实机偏差反向诊断模拟器物理模型**：
- 若真机在**前踢定格**时前栽，而在**深度燕式**时稳立 → 真机腿部/脚板实际质量比模拟器更重，或真机脚尖摩擦/舵机中位偏前。
- 若真机在**深度燕式展翼 / 超人前伸**时前栽 → 真机躯干/电池/双臂质心比模拟器更靠前或更重。
- 若真机在**芭蕾侧踢高举**时向摆动腿侧倒 → 真机髋侧摆（ID5/ID13）存在空程背隙，或真实脚掌宽度/踝侧摆刚度低于模拟器。
- 若真机在**单脚深蹲起**时蹲底起不来或抖动 → 真机 LX-824HV 满载扭矩/电压低于模拟器 `maxForce` 标定值。

### 6. 交付清单
向用户交付原创动作时提供：
1. `.rob` 文件路径、帧数、总时长、动作物理分段与探测的实机物理维度；
2. Headless Rapier3D 指标（`singleFootSeconds` 左右拆分、`lift` 净抬脚高度、`minMarginMm`、`maxTiltDeg`、`endDriftCm`、`maxJointError`）及 `--sim2real` 6 工况压测结果；
3. `rob_safety.py` 硬件包络检查摘要；
4. 明确标注：**物理仿真与域随机化已验证，真机硬件待实测**，并给出真机首测安全建议。
