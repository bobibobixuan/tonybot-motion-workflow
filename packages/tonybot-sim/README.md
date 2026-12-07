# @avorenq/tonybot-sim

Tonybot 的纯 TypeScript 仿真库：Rapier3D 刚体物理、CoM/支撑面准静态分析、`.rob` 动作解析、时间轴播放器，以及不耦合任何前端框架的 Three.js 统一渲染场景。

> 物理与稳定度结果仅供仿真参考，**不是实机安全认证**。

## 启动调试工作台

```bash
cd packages/tonybot-sim
pnpm install
pnpm dev          # http://localhost:5173
```

Vite dev/preview 中间件直接映射仓库中的单一事实来源，**不复制** GLB 或 200 个官方动作 JSON：

- `/tonybot-assets/tonybot_rigged.glb` → `../../simulator/assets/tonybot_rigged.glb`
- `/tonybot-data/...` → `../../data/...`（`servo-map.json`、`official-actions/index.json`、`categories.json`、`actions/*.json`）

工作台提供 FK/Rapier3D 双模式、CoM 叠层、.rob 拖拽解析、7 组标定姿态、200 个官方动作、16 路舵机滑块、实时物理遥测 HUD、时间轴播放器和物理参数热调面板。

## 核心 API

```ts
import {
  TonybotScene, TonybotPhysicsEngine, analyzeStability,
  parseRobBuffer, PoseTimeline, STAND_POSE,
} from '@avorenq/tonybot-sim';

// 浏览器：独立渲染场景（纯 TS，Vue / Vanilla / Creator 均可直接用）
const scene = new TonybotScene(viewport, {
  modelUrl: '/tonybot-assets/tonybot_rigged.glb',
  mode: 'fk',                 // 'fk' | 'physics'
  visualScale: 15.0,
  showPhysicsOverlay: true,
  onTelemetry: (telemetry) => console.log(telemetry?.torsoTiltDeg),
});
scene.setPose(STAND_POSE);
scene.setMode('physics');      // 延迟创建 Rapier 引擎，按当前目标姿态初始化
scene.applyTorsoImpulse([0, 0, 1.5]);
scene.updatePhysicsConfig({ ground: { friction: 0.05 } });
scene.resetPhysics(STAND_POSE);
scene.destroy();               // 释放 GLB / 叠层 / 引擎 / WebGL 资源

// Node / 浏览器：无渲染的物理引擎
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

`PhysicsConfigPatch` 支持热调 `gravity`、`ground.friction/restitution`、`stiffnessScale`、
`dampingScale`、`pd`、`fallDetection.cutMotorsOnFall`（默认 `true`，设为 `false` 可在倒地后保持舵机通电以测试俯卧撑/起身）。

## 校准 `data/physics.json`

1. 在工作台「物理标定」页拖动重力、地面摩擦、PD 刚度/阻尼、推力冲量滑块；参数即时作用于运行中的 Rapier 世界。
2. 用「前推测试 / 侧推测试」观察 HUD 中的倾角、CoM、稳定裕度与左右脚接地状态。
3. 点击「导出当前 physics.json」下载当前配置，覆盖 `data/physics.json` 后运行 `pnpm test` 回归。
4. `contactsGround: false` 的碰撞体（两个 `hip_yaw_carrier`）不参与任何接触，避免倒地时干扰躯干/大腿着地。

## 从 GLB 重新生成几何

`data/physics.json` 中的 16 个舵机枢轴平移与 15 个 mesh 的局部 AABB 全部来自权威 GLB。若替换了模型：

```bash
cd packages/tonybot-sim
node tools/generate-physics-from-glb.mjs
pnpm test && pnpm typecheck
```

生成器读取 `../../simulator/assets/tonybot_rigged.glb`，按 `modelToMeters = 0.38` 换算为 SI 单位，保留 6 位小数。

## 验证

```bash
pnpm test        # 24 个用例（含 3 个新增物理用例）
pnpm typecheck
pnpm build:lib   # 纯库产物，externalize three / rapier，不含 workbench
pnpm build       # 可预览工作台静态构建
```

## 安全边界声明

`StabilityReport.relativeScore`、稳定裕度、平衡/倾倒徽章以及所有物理数值均为**仿真参考值**，
不能替代实机测试、结构强度校核或安全认证。不要据此在真实机器人上执行未经防护的动作。
