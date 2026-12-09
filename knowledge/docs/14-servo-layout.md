# 14 舵机布局与关节映射（2026-12 实机物理标定权威版）

本文档是 Tonybot 16 路舵机的**实机物理标定权威说明**。数据文件以 `data/servo-map.json`（兼容键名）和 `packages/tonybot-sim/src/config.ts`（实机物理关节名）为准；本文负责解释两套命名如何对应、为什么这样改、以及哪些旧名称必须为兼容性保留。

> **版本口径**：2026-12 修正了此前把 `ID1` / `ID9` 误判为髋偏航（Y 轴）的错误。真机 16-DOF Tonybot 每条腿是 5-DOF 串联链：`hip_roll → hip_pitch → knee → ankle_pitch → ankle_roll`，`ID1` / `ID9` 是位于踝部的**踝侧摆轴（Z 轴）**。

## 一、本文回答什么

1. `pose[0]..pose[15]` 固定对应哪一个 `ID`（顺序锁定）。
2. 每个 `ID` 的真实物理关节、轴向与中位值。
3. 实机名（`r_ankle_roll` / `l_ankle_roll`）与兼容键名（`r_hip_yaw` / `l_hip_yaw`）如何对照。
4. 舵机真实行程刻度与 `ID14` 的仿真方向符号。

本文**不**负责：`.rob` 二进制结构、安全审计结论、质心/支撑面判断。

## 二、固定顺序（不可更改）

```text
pose[0]  = ID1     pose[8]  = ID9
pose[1]  = ID2     pose[9]  = ID10
pose[2]  = ID3     pose[10] = ID11
pose[3]  = ID4     pose[11] = ID12
pose[4]  = ID5     pose[12] = ID13
pose[5]  = ID6     pose[13] = ID14
pose[6]  = ID7     pose[14] = ID15
pose[7]  = ID8     pose[15] = ID16
```

`data/servo-map.json` 的 `pose_order_locked: true` 与 `pose_order_note` 是硬性约束：任何代码、文档或网页都不得为了“看起来更直观”重排该顺序。

## 三、身体分区与层级（已按实机修正）

```text
ID1～ID5   = 右腿（踝侧摆→踝俯仰→膝→髋前后→髋侧摆）
ID6～ID8   = 左臂（左肘→左肩侧向→左肩根部）
ID9～ID13  = 左腿（踝侧摆→踝俯仰→膝→髋前后→髋侧摆）
ID14～ID16 = 右臂（右肘→右肩侧向→右肩根部）
```

物理层级（从躯干向外）：

```text
右腿：躯干 → ID5(r_hip_roll) → ID4(r_hip_pitch) → ID3(r_knee) → ID2(r_ankle) → ID1(r_ankle_roll) → 右脚掌
左腿：躯干 → ID13(l_hip_roll) → ID12(l_hip_pitch) → ID11(l_knee) → ID10(l_ankle) → ID9(l_ankle_roll) → 左脚掌
左臂：躯干 → ID8(l_shoulder_pitch) → ID7(l_shoulder_roll) → ID6(l_elbow)
右臂：躯干 → ID16(r_shoulder_pitch) → ID15(r_shoulder_roll) → ID14(r_elbow)
```

> 旧版文档曾把 ID6～ID8 写成右臂、ID14～ID16 写成左臂，与 `config.ts` / `servo-map.json` 相悖；本版已修正。

## 四、完整映射表（实机物理标定）

| pose 索引 | ID | 兼容 joint（不得改） | 实机物理关节 | 轴向 | 中位值 | `direction` |
|-----------|----|----------------------|--------------|------|--------|-------------|
| `pose[0]` | 1 | `r_hip_yaw` | `r_ankle_roll` | Z（roll_longitudinal） | 500 | +1 |
| `pose[1]` | 2 | `r_ankle` | `r_ankle` | X（pitch_lateral） | 387 | −1 |
| `pose[2]` | 3 | `r_knee` | `r_knee` | X（pitch_lateral） | 500 | −1 |
| `pose[3]` | 4 | `r_hip_pitch` | `r_hip_pitch` | X（pitch_lateral） | 593 | +1 |
| `pose[4]` | 5 | `r_hip_roll` | `r_hip_roll` | Z（roll_longitudinal） | 500 | +1 |
| `pose[5]` | 6 | `l_elbow` | `l_elbow` | Z（pitch_lateral） | 575 | +1 |
| `pose[6]` | 7 | `l_shoulder_roll` | `l_shoulder_roll` | Z（roll_longitudinal） | 800 | −1 |
| `pose[7]` | 8 | `l_shoulder_pitch` | `l_shoulder_pitch` | X（pitch_lateral） | 724 | −1 |
| `pose[8]` | 9 | `l_hip_yaw` | `l_ankle_roll` | Z（roll_longitudinal） | 500 | +1 |
| `pose[9]` | 10 | `l_ankle` | `l_ankle` | X（pitch_lateral） | 612 | +1 |
| `pose[10]` | 11 | `l_knee` | `l_knee` | X（pitch_lateral） | 500 | +1 |
| `pose[11]` | 12 | `l_hip_pitch` | `l_hip_pitch` | X（pitch_lateral） | 406 | −1 |
| `pose[12]` | 13 | `l_hip_roll` | `l_hip_roll` | Z（roll_longitudinal） | 500 | +1 |
| `pose[13]` | 14 | `r_elbow` | `r_elbow` | Z（pitch_lateral） | 425 | **−1** |
| `pose[14]` | 15 | `r_shoulder_roll` | `r_shoulder_roll` | Z（roll_longitudinal） | 200 | +1 |
| `pose[15]` | 16 | `r_shoulder_pitch` | `r_shoulder_pitch` | X（pitch_lateral） | 275 | +1 |

