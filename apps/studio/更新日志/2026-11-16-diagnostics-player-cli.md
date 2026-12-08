# 2026-11-16 · 补齐独立通信 CLI、舞蹈播放器、自定义编号直发与统一设备自检

## 变更背景
根据对 `Hiwonder Studio`（`v0.1.0`）真实能力的客观审计，针对“无独立通信 CLI、无整段舞蹈播放预览、探测分散无自检汇总、群控无法自定义动作编号”等断点，落地关键工程补齐。

## 新增功能与修复项

1. **独立通信 CLI `hiwonder-cli` (`src-tauri/crates/hiwonder-core/src/bin/hiwonder-cli.rs`)**:
   - `hiwonder-core` 新增二进制目标 `hiwonder-cli`，支持在终端以纯命令行无头模式运行：
     - `hiwonder-cli scan`: 局域网 UDP 广播扫描在线机器人
     - `hiwonder-cli dispatch --ip <IP> --action <ID>`: 直发指定动作编号到指定设备，终端标准输出明确回显 `[OK] 写入成功：已成功向 <IP> 触发动作 #<ID>`
     - `hiwonder-cli stop`: 发送全员急停指令 (`CMD|2|0|$`)
     - `hiwonder-cli ports`: 枚举物理串口并识别 ESP32
     - `hiwonder-cli probe --port <PORT>`: 探针检测 MicroPython REPL 与板载文件
     - `hiwonder-cli upload`: 串口写入文件并调用 `os.stat` 校验哈希
     - `hiwonder-cli audit <FILE.rob>`: 本地解析 `.rob`（含 EYPT 解密）并执行 16 路舵机角度与跳变安全审计
   - 验证：通过 `cargo build -p hiwonder-core --bin hiwonder-cli` 编译，并通过实机测试 171/172/173 号 `.rob` 审计、急停与直发回显。

2. **群控控制台自定义动作编号直发 (`FleetSchedulerView.tsx`)**:
   - 在即时群发控制台上方新增“自定义编号直发”面板，允许用户输入任意数字动作号（如 `171`、`172`）与动作类型，一键调用 `fleet_dispatch_command` 群发给当前机型，脱离 SQLite 预置动作按钮限制。

3. **动作工作室连续舞蹈时序播放器 (`ActionStudioView.tsx`)**:
   - 动作工作室新增“舞蹈时序播放器”控制栏，支持播放（Play）、暂停（Pause）、停止重置（Stop）、循环（Loop）、多倍速（0.5x~2.0x）与时序进度条（当前秒数/总秒数）。
   - 播放时按帧持续时间递增帧索引，实时驱动 16 路关节滑块运动，直观展现连续舞蹈效果。

4. **统一“设备自检总览”中心 (`DiagnosticsView.tsx`, `App.tsx`)**:
   - 顶栏新增第 4 个主工作区标签页「设备自检总览」。
   - 提供“执行全系统一键自检”功能，并行/有序检测 ESP32 串口 REPL、USB-HID 舵机板与 UDP 局域网广播在线状态。
   - 输出统一的三链路健康卡片与实时诊断日志流，并支持将新扫描到的机器人“一键导入台账”。
