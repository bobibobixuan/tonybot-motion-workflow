# Tonybot 知识库导航

本目录是 Tonybot 统一单仓（`admin/tonybot` / `TonybotTool`）的长期知识库。`docs/` 收录编号专题文档；`wondercode/` 为历史 WonderCode 资料（保留不动）。

> 全部技术数字以仓库源码为准：物理参数见 `packages/tonybot-sim/data/physics.json`，舵机映射见 `data/servo-map.json` 与 `packages/tonybot-sim/src/config.ts`，协议见 `apps/studio/src-tauri/crates/hiwonder-core/src/`，数据资产见 `data/official-actions/`。文档与源码冲突时，以源码为准并修正文档。

## 按角色导航

### 新人入门

1. [01-项目总览.md](docs/01-项目总览.md) — 四大子系统与保留目录的角色。
2. [02-动作文件与逆向.md](docs/02-动作文件与逆向.md) — ACT-40 / EYPT 逆向结论。
3. [03-安全模型与约束.md](docs/03-安全模型与约束.md) — 动作安全边界。
4. [06-验证与发布.md](docs/06-验证与发布.md) — 四端验证门禁。
5. [19-常见问题与故障排查.md](docs/19-常见问题与故障排查.md) — 先读「边界声明」与各篇首条。
6. [docs/README.md](docs/README.md) — 全部 01–19 的顺序索引。

### 硬件与协议

1. [16-硬件接线与通信协议总览.md](docs/16-硬件接线与通信协议总览.md) — 双 USB + 机内 UART2 + Wi-Fi、HID/TTL 帧、CMD 5、UDP 9025/9027、TCP 9028、TEA-32。
2. [05-设备控制算法.md](docs/05-设备控制算法.md) — 设备端控制逻辑。
3. [14-servo-layout.md](docs/14-servo-layout.md) — 2026-12 实机物理标定权威版。
4. 外部权威资料：[apps/studio/docs/technical_spec_v0.2.0.md](../apps/studio/docs/technical_spec_v0.2.0.md)。
5. [apps/studio/docs/cli-and-troubleshooting.md](../apps/studio/docs/cli-and-troubleshooting.md) — CLI 子命令与现场排障；知识库侧补充见 [19-常见问题与故障排查.md](docs/19-常见问题与故障排查.md)。

### 仿真与动作研发

1. [15-物理建模与仿真架构.md](docs/15-物理建模与仿真架构.md) — 240 Hz Rapier3D、17 刚体、38 对 OBB SAT、6 工况压测、45 项回归。
2. [13-3D动作预览器规范.md](docs/13-3D动作预览器规范.md) — 旧版 `simulator/` 与现役 `packages/tonybot-sim/` 的边界。
3. [07-动作库目录.md](docs/07-动作库目录.md) — 200 官方动作分类索引 + 8 个原创动作。
4. [04-编舞规范与工作流.md](docs/04-编舞规范与工作流.md)、[08-编舞标准化工作流.md](docs/08-编舞标准化工作流.md)、[10-队列安全动作分组.md](docs/10-队列安全动作分组.md)。
5. [11-Motion-Studio架构规划.md](docs/11-Motion-Studio架构规划.md)、[12-motion-json格式规范.md](docs/12-motion-json格式规范.md)。
6. [custom-actions/README.md](../custom-actions/README.md) — 8 个原创动作的逐项物理验证数据。
7. 外部权威资料：[packages/tonybot-sim/docs/workbench-and-api.md](../packages/tonybot-sim/docs/workbench-and-api.md)。

### 上位机与群控

1. [17-工具链路径与开发指南.md](docs/17-工具链路径与开发指南.md) — 四端构建命令与 `hiwonder-cli` 速查。
2. [16-硬件接线与通信协议总览.md](docs/16-硬件接线与通信协议总览.md) — 群控协议部分。
3. 外部权威资料：[apps/studio/docs/technical_spec_v0.2.0.md](../apps/studio/docs/technical_spec_v0.2.0.md)。
4. [apps/group-control/docs/architecture-and-protocol.md](../apps/group-control/docs/architecture-and-protocol.md) — 群控架构与协议；知识库侧协议速查见 [16-硬件接线与通信协议总览.md](docs/16-硬件接线与通信协议总览.md)。

### Python 与数据资产

1. [09-Python开发指南.md](docs/09-Python开发指南.md) — 三种生成 `.rob` 的方式。
2. [17-工具链路径与开发指南.md](docs/17-工具链路径与开发指南.md) — `tools/python/` 与 `python-toolkit/` 工作根矩阵。
3. [18-数据资产与动作库总览.md](docs/18-数据资产与动作库总览.md) — 全仓资产精确盘点与单一事实源规范。
4. [12-motion-json格式规范.md](docs/12-motion-json格式规范.md)、[07-动作库目录.md](docs/07-动作库目录.md)。
5. 历史资料：[../wondercode-toolkit/](../wondercode-toolkit/)（保留不动，仅作历史参考）。

## 维护约定

1. 新增规则或工作流，先更新对应编号专题，再更新本导航与 `docs/README.md`。
2. 全面盘点见 [18-数据资产与动作库总览.md](docs/18-数据资产与动作库总览.md)；`data/` 为单一事实源。
3. 本知识库不复制源码；协议或物理数字变更时先改源码，再同步文档。
4. 上列外部资料与知识库文档互为补充；源码事实优先，外部资料变更时同步核对本导航。