`direction` 是把原始计数差转换为语义关节角的符号，来自 `packages/tonybot-sim/src/config.ts` 的 `SERVO_LAYOUT_BASE`。**`ID14` 的仿真方向符号为 `−1`**（`sim_direction_sign: -1`），与 `config.ts` 中 `r_elbow` 的 `direction: -1` 一致；`servo-map.json` 旧字段 `direction_sign: 1` 仅为兼容保留，不得据此推断物理方向。

## 五、ID1 / ID9 实机证据

1. **串联链位置**：真机每腿 5-DOF，`ID1` / `ID9` 位于踝俯仰轴（`ID2` / `ID10`）与脚掌之间，绕 Z 轴做左右侧摆，不是髋部偏航轴。
2. **联动统计**：跨全部 200 个官方动作统计，`ID1/ID5` 与 `ID9/ID13` 分别在 **94.2%（2577/2736）** 与 **97.3%（2385/2452）** 的帧中同向联动，构成平行四边形侧移。
3. **单脚站立实证**：`17号大鹏展翅` f1–f2 仅移动 `ID1` / `ID9` 即把质心侧移到左脚上方，修正后 f4 静态稳定裕度 **`+26.8 mm`**；在纯开环 Rapier3D 物理（`servoHold` 关闭、无外力）下，完整 30 帧（10.7 s）全程不倒，左脚单脚稳定站立 **`6.46 s`**（右脚离地最高 15.8 cm），结束 `endTilt = 3.8°`。
4. **GLB 运行时重挂**：因旧 GLB 把 `ID1` / `ID9` 节点放在 `hip_roll` 之上，`packages/tonybot-sim/src/rig/glbRig.ts` 在加载时把 `servo_01_r_hip_yaw` / `servo_09_l_hip_yaw` 重新挂到踝俯仰节点下并改名，保证 FK 与物理一致。详见 [15-物理建模与仿真架构.md](15-物理建模与仿真架构.md)。

## 六、GLB 旧节点名映射对照表

| 旧 GLB 节点名（保留兼容） | 新运行时节点名 | 实机关节 | 父节点（重挂后） |
|---------------------------|----------------|----------|------------------|
| `servo_01_r_hip_yaw` | `servo_01_r_ankle_roll` | `r_ankle_roll`（右踝侧摆，Z） | `servo_02_r_ankle` |
| `servo_09_l_hip_yaw` | `servo_09_l_ankle_roll` | `l_ankle_roll`（左踝侧摆，Z） | `servo_10_l_ankle` |

旧节点名保留在 GLB 资产与旧文档中，仅作历史对照；现役代码以新名为准。

## 七、舵机行程刻度

LX-824HV / LX-16A 总线舵机原始计数 `0–1000` 对应真实物理行程 **`0°–240°`**，即 **`0.24°/unit`**，中位 `500` 对应语义角 0°。该结论已固化到：

- `packages/tonybot-sim/src/config.ts`：`SERVO_RANGE_DEG = 240`、`poseToJointAngles()` 以 `/1000 × 240°` 换算。
- `data/servo-map.json` v0.8.0 顶层元数据：`stroke_deg: 240`、`deg_per_unit: 0.24`。

旧文档中的 `0°–180°` 说法已作废。

## 八、镜像关系

| 右侧 | 左侧 | 关节 |
|------|------|------|
| ID16 | ID8 | 肩根部旋转轴 |
| ID15 | ID7 | 肩侧向轴 |
| ID14 | ID6 | 肘轴 |
| ID4 | ID12 | 髋前后轴 |
| ID3 | ID11 | 膝轴 |
| ID5 | ID13 | 髋侧摆轴 |
| ID1 | ID9 | **踝侧摆轴（Z）** |
| ID2 | ID10 | 踝俯仰轴 |

## 九、标准站立帧（`0号立正`）

```text
[500, 387, 500, 593, 500, 575, 800, 724,
 500, 612, 500, 406, 500, 425, 200, 275]
```

即 `packages/tonybot-sim/src/config.ts` 的 `STAND_POSE`。该姿态解码后 16 个语义关节角全为 0°。

## 十、维护规则

1. 兼容键名（`joint: r_hip_yaw / l_hip_yaw`）与 `servos` 数组顺序**永不改动**，保障 `simulator/` 与 Rust 端兼容。
2. 实机物理信息只追加字段：`hardware_joint`、`hardware_axis_type`、`hardware_note`、`sim_direction_sign`。
3. 两份 `servo-map.json`（`data/` 与 `apps/studio/resources/tonybot/`）必须逐字节一致。
4. 新增单舵机实测结论时，更新顺序：`data/servo-map.json` → `apps/studio/resources/tonybot/servo-map.json` → `packages/tonybot-sim/src/config.ts` → 本文 → 检查页面显示。
