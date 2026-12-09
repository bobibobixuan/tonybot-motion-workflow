# Tonybot 仿真工作台与核心库 API 参考

> 本文是 `@avorenq/tonybot-sim` 的**操作手册 + API 速查 + 数据契约**唯一入口。所有签名、常量、面板行为均直接核对当前源码：
> [src/](../src)、[data/physics.json](../data/physics.json)、
> [src/workbench/app.ts](../src/workbench/app.ts)。
> 物理与稳定度数值仅供仿真参考，**不是实机安全认证**。

---

## 1. 系统架构

```mermaid
flowchart LR
    GLB["simulator/assets/tonybot_rigged.glb<br/>单一事实源 · 16 舵机枢轴 + 15 mesh AABB"]
    PJ["data/physics.json<br/>17 刚体 / 16 关节 / 配重 / PD / 限位"]
    GEN["tools/generate-physics-from-glb.mjs"]
    GLB -->|"离线抽取"| GEN --> PJ

    GLB -->|"Vite /tonybot-assets"| RIG["glbRig.ts<br/>loadTonybotGlb()<br/>ID1/ID9 hip_yaw → ankle_roll 重挂"]
    PJ --> CFG["config.ts<br/>SERVO_LAYOUT / DEFAULT_PHYSICS_CONFIG"]

    RIG --> SCENE["TonybotScene<br/>src/render/tonybotScene.ts"]
    CFG --> SCENE

    SCENE -->|"mode: fk"| FK["FK 正向运动学<br/>poseToJointAngles + support-foot 贴平"]
    SCENE -->|"mode: physics"| ENGINE["TonybotPhysicsEngine<br/>Rapier3D WASM · 240 Hz 固定步长"]

    ENGINE --> SELF["selfCollision.ts<br/>6 组 / 38 对 · 3D OBB SAT"]
    ENGINE --> STAB["stability.ts<br/>CoM + 支撑多边形 + 稳定裕度"]
    FK --> STAB

    SCENE --> OVERLAY["PhysicsOverlay<br/>CoM / trail / gravity / colliders"]
    SCENE --> UI["Workbench UI<br/>src/workbench/app.ts"]
    UI -->|"拖入 .rob"| ROB["robParser.ts<br/>ACT-40 / TEA-32 EYPT"]
    ROB --> TL["PoseTimeline<br/>src/timeline.ts"]
    TL --> SCENE

    SCENE --> LIB["Library Consumer<br/>@avorenq/tonybot-sim (ESM/CJS + .d.ts)"]

    classDef src fill:#eef4ff,stroke:#4c78a8;
    classDef core fill:#eafaf1,stroke:#2e8b57;
    classDef out fill:#fff5e6,stroke:#d48806;
    class GLB,PJ,GEN src;
    class RIG,CFG,SCENE,FK,ENGINE,SELF,STAB,ROB,TL,OVERLAY core;
    class UI,LIB out;
```

**数据流要点**

1. GLB 是唯一模型事实源，Vite 插件 [vite.config.ts](../vite.config.ts) 以 `/tonybot-assets/...` 映射，不复制进子包；
2. `physics.json` 中的 16 个舵机枢轴与 15 个 mesh AABB 由生成器从同一 GLB 抽取（`modelToMeters = 0.38`，SI 单位）；
3. 工作台与库 consumer 共用同一个 `TonybotScene`，区别只在宿主 DOM 与回调接线；
4. `selfCollision` / `stability` 为纯函数模块，既可独立被 Node/Vitest 调用，也被引擎与 FK 叠层复用。

---

## 2. 浏览器工作台完整操作手册

启动：

```bash
cd packages/tonybot-sim
pnpm install
pnpm dev           # Vite 默认 http://localhost:5173
```

### 2.1 顶部浮动栏

| 控件 | 位置 / ID | 行为（源码依据） |
|---|---|---|
| **动作库** | `#toggle-left-sheet` | 展开/收起左侧动作库抽屉 |
| **品牌 + 状态点** | `#status-dot` / `#scene-status` | 绿色 ready / 红色 error，显示加载状态或当前动作名 |
| **FK / Rapier3D 模式切换** | `#mode-switch` | `scene.setMode('fk' \| 'physics')`；切到 FK 时清空遥测并回到运动学姿态，切到 physics 时**延迟创建** Rapier 引擎并以当前目标姿态初始化 |
| **HUD 徽标 + 紧凑遥测** | `#hud-badge` 等 | 实时显示倾角、P/R、左右脚接地灯（L/R）、稳定裕度；徽标三态：`平衡 / 临界 / 倾倒` |
| **复位** | `#reset-stand` | 暂停播放、时间归零、回到 `STAND_POSE`；物理模式同时 `resetPhysics(STAND_POSE)` |
| **视角** | `#reset-view` | 相机回到 `(8.6, 12.8, 23.5)`、target `(0, 7.1, 0)` |
| **参数** | `#toggle-hud-panel` | 展开/收起浮动实时参数面板 |
| **显示** | `#toggle-view-menu` | 打开 3D 叠层与参数显示 popover（见 2.2 / 2.3） |
| **调试** | `#toggle-right-sheet` | 展开/收起右侧「物理标定 / 16 路舵机」抽屉 |

