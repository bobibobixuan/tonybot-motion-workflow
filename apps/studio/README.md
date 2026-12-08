# Hiwonder Studio (`v0.1.0`)

幻尔机器人（Tonybot / MechDog / LeArm）统一桌面工作台 —— 将 **ESP32 配网与 MicroPython 写入**、**`.rob` 动作工作室（含实验性 USB-HID 连线调舵机）**、以及 **UDP 群控调度中心** 彻底打碎重构为一体的全新工程。

> **明确边界说明**
> - 本项目 **不包含** 实验性 3D 排练台（已按要求剔除）。
> - 硬件分层边界：
>   1. **ESP32 主控板**：运行 MicroPython `main.py`（参考实机验证的 `main(1).py`），负责连接 Wi-Fi 并在 UDP `9025/9027` 收发群控指令后，向底层舵机控制小板转发动作组触发指令。
>   2. **底层舵机控制小板（上位机舵机板）**：存储 `.rob`（`ACT-40` / `EYPT` TEA-32）动作文件并直接驱动 16 路总线舵机；USB-HID 连线调舵机面板当前标注为 **Experimental（实验性）**。

## 三大核心模块

| 模块 | 替代/重构来源 | 核心能力 | 当前验证状态 |
| :--- | :--- | :--- | :--- |
| **1. ESP32 配网与程序写入** | 替代 `Python Editor.exe` | 串口枚举、DTR/RTS 80ms 复位脉冲、Ctrl-C REPL 同步、`main(1).py` 模板生成、分段转义写入 + `os.stat` 字节校验、远程文件管理 | Rust 单测通过；物理串口待实机校验 |
| **2. 动作工作室 (.rob + HID)** | 替代 `Bus Servo Control.exe`（无 3D） | `.rob`（Plain / `EYPT` TEA-32）加解密解析导出、16 路关节滑块/立正基准、200+ 官方动作库检索与片段拼接、安全审计（`<=510` 帧/`0..1000`/`40..1800ms`）、实验性 USB-HID `0x55 0x55` 组包预览与发送 | 编解码/审计/官方库单测通过；HID 实机报文待抓包验证 |
| **3. 群控调度中心** | 全新重写 `GroupControl Studio` | UDP `9025/9027` 广播扫描 (`CMD\|0\|$`)、逐机链路校准（RTT 中位数与自适应重发）、SQLite 内置动作库查询、多步 Cue 时间线演出与全员急停 (`0号立正`) | 协议/校准/调度单测通过；实机联演待现场验证 |

## 工程结构

```text
hiwonder-studio/
├── src/                         # React 19 + TypeScript + Tailwind 前端三栏工作区
├── resources/
│   ├── databases/               # MechDog.db / Tonybot.db / LeArm.db
│   └── tonybot/                 # servo-map.json & 200+ official-actions
├── src-tauri/
│   ├── crates/hiwonder-core/    # 纯 Rust 核心协议库（可独立运行 cargo test）
│   └── src/                     # Tauri 2 桌面命令桥接层
└── 更新日志/
```

## 本地构建与校验

```bash
# 前端类型检查与生产构建
npm install
npm run build

# Rust 核心协议库与单元测试
cd src-tauri
cargo test -p hiwonder-core

# 在本 Linux Devbox 交叉编译 Windows .exe 与 NSIS 安装包
cd ..
npm run build:win
```

Windows 构建产物输出路径：
- 安装包：`src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Hiwonder Studio_0.1.0_x64-setup.exe`（约 5.2 MB，内含 `WebView2Loader.dll` 与 `resources/`）
- 绿色便携执行文件：`src-tauri/target/x86_64-pc-windows-gnu/release/hiwonder-studio.exe`（约 25 MB，需同目录附带 `WebView2Loader.dll` 与 `resources/`）

