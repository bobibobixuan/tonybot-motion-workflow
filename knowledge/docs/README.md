# 文档中心

本目录集中维护 Tonybot 统一单仓（`admin/tonybot` / `TonybotTool`）的编号专题文档 01–19。总导航见 [knowledge/README.md](../README.md)。

> 全部技术数字以仓库源码为准；文档与源码冲突时以源码为准并修正文档。

## 按主题索引

### 入门与总览

1. [01-项目总览.md](01-项目总览.md) — 四大子系统与保留目录角色
2. [02-动作文件与逆向.md](02-动作文件与逆向.md) — ACT-40 / EYPT 逆向结论
3. [03-安全模型与约束.md](03-安全模型与约束.md) — 动作安全边界
4. [04-编舞规范与工作流.md](04-编舞规范与工作流.md) — 从需求到 `.rob`
5. [05-设备控制算法.md](05-设备控制算法.md) — 设备端控制逻辑
6. [06-验证与发布.md](06-验证与发布.md) — 四端验证门禁

### 动作库、编舞与数据

7. [07-动作库目录.md](07-动作库目录.md) — **200 官方动作分类索引 + 8 个原创动作**
8. [08-编舞标准化工作流.md](08-编舞标准化工作流.md) — 标准化 SOP
9. [10-队列安全动作分组.md](10-队列安全动作分组.md) — 多机并排同跳风险分组
10. [11-Motion-Studio架构规划.md](11-Motion-Studio架构规划.md) — 四层架构与路线图
11. [12-motion-json格式规范.md](12-motion-json格式规范.md) — motion.json schema、pose 映射与 0°–240° 刻度
12. [18-数据资产与动作库总览.md](18-数据资产与动作库总览.md) — **全仓资产精确盘点与单一事实源规范**

### 物理仿真与映射

13. [13-3D动作预览器规范.md](13-3D动作预览器规范.md) — 旧版纯 FK 预览器 vs 现役物理工作台
14. [14-servo-layout.md](14-servo-layout.md) — **2026-12 实机物理标定权威版**
15. [15-物理建模与仿真架构.md](15-物理建模与仿真架构.md) — **240 Hz Rapier3D、17 刚体、38 对 OBB SAT、6 工况压测**

### 硬件、工具与排障

16. [09-Python开发指南.md](09-Python开发指南.md) — 三种方式生成 `.rob`
17. [16-硬件接线与通信协议总览.md](16-硬件接线与通信协议总览.md) — 双 USB + UART2 + Wi-Fi、HID/TTL、UDP/TCP、TEA-32
18. [17-工具链路径与开发指南.md](17-工具链路径与开发指南.md) — 四端命令与 Python 工作根矩阵
19. [19-常见问题与故障排查.md](19-常见问题与故障排查.md) — 仿真 / 硬件 / Python / Windows 排障

> 原「动作安全规范」「动作文件逆向说明」「算法指南」「编舞工作流说明」四篇专题保留在本目录，作为上述编号文档的补充正文。

## 外部权威资料

1. 历史 WonderCode 资料：[../../wondercode-toolkit/](../../wondercode-toolkit/)（保留不动）
2. 物理工作台 API：[../../packages/tonybot-sim/docs/workbench-and-api.md](../../packages/tonybot-sim/docs/workbench-and-api.md)
3. 上位机技术规格：[../../apps/studio/docs/technical_spec_v0.2.0.md](../../apps/studio/docs/technical_spec_v0.2.0.md)
4. 上位机 CLI 与排障：[../../apps/studio/docs/cli-and-troubleshooting.md](../../apps/studio/docs/cli-and-troubleshooting.md)
5. 群控架构与协议：[../../apps/group-control/docs/architecture-and-protocol.md](../../apps/group-control/docs/architecture-and-protocol.md)
6. 原创动作专档：[../../custom-actions/README.md](../../custom-actions/README.md)

## 维护约定

1. 新增规则或工作流，先更新对应编号专题，再同步 `../README.md` 导航。
2. 物理/协议数字变更时先改源码（`physics.json`、`config.ts`、`servo-map.json`、Rust crates），再更新对应文档。
3. 两份 `servo-map.json`、两份 `official-actions/schema.md` 必须保持一致。
4. 上列外部资料与编号文档互为补充；源码事实优先，外部资料变更时同步核对本索引。