### 2.2 「显示」菜单 — 3D 视图叠层开关

| 开关 | 对应调用 | 说明 |
|---|---|---|
| CoM 与支撑面 | `setOverlayLayers({ com })` | 3D 重心球 + 地面投影垂线 + 支撑多边形，稳定裕度 >15 mm 绿 / ≥0 橙 / <0 红 |
| 动态重心轨迹 & 速度 | `setOverlayLayers({ trail })` | 3D + 地面双轨迹（最多 150 点）与速度箭头；关闭即清轨 |
| 重力矢量箭头 | `setOverlayLayers({ gravity })` | 从 3D 重心指出的橙色重力箭头，长度随 g 缩放 |
| 物理碰撞箱线框 | `setOverlayLayers({ colliders })` | 17 刚体盒线框；**任何 ≥4 mm 穿模的刚体自动亮红**，即使未勾选也显示 |
| 舵机 ID 标注 | `toggleServoLabels()` | 16 个 `IDn` Sprite（右粉左蓝） |
| 地面参考网格 | `toggleGrid()` | GridHelper 显隐 |
| FK 支撑脚贴平 | `setFkGroundAlign('support-foot' \| 'torso-locked')` | 默认贴平：支撑脚掌铺平、躯干自然呈现鞠躬/侧倾；关闭则骨盆恒竖直（旧行为） |
| 浅色外观 | `applyTheme(light)` | 场景背景/雾/地面/网格与页面主题同步切换 |

### 2.3 参数显示选项（HUD 行显隐）

`data-metric-opt`：`gravity`、`com`、`kinematics`、`attitude`、`stability`、`environment`、`servo`。
HUD 自带「清轨」（同时清空 2D 雷达历史与 3D trail）与「✕」收起按钮。

### 2.4 浮动实时参数面板

- **2D CoM 支撑多边形雷达**（`<canvas id="com-radar">`，408×208）：
  - 以支撑多边形质心（腾空时以 CoM）为视图中心，`scalePx = 920`（约 0.22 m 满幅）；
  - 绿/橙/红多边形填充按 `stabilityMarginMeters` 阈值 `15 mm / 0`；
  - 青色拖尾为最近 **90** 个 CoM 采样点，箭头为 X–Z 平面速度矢量；右上角显示 CoM 高度。
- 其余行：重力（m/s² + G 倍数 + 整机重量 N）、CoM（X/Y/Z cm）、重心速度/加速度、躯干 P/R/倾角与高度、稳定裕度 mm + 双脚/单脚/腾空、地面摩擦 μ + 整机质量、肢体自碰撞穿模对数与最严重对、最大舵机误差（IDn + 度）与帧号 `fXX/YY`。
- FK 模式无动力学量时显示「FK 运动学模式 / 物理未启用 / 理想跟随」。

### 2.5 左侧动作库

- 搜索框支持编号、中文名、英文标签、slug；分类胶囊来自 `categories.json`（编舞/舞蹈/倒地/礼仪/踢腿/行走/抓取/特技/姿态/出拳/侧滑/下蹲/扭身）；
- **7 组标定预设姿态**（`CALIBRATION_POSES`）：立正、双臂平举、举手、鞠躬、半蹲、抬右脚、大字。点击生成 1200 ms 单帧并立即回放；
- **200 个官方动作**：点击后从 `/tonybot-data/official-actions/actions/<slug>.json` 读取 16 通道帧，重置物理世界并回放。
  - **地板动作自动断电策略**：`category === 'floor'` 或 `id === 101/102` 时自动**关闭**「倒地自动断电」，避免俯卧撑/仰卧起坐被误判跌倒断电；用户手动改过开关后不再自动覆盖。
- 底部「导入 .rob 动作（支持全屏拖入）」调用文件选择；`rob-file` 接受 `.rob`。

### 2.6 全屏 `.rob` 拖拽与自动识别

