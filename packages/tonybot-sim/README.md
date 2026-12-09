# @avorenq/tonybot-sim

Tonybot 的纯 TypeScript 仿真库：Rapier3D **自由刚体**物理（真实质量/质心、重力、脚底摩擦与 16 路 PD 舵机，允许单脚/双脚真实离地与重新着地）、CoM/支撑面准静态分析、`.rob` 动作解析、时间轴播放器，以及不耦合任何前端框架的 Three.js 统一渲染场景。脚底没有磁铁、焊接或“上帝扶正弹簧”；倾倒完全由真实动力学决定。

> 物理与稳定度结果仅供仿真参考，**不是实机安全认证**。

## 文档导航

- [工作台操作手册与核心库 API 参考](./docs/workbench-and-api.md)：Mermaid 架构图、全部工作面板交互、`physics.json` Schema、6 组碰撞位掩码与 38 对自碰撞清单、GLB 运行时重挂说明。
- [物理建模与仿真架构（核心白皮书 15）](../../knowledge/docs/15-物理建模与仿真架构.md)：四项物理建模根因、240 Hz 引擎推导与 Sim-to-Real 证据链。
- [统一单仓总门户](../../README.md)：四大子系统、完整文档导航与原创动作库入口。

## 启动调试工作台

```bash
cd packages/tonybot-sim
pnpm install
pnpm dev          # Vite 默认端口 http://localhost:5173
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
  fkGroundAlign: 'support-foot', // 'support-foot'（默认）| 'torso-locked'
  onTelemetry: (telemetry) => console.log(telemetry?.feetGrounded), // 双脚/单脚/腾空
});
scene.setFkGroundAlign('support-foot'); // FK 支撑脚平贴，躯干自然呈现鞠躬/侧倾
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
4. `contactsGround: false` 的碰撞体（两个 `ankle_carrier`）不参与任何接触，仅用于承载踝俯仰（X）→ 踝侧摆（Z）双轴过渡，避免干扰脚掌与地面接触。
5. 每个刚体可独立配置 `comOffset`（局部米制，缺省回退 `collider.center`）。碰撞几何仍严格贴合 GLB mesh AABB，但真实质心可以独立偏移：电池与主控位于胸腔中后部，使 `torso` 的质心位于胸腔高度、偏后侧。当前标定整机约 `1.5 kg`、立正合成 CoM 约 `19 cm`。
6. 舵机行程采用 LX-824HV / LX-16A 真实 `0–1000 = 0°–240°`（`0.24°/unit`），并采用多轴同步比例插补驱动与 `1e-4 kg·m²` 折算齿轮箱电枢惯量；`maxForce` 留有仿真安全裕度，不是实机力矩额定值。

### 官方动作物理回归

`tests/physics.test.ts` 直接读取 `data/official-actions/actions/` 的真实 JSON，覆盖 `0` 立正、`104` 校准、`10` 鞠躬、`1` 前进、`11` 左侧滑、`17` 大鹏展翅（完整 30 帧 / 10.7 s 开环单脚站立约 6.4 s 并平稳落回双脚）、`51` 左侧踢、`152` 小苹果前 3 秒，以及外力强推倒地与向上冲量离地落回。没有焊接约束，`applyTorsoImpulse` 仍然能真实推倒机器人。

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
pnpm test        # 45 个用例：config 11 / fkGroundAlign 4 / physics 21 / stability 9
                 # 含 17 号大鹏展翅完整开环单脚物理回归与 FK 支撑脚对齐
pnpm typecheck
pnpm build:lib   # 纯库产物，externalize three / rapier，不含 workbench
pnpm build       # 可预览工作台静态构建
```

## 安全边界声明

`StabilityReport.relativeScore`、稳定裕度、平衡/倾倒徽章以及所有物理数值均为**仿真参考值**，
不能替代实机测试、结构强度校核或安全认证。不要据此在真实机器人上执行未经防护的动作。
