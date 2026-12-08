# 2026-11-13 · 推送至 Avorenq Code 并打包 Windows 笔记本安装依赖

- 响应用户需求：「推送这个仓库到avorenq code 带编译依赖，我要给我的笔记本装」。
- 在 Avorenq Code（Gitea）创建远端仓库 `admin/hiwonder-studio`：
  - 访问入口：`https://code.avorenq.com/admin/hiwonder-studio`（局域网：`http://192.168.3.133:30000/admin/hiwonder-studio`）。
  - Git 远端地址：`http://192.168.3.133:30000/admin/hiwonder-studio.git`（配置为 `origin`）。
- 纳管编译依赖与 Windows 产物：
  - 调整 `.gitignore`，解除了对 `dist/` 与 `node_modules/` 的忽略，保持 `src-tauri/target/` 忽略（避免 1.5GB 中间临时文件污染）。
  - 在 `release/` 目录归档已交叉编译通过的 Windows 产物：
    - `Hiwonder Studio_0.1.0_x64-setup.exe`（5.16 MiB NSIS 安装包）
    - `hiwonder-studio.exe`（25 MiB 独立可执行程序）
    - `WebView2Loader.dll`
    - `release/README.md`（Windows 安装与便携启动说明文档）
  - 内置前端构建结果 `dist/`（312 KiB）及完整依赖 `node_modules/`（146 MiB）。
- 在 Gitea 上发布 Release `v0.1.0` 并附带 Windows 安装包与免安装执行文件下载。