将任意 `.rob` 拖入页面任意位置 → 全屏遮罩「松开即可导入 .rob 动作文件（支持 ACT-40 明文与 EYPT 加密格式）」。
解析由 `parseRobBuffer()` 完成；文件名命中正则
`/俯卧|仰卧|滚翻|翻滚|倒地|起身|陀螺|地板|背转|风车|pushup|situp|roll|flip|spin|breakdance|floor/i`
即判定为地板/滚翻类，自动关闭倒地断电并在文件信息中注明「已自动关闭倒地断电」。解析失败显示具体错误。

### 2.7 右侧「物理标定」抽屉

| 分组 | 控件 | 范围 / 默认（源码） |
|---|---|---|
| 外力扰动 | 前推测试 / 侧推测试 | 冲量 `0.2–3.0 N·s`，step 0.1，默认 **1.5**；前推 `[0,0,+p]`，侧推 `[+p,0,0]` |
| 环境与接触 | 重力加速度 | `-20–0 m/s²`，step 0.01，默认 **-9.81** |
| 环境与接触 | 地面摩擦 | `0.05–1.5`，step 0.05，默认 **0.95**；`0.05` 模拟冰面打滑 |
| 伺服动力学 | PD 刚度 | `0.20–2.50×`，step 0.05，默认 **1.00** |
| 伺服动力学 | PD 阻尼 | `0.20–2.50×`，step 0.05，默认 **1.00** |
| 伺服动力学 | 倒地自动断电 | `cutMotorsOnFall`，默认勾选；跌倒后把所有电机 `maxForce` 置 0 |
| 伺服动力学 | 伺服保持（闭环补偿） | `servoHold.enabled`，默认关闭；将躯干 pitch/roll 与 CoM x/z 误差反馈到踝/髋目标角，支持大鹏展翅类姿态 |
| 质心遥测 & 导出 | 导出 physics.json | 下载当前 `getPhysicsConfig()`，覆盖 `data/physics.json` 后跑 `pnpm test` 回归 |

「物理标定」页底部标注当前配置版本、刚体数 / 关节数与整机质量；页面还提供两个快速推测试按钮（显示菜单内）。

### 2.8 右侧「16 路舵机」抽屉

- 肢体筛选：全部 / 左臂(ID6–8) / 右臂(ID14–16) / 左腿(ID9–13) / 右腿(ID1–5)；
- 每路一个 `0–1000` 滑杆（step 1），实时显示中位换算角度 `formatServoAngle()`（`0.24°/unit`）与物理模式下的跟踪误差；
- 拖动即 `scene.setPose()`，FK 模式立即重绘，物理模式更新目标；
- 「全部归零（立正）」恢复 `STAND_POSE`。

### 2.9 底部播放坞

播放/暂停、↺ 从头播放（物理模式重置世界）、时间轴拖拽（`0–1000` 归一化）、倍速循环切换 `0.5× → 1× → 1.5× → 2×`、循环开关 ∞。
`.rob` 时间语义：第 `i` 帧在 `frames[i].duration` ms 内由上一帧插值到本帧。

---

## 3. TypeScript 核心库 API 参考

包入口 [src/index.ts](../src/index.ts) 全量导出下列模块；构建产物 ESM `tonybot-sim.js` / CJS `tonybot-sim.cjs` + `.d.ts`，`three` 与 `rapier3d-compat` 为 external。

### 3.1 `types.ts` — 关键类型

```ts
type Vec3 = [number, number, number];
type Quat = [number, number, number, number];
type Pose = readonly number[];                       // 16 通道，0..1000
type SimMode = 'fk' | 'physics';
type AxisLetter = 'x' | 'y' | 'z';
type JointName = 'r_ankle_roll' | 'r_ankle' | 'r_knee' | 'r_hip_pitch' | 'r_hip_roll'
               | 'l_elbow' | 'l_shoulder_roll' | 'l_shoulder_pitch'
               | 'l_ankle_roll' | 'l_ankle' | 'l_knee' | 'l_hip_pitch' | 'l_hip_roll'
               | 'r_elbow' | 'r_shoulder_roll' | 'r_shoulder_pitch';

interface ActionFrame { duration: number; durationMs?: number; pose: Pose; raw?: Uint8Array }
interface RobFile { magic: string; tag: string; frameCount: number; frames: ActionFrame[] }
interface ServoMeta { id; channel; joint; labelZh; labelEn; axisType; neutral; direction;
                      testedChange; testedMotionZh; motionZh; group; mirrorId;
                      axis: AxisLetter; visualSign: 1|-1; limitsRad: [number, number] }
interface PhysicsConfigPatch {
  gravity?: Vec3; ground?: Partial<PhysicsConfig['ground']>;
  fallDetection?: Partial<PhysicsConfig['fallDetection']>;
  substepsPerFrame?: number;
  pd?: Partial<Record<JointName, Partial<PdParameters>>>;
  stiffnessScale?: number; dampingScale?: number;
  servoHold?: Partial<ServoHoldConfig>; selfCollision?: boolean;
}
interface SelfCollisionHit { bodyA: string; bodyB: string; penetrationMeters: number; midpoint: Vec3 }
interface StabilityReport {
  com: Vec3; comGround: [number, number]; supportPolygon: [number, number][];
  stabilityMarginMeters: number;   // 正=支撑面内，负=外，米
  relativeScore: number;           // 0..1，仅仿真参考，非实机认证
  groundedFeet: ('r_foot'|'l_foot')[]; totalMassKg: number; isStable: boolean;
}
interface PhysicsTelemetry {
  timeSeconds; substeps; fallen; torsoTiltDeg; torsoPitchDeg; torsoRollDeg;
  torsoHeightMeters; feetGrounded; joints: JointTelemetry[]; stability: StabilityReport;
  comVelocity: Vec3; comAcceleration: Vec3; gravity: Vec3; groundFriction: number;
  maxJointError: { joint: JointName; servoId: number; errorDeg: number };
  selfCollisions: SelfCollisionHit[]; maxSelfPenetrationMeters: number;
}
interface TimelineOptions { loop?; speed?; durationInMilliseconds?; initialPose?: Pose }
```

