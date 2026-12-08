# PUSH 规则

本项目分类：**A（双推）**

- `origin`（Gitea 主仓库）：`https://code.avorenq.com/admin/tonybot`（SSH：`git@code.avorenq.com:admin/tonybot.git`）
- `github`（GitHub 公开仓库）：`https://github.com/bobibobixuan/TonybotTool`
- 推送前请确保：
  - 不提交 `node_modules/`、`dist/`、`release/`、`target/`、`*.exe`、`*.apk`、`*.zip`、内网私密信息或运行日志；
  - `packages/tonybot-sim` 测试全绿（`pnpm test`）；
  - 新增 `.rob` 动作已通过 `sim-action.mjs --strict-hardware` 零穿模与硬件包络检验。
- 旧归档仓库（`admin/bot`、`admin/hiwonder-studio`、`admin/group-control-pc`）保留历史只读参考，新开发统一在统一仓库进行。