### 3.2 `config.ts` — 通道与预设

```ts
export const SERVO_LAYOUT: readonly ServoMeta[];         // 16 通道唯一事实源
export const AXIS_BY_JOINT: Readonly<Record<JointName, AxisLetter>>;
export const VISUAL_SIGN_BY_JOINT: Readonly<Record<JointName, 1|-1>>;
export const DEFAULT_PHYSICS_CONFIG: PhysicsConfig;      // = data/physics.json
export const SERVO_NEUTRAL: Readonly<Record<JointName, number>>;
export const SERVO_DIRECTION: Readonly<Record<JointName, 1|-1>>;
export const CHANNEL_TO_JOINT: Readonly<Record<number, JointName>>;
export const JOINT_TO_SERVO_ID: Readonly<Record<JointName, number>>;
export const STAND_POSE: Pose;                           // 通道 0..15 中位
export const DEFAULT_POSE: Pose;                         // = STAND_POSE
export const PRESETS: Readonly<Record<string, Pose>>;    // 立正/军礼/展臂/捶胸/正步/伸手/大鹏展翅
export const SERVO_RANGE_DEG = 240;                      // 0..1000 → 0..240°，0.24°/unit
export const SERVO_RANGE_RAD: number;

export function poseToJointAngles(pose: Pose): Record<JointName, number>;
export function interpolatePose(from: Pose, to: Pose, t: number): number[];  // t 截断到 [0,1]
export function getServoByChannel(channel: number): ServoMeta | undefined;
export function getServoByJoint(joint: JointName): ServoMeta | undefined;
export function formatServoAngle(channel: number, value: number): string;
```

### 3.3 `robParser.ts` — ACT-40 / TEA-32

常量：`FRAME_SIZE = 248`、`FILE_HEADER_SIZE = 16`、`FRAME_HEADER_SIZE = 8`、`ACTIVE_CHANNELS = 16`、`WORDS_PER_CHANNEL = 3`；TEA delta `0x9e3779b9`、32 轮、正确密钥 `ENCRYPT_ARRAY = [0x00003d09, 0x00000017, 0x00001ccd, 0x3b7b8488]`。

```ts
export type TeaKey = readonly [number, number, number, number];
export function teaDecryptBody(body: Uint8Array, key?: TeaKey): Uint8Array;
export function teaEncryptBody(body: Uint8Array, key?: TeaKey): Uint8Array;
export function decryptActionBytes(data: Uint8Array, key?: TeaKey): Uint8Array; // 清 tag 8..12 后解密 data[16:]
export function encryptActionBytes(data: Uint8Array, key?: TeaKey): Uint8Array; // 写 'EYPT' 并加密 data[16:]
export function parseRobFile(buffer: ArrayBuffer | Uint8Array): RobFile;
export function parseRobBuffer(buffer: ArrayBuffer | Uint8Array): RobFile;      // 工作台别名
export function buildRobBytes(frames: readonly ActionFrame[]): Uint8Array;      // 生成明文 ACT-40
export function downloadRobFile(framesOrBytes, fileName?, encrypted?): void;    // 需浏览器 Document
export function robToPoses(file: RobFile): Pose[];
```

> 容器：`16 B 头 + frameCount × 248 B`；每帧前 8 B 帧头（u16 duration），16 个有效通道各以 3 个 u16 槽位存放（仅取第 1 个），后 24 槽为 filler。`EYPT` 仅加密 `data[16:]`，文件头不参与 TEA。

### 3.4 `timeline.ts` — 时间轴

```ts
export function samplePoseAtTime(frames, timeSeconds, options?): Pose;  // 纯函数，不改状态
export class PoseTimeline {
  constructor(frames: readonly ActionFrame[], options?: TimelineOptions);
  readonly frames; readonly durationSeconds: number;
  loop: boolean; speed: number;
  get time(): number; get progress(): number;
  get currentFrameIndex(): number; get finished(): boolean;
  setTime(t: number): void; setProgress(p: number): void;
  setLoop(loop: boolean): void; setSpeed(speed: number): void; reset(): void;
  update(dtSeconds: number): Pose;   // 按 speed 前进并采样
  sample(): Pose;                    // 不前进
}
```

### 3.5 `stability.ts` — 准静态稳定性（纯数学）

```ts
export interface StabilityBodyState {
  id: string; massKg: number; position: Vec3; quaternion: Quat;
  colliderCenter: Vec3; colliderHalfExtents: Vec3; comOffset?: Vec3;
}
export function worldPoint(body, localPoint: Vec3): Vec3;
export function computeCenterOfMass(bodies): { com: Vec3; totalMassKg: number };
export function convexHull2D(points: readonly [number,number][]): [number,number][];  // Andrew monotone chain
export function pointInPolygon(point, polygon): boolean;
export function signedDistanceToPolygon(point, polygon): number;    // 内正外负
export function footBottomCorners(foot): [number,number][];         // 脚底 4 角 XZ
export function buildSupportPolygon(bodies, groundedFeet): [number,number][];
export function analyzeStability(bodies, groundedFeet): StabilityReport;
```

`relativeScore = clamp(0.5 + margin / 0.06, 0, 1)`；`isStable = margin > 0 && groundedFeet.length > 0`。

### 3.6 `selfCollision.ts` — 3D OBB SAT

```ts
export const SELF_COLLISION_PAIRS: ReadonlyArray<readonly [string, string]>;  // 38 对
export function detectSelfCollisions(
  bodyDefs: readonly BodyDefinition[], transforms: readonly BodyTransform[],
  { marginMeters = 0.002, minPenetrationMeters = 0.001 } = {},
): SelfCollisionHit[];
```

15 轴 SAT（6 面法线 + 9 边叉积），包围球快速剔除；`marginMeters` 削去铝架圆角余量避免擦边误报。引擎每步以 `margin 0.002 / minPenetration 0.002` 调用；HUD 对 `≥ 0.004 m`（4 mm）命中亮红。

### 3.7 `rapierEngine.ts` — 240 Hz 物理引擎

```ts
export class TonybotPhysicsEngine {
  static create(config?: Partial<PhysicsConfig>, pose?: Pose): Promise<TonybotPhysicsEngine>;
  setTargetPose(pose: Pose): void;                       // 同步限速斜坡至目标
  step(dtSeconds: number): PhysicsTelemetry;            // 固定 1/240 s 子步，dt 上限 0.1 s
  applyTorsoImpulse(impulse: Vec3): void;                // 对躯干施加冲量
  reset(pose?: Pose): void;                             // 释放世界并重建
  updateConfig(patch: PhysicsConfigPatch): void;        // 热调重力/摩擦/弹性/PD/伺服保持/自碰撞
  getBodyTransforms(): BodyTransform[];
  getJointLocalQuaternions(): Record<JointName, Quat>;
  getTelemetry(): PhysicsTelemetry;
  getConfig(): PhysicsConfig;
  dispose(): void;
}
export { FIXED_DT, SOLVER_ITERATIONS, INTERNAL_PGS_ITERATIONS }; // 1/240, 20, 2
```

- 构造为私有，必须 `await create()`（内部 `RAPIER.init()` 单例）；
- 地面固定刚体 `cuboid(10, 0.05, 10)`，摩擦组合规则 `Min`；
- 17 个动态刚体：盒惯量 `m(h²+h²)/3 + 1e-4 kg·m²` 折算电枢惯量，线性/角阻尼 0.5，`canSleep=false`；
- 16 个 `RevoluteImpulseJoint`，`ForceBased` 电机 + `configureMotorPosition` + 机械限位 + `maxForce`；
- 腿速 `5.2 rad/s` / 臂速 `7.3 rad/s` 同步比例插补（多轴同时到位）；
- 跌倒：`tilt > 48°` 或躯干高 `< 0.14 m`；`cutMotorsOnFall` 默认 `true`，断电后重新上电会从实际关节角平滑续接；
- `servoHold` 每步按 pitch/roll 与 CoM 误差重算（不累积），`hipShare = 0.4`。

### 3.8 `glbRig.ts` — GLB 绑定与运行时重挂

```ts
export interface ServoBinding { id; joint; node: THREE.Object3D; axis: AxisLetter;
                                visualSign: 1|-1; baseRotation: THREE.Quaternion }
export interface GroundProbe { mesh; corners: readonly THREE.Vector3[]; minWorldY(): number }
export interface TonybotGlbRig {
  scene: THREE.Group; root: THREE.Object3D;
  servos: Readonly<Record<number, ServoBinding>>;
  feet: { r_foot: THREE.Object3D; l_foot: THREE.Object3D };
  probes: { r_foot: GroundProbe; l_foot: GroundProbe };
  visualScale: number; dispose(): void;
}
export function clearGlbBufferCache(): void;
export function loadTonybotGlb(modelUrl: string, visualScale = 15.0): Promise<TonybotGlbRig>;
export function setServoAngle(binding: ServoBinding, angleRad: number): void;
export function setServoLocalQuaternion(binding: ServoBinding, local: THREE.Quaternion): void;
export function disposeObjectTree(root: THREE.Object3D): void;
```

GLB 按 URL 缓存；每次 `buffer.slice(0)` 防止 `GLTFLoader.parse` detach。`tonybot_root` 从导入场景脱离，均匀缩放作用于子节点。**运行时重挂**（对应 `torso` 为根、每条腿 5-DOF 链）：

- 旧 GLB 将 `ID1/ID9` 放在髋侧摆之上并命名为 `servo_01_r_hip_yaw` / `servo_09_l_hip_yaw`；
- 真机 `ID1/ID9` 是踝侧摆（Z）轴，位于踝俯仰（ID2/ID10）与脚掌之间；
- 加载时把 `servo_05_r_hip_roll` / `servo_13_l_hip_roll` 上移继承旧节点平移并挂到 `root`，旧节点更名为 `servo_01_r_ankle_roll` / `servo_09_l_ankle_roll`，位置/旋转清零后挂到 `servo_02_r_ankle` / `servo_10_l_ankle` 之下，`mesh_r_foot` / `mesh_l_foot` 再挂到该节点；
- 结果：FK 与物理模型都与真机拓扑一致（见第 4.4 节）。

### 3.9 `tonybotScene.ts` — 统一渲染场景

```ts
export interface TonybotSceneOptions {
  modelUrl: string; visualScale?: number; mode?: SimMode;
  showGrid?: boolean; showLabels?: boolean; showPhysicsOverlay?: boolean;
  theme?: 'dark' | 'light'; fkGroundAlign?: FkGroundAlignMode;
  physicsConfig?: Partial<PhysicsConfig>;
  onLoadStateChange?: (s: TonybotLoadState) => void;
  onTelemetry?: (t: PhysicsTelemetry | null) => void;
  onFkStability?: (r: StabilityReport) => void;
}
export class TonybotScene {
  readonly overlay: PhysicsOverlay;
  constructor(viewport: HTMLElement, options: TonybotSceneOptions);
  setPose(pose: Pose): void; setMode(mode: SimMode): void; getMode(): SimMode;
  setFkGroundAlign(mode: FkGroundAlignMode): void; getFkGroundAlign(): FkGroundAlignMode;
  resetPhysics(pose?: Pose): void; applyTorsoImpulse(impulse: Vec3): void;
  updatePhysicsConfig(patch: PhysicsConfigPatch): void; getPhysicsConfig(): PhysicsConfig;
  toggleGrid(): boolean; toggleServoLabels(): boolean; togglePhysicsOverlay(): boolean;
  setOverlayLayers(layers: OverlayLayers): void; clearOverlayTrail(): void;
  applyTheme(isLight: boolean): void; resetView(): void; destroy(): void;
}
```

`syncPhysicsToRig()` 把引擎的 `torso` 世界变换写到 `tonybot_root`、16 个关节局部四元数写到绑定节点；`updateFkStability()` 在 FK 模式下从 GLB 层级反推 SI 位姿做同一套稳定性分析。

### 3.10 `physicsOverlay.ts` / `fkGroundAlign.ts`

```ts
export interface OverlayLayers { com?; trail?; gravity?; colliders?: boolean }
export class PhysicsOverlay extends THREE.Group {
  setLayers(patch: OverlayLayers): void; getLayers(): Readonly<Required<OverlayLayers>>;
  clearTrail(): void;
  update(report: StabilityReport, metersToVisual: number,
         footPositions?: OverlayFootPositions, extras?: OverlayUpdateExtras): void;
  setVisible(visible: boolean): void; override dispose(): void;
}
export type FkGroundAlignMode = 'support-foot' | 'torso-locked';
export const WORLD_UP: Vec3; export const DEFAULT_HEIGHT_EPSILON = 0.4;
export function quaternionFromUnitVectors(from: Vec3, to?: Vec3): Quat;
export function computeSupportFootAlignment(
  right: FootGroundState, left: FootGroundState, heightEpsilon?: number,
): SupportFootAlignment;
```

### 3.11 最小可用示例

```ts
import {
  TonybotScene, TonybotPhysicsEngine, analyzeStability,
  parseRobBuffer, PoseTimeline, STAND_POSE,
} from '@avorenq/tonybot-sim';

// 浏览器：场景
const scene = new TonybotScene(viewport, {
  modelUrl: '/tonybot-assets/tonybot_rigged.glb',
  mode: 'fk', fkGroundAlign: 'support-foot',
  onTelemetry: (t) => console.log(t?.feetGrounded, t?.maxSelfPenetrationMeters),
});
scene.setPose(STAND_POSE);
scene.setMode('physics');
scene.applyTorsoImpulse([0, 0, 1.5]);
scene.updatePhysicsConfig({ ground: { friction: 0.05 } });
scene.updatePhysicsConfig({ servoHold: { enabled: true } });
scene.resetPhysics(STAND_POSE);
scene.destroy();

// Node：无渲染物理引擎
const engine = await TonybotPhysicsEngine.create();
const telemetry = engine.step(1 / 60);
engine.dispose();

// 动作与时间轴
const rob = parseRobBuffer(await file.arrayBuffer());
const timeline = new PoseTimeline(
  rob.frames.map((f) => ({ duration: f.durationMs ?? f.duration, pose: f.pose })),
  { loop: true, speed: 1 },
);
const pose = timeline.update(1 / 60);
```

---

## 4. `physics.json` Schema 速查 & 自碰撞清单

### 4.1 顶层字段（[data/physics.json](../data/physics.json)）

| 字段 | 当前值 | 含义 |
|---|---|---|
| `version` | `1` | 配置版本 |
| `units` | `SI: m, kg, s, N*m, rad` | 全库 SI |
| `source` | `glb / generator / note` | 单一事实源与生成器说明 |
| `comments` | `Record<string,string>` | 每个字段的工程注记 |
| `modelHeightMeters` / `modelToMeters` | `0.38` / `0.38` | GLB 1 unit = 0.38 m |
| `gravity` | `[0,-9.81,0]` | m/s² |
| `substepsPerFrame` / `fixedDt` | `4` / `0.004167` | 60 fps × 4 = 240 Hz，dt = 1/240 s |
| `ground` | `{ friction: 0.95, restitution: 0.02 }` | 地面接触材质（Min 组合规则） |
| `fallDetection` | `{ maxTiltDeg: 48, minTorsoHeightMeters: 0.14, cutMotorsOnFall?: true }` | 跌倒判据与断电策略 |
| `bodies` | `17` 项 | 15 视觉刚体 + 2 `ankle_carrier` 过渡载架 |
| `joints` | `16` 项 | 16 路转动副 |

**`bodies[i]`**：`id`、`massKg`、`initialPosition`、`glbFrameNode?`、`glbVisualMesh?`、`meshLocalAabbMin/Max?`、`comOffset?`、`collider{ shape:'box', halfExtents, center, friction, restitution, contactsGround }`。
`comOffset` 独立于碰撞 AABB：电池与主控在胸腔中后部，`torso.comOffset = [-0.000037, 0.275, -0.01]`；缺省回退 `collider.center`。
**`joints[i]`**：`joint`、`servoId`、`bodyA/bodyB`、`anchorA/anchorB`、`axis`、`limitsRad`、`pd{ stiffness, damping, maxForce }`、`glbFrameNode`、`glbServoLocalTranslationModelUnits`。
`maxForce` 是仿真安全裕度（如 LX-16A 实测堵转 1.5–1.7 N·m），**不是实机力矩额定值**。

### 4.2 六组碰撞位掩码表（[rapierEngine.ts](../src/physics/rapierEngine.ts#L46)）

掩码高 16 位为 membership，低 16 位为 filter；`collisionGroups(m, f) = (m << 16 | f) >>> 0`。

| 组 | 常量 | membership | filter（开启自碰撞时） | 含义 |
|---|---|---:|---|---|
| 地面 | `GROUND_MEMBERSHIP` | `0x0001` | `0xffff` | 与所有刚体接触 |
| 躯干 | `TORSO_MEMBERSHIP` | `0x0002` | `groundBit` | 只与地面接触，不与肢体阻挡 |
| 肩载架 | `MOUNT_MEMBERSHIP` | `0x0004` | `groundBit` | 只与地面接触 |
| 左臂 | `L_ARM_MEMBERSHIP` | `0x0008` | `ground \| R_ARM \| L_LEG \| R_LEG` = `0x0071` | 与右臂及双腿互挡 |
| 右臂 | `R_ARM_MEMBERSHIP` | `0x0010` | `ground \| L_ARM \| L_LEG \| R_LEG` = `0x0069` | 与左臂及双腿互挡 |
| 左腿 | `L_LEG_MEMBERSHIP` | `0x0020` | `ground \| L_ARM \| R_ARM \| R_LEG` = `0x0059` | 与双臂及右腿互挡 |
| 右腿 | `R_LEG_MEMBERSHIP` | `0x0040` | `ground \| L_ARM \| R_ARM \| L_LEG` = `0x0039` | 与双臂及左腿互挡 |

> `groundBit` 为 `contactsGround ? 0x0001 : 0`；两个 `ankle_carrier`（`contactsGround:false`）filter 为 0，永不参与接触，避免过渡载架干扰脚掌着地判定。`selfCollision=false` 时所有机器人刚体退回 `collisionGroups(TORSO_MEMBERSHIP, groundBit)`（彼此不碰撞）。

### 4.3 六组 38 对非相邻自碰撞清单（[selfCollision.ts](../src/physics/selfCollision.ts#L16)）

| # | 组 | 对数 | 碰撞对 |
|---:|---|---:|---|
| 1 | 臂 ↔ 躯干 | 4 | `l_forearm↔torso`、`l_upper_arm↔torso`、`r_forearm↔torso`、`r_upper_arm↔torso` |
| 2 | 左臂 ↔ 右臂 | 3 | `l_forearm↔r_forearm`、`l_forearm↔r_upper_arm`、`r_forearm↔l_upper_arm` |
| 3 | 左臂 ↔ 双腿 | 9 | `l_forearm↔l_thigh / l_shin / l_foot / r_thigh / r_shin / r_foot`；`l_upper_arm↔l_thigh / l_shin / l_foot` |
| 4 | 右臂 ↔ 双腿 | 9 | `r_forearm↔r_thigh / r_shin / r_foot / l_thigh / l_shin / l_foot`；`r_upper_arm↔r_thigh / r_shin / r_foot` |
| 5 | 左腿 ↔ 右腿 | 9 | `l_foot↔r_foot / r_shin / r_thigh`、`r_foot↔l_shin / l_thigh`、`l_shin↔r_shin / r_thigh`、`r_shin↔l_thigh`、`l_thigh↔r_thigh` |
| 6 | 非相邻腿 ↔ 躯干 | 4 | `l_shin↔torso`、`r_shin↔torso`、`l_foot↔torso`、`r_foot↔torso` |
| | **合计** | **38** | 相邻父子铰链对已排除，正常关节运动不会误报 |

### 4.4 `glbRig.ts` 运行时重挂（`hip_yaw → ankle_roll`）

旧 GLB 把 ID1/ID9 命名为 `servo_01_r_hip_yaw` / `servo_09_l_hip_yaw` 并置于髋侧摆之上；真机腿部是 5-DOF 串联链
`hip_roll(ID5/13) → hip_pitch(ID4/12) → knee(ID3/11) → ankle_pitch(ID2/10) → ankle_roll(ID1/9)`。
`loadTonybotGlb()` 在解析后执行：

1. 把 `servo_05_r_hip_roll` / `servo_13_l_hip_roll` 的 position 加上旧节点平移，直接挂到 `root`；
2. 旧节点更名为 `servo_01_r_ankle_roll` / `servo_09_l_ankle_roll`，位置与四元数清零；
3. 挂到 `servo_02_r_ankle` / `servo_10_l_ankle` 之下，并将 `mesh_r_foot` / `mesh_l_foot` 挂到该节点；
4. 随后按 `SERVO_LAYOUT` 的 `servo_XX_<joint>` 名称完成 16 路绑定，`AXIS_BY_JOINT` 把 ID1/ID9 声明为 **Z 轴**。

这一步同时保证：FK 视觉层级、物理关节链与 `data/physics.json` 的 `bodyA/bodyB`、`anchorA` 完全对齐； ankle-roll 行程 `±1 rad`。

---

## 5. 验证

```bash
cd packages/tonybot-sim
pnpm test        # 45 项：config 11 / fkGroundAlign 4 / physics 21 / stability 9
pnpm typecheck
pnpm build:lib   # 纯库产物，externalize three / rapier，不含 workbench
pnpm build       # 可预览工作台静态构建（dist-demo）
```

相关文档：[包 README](../README.md)、
[物理建模与仿真架构](../../../knowledge/docs/15-物理建模与仿真架构.md)、
[根 README 文档导航](../../../README.md)。
