# Hiwonder Studio CLI 完整手册与现场构建/排错指南

> 文档版本：v0.2.0-r1　核对日期：2026-12-09
> 核对基准：`apps/studio/src-tauri/crates/hiwonder-core/src/bin/hiwonder-cli.rs`（帮助文本与全部 handler）、`config.rs`、`hid_servo.rs`、`fleet_udp.rs`、`apps/studio/scripts/preflight.py`、`apps/studio/package.json`、`apps/studio/CHANGELOG.md`。
> 全部命令均在 `apps/studio/` 目录下执行；CLI 二进制为 `hiwonder-cli`（Windows 为 `hiwonder-cli.exe`）。

---

## 一、`hiwonder-cli` 完整命令手册

### 0. 通用约定

- 语法：`hiwonder-cli <子命令> [选项...]`；无参数或 `help` / `--help` / `-h` 打印帮助。
- 未知子命令会打印帮助并以退出码 `1` 结束。
- 参数解析为手写 `get_arg_val(args, "--flag")` / `has_flag(args, "--flag")`：
  - 带值参数必须写成 `--flag value`，**不支持 `--flag=value`**。
  - 部分文件类子命令（`audit` / `play` / `flash` / `erase`）同时接受**位置参数**和 `--file`。
- 编译期默认值来自 `config.rs`（修改后需重新 `cargo build`）：

| 常量 | 值 | 影响 |
| :--- | :--- | :--- |
| `DEFAULT_GROUP` | `230` | `flash` / `run` 未传组号时的兜底 |
| **`ROB_FILE`** | **`"1.rob"`** | `flash` 未传 `--file` 时的兜底，**务必显式传 `--file`** |
| `ACK_TIMEOUT_MS` | `2000` | `CMD 5` 逐阶段 ACK 等待；Phase 5 为 `+1000` |
| `SERIAL_BAUD` | `115200` | 串口相关默认波特率（帮助文本同样标注 115200） |

> **编译默认值现状**：CLI 中 `scan` / `dispatch` 的默认参数引用 `fleet_udp::SCAN_TIMEOUT_MS_DEFAULT = 1200`（ms）与 `fleet_udp::DISPATCH_COPIES_DEFAULT = 3`，两个常量已在 `fleet_udp.rs:13-14` 定义；`hiwonder-core` 的 Windows `hidapi` 依赖已启用 `windows-native` feature。Windows 下 `cargo test` **19/19 全绿**、`hiwonder-cli` 编译通过，旧版「常量未定义 / `unresolved import`」的阻塞提示已解除。

### 1. `scan` — 局域网广播扫描

```
hiwonder-cli scan [--ip <广播地址>] [--timeout <毫秒>]
```

| 参数 | 必填 | 默认值 |
| :--- | :--- | :--- |
| `--ip` | 否 | `255.255.255.255` |
| `--timeout` | 否 | `1200`（帮助文本） |

走 `fleet_udp::scan_robots()`（UDP 发 `9027`、收 `9025`，探测载荷 `CMD|0|$`），逐行打印 IP、机型、RTT 与回显。

```bash
hiwonder-cli scan
hiwonder-cli scan --ip 192.0.2.255 --timeout 2000
```

### 2. `dispatch` — 向指定机器人发送动作指令

```
hiwonder-cli dispatch --ip <目标IP> --action <动作编号> [--type <类型>] [--model <机型>] [--copies <次数>] [--delay <毫秒>]
```

| 参数 | 必填 | 默认值 / 说明 |
| :--- | :--- | :--- |
| `--ip` | **是** | 机器人局域网 IP |
| `--action` | **是** | 动作组编号，如 `171` |
| `--type` | 否 | `2`，指令形态 `CMD|2|<action>|$` |
| `--model` | 否 | `Tonybot`；可选 `MechDog` / `LeArm` |
| `--copies` | 否 | `3`（`DISPATCH_COPIES_DEFAULT`） |
| `--delay` | 否 | `35` ms |

```bash
hiwonder-cli dispatch --ip 192.0.2.42 --action 171
hiwonder-cli dispatch --ip 192.0.2.42 --action 21 --model MechDog --type 2 --copies 2 --delay 50
```

### 3. `stop` — 全员/单机急停

```
hiwonder-cli stop [--ip <目标IP>]
```

未指定 `--ip` 时向 `255.255.255.255` 广播 `CMD|2|0|$`。内部固定 `copies=3, delay=25ms`。

```bash
hiwonder-cli stop
hiwonder-cli stop --ip 192.0.2.42
```

### 4. `ports` — 枚举物理串口

```
hiwonder-cli ports
```

调用 `esp32_repl::list_serial_ports()`，打印端口名、类型、VID/PID，并标注 `[ESP32 候选设备]`（CH340/CP2102）。

```bash
hiwonder-cli ports
```

### 5. `probe` — 探测 ESP32 MicroPython REPL

```
hiwonder-cli probe --port <串口> [--baud <波特率>] [--reset]
```

| 参数 | 必填 | 默认值 |
| :--- | :--- | :--- |
| `--port` | **是** | 如 `COM5` / `/dev/ttyUSB0`；也接受首个位置参数 |
| `--baud` | 否 | `115200` |
| `--reset` | 否 | 连接前执行 DTR/RTS 80ms 硬复位 |

成功时打印 REPL 就绪、固件平台、芯片 UID、板载文件列表。

```bash
hiwonder-cli probe --port COM5
hiwonder-cli probe --port COM5 --reset
```

### 6. `upload` — 串口上传文件到 ESP32 并校验

```
hiwonder-cli upload --port <串口> --local <本地文件> [--remote <远程文件>] [--baud <波特率>] [--reset]
```

| 参数 | 必填 | 默认值 |
| :--- | :--- | :--- |
| `--port` | **是** | 串口路径 |
| `--local` | **是** | 本地文件路径 |
| `--remote` | 否 | `main.py` |
| `--baud` | 否 | `115200` |
| `--reset` | 否 | 上传完成后复位 ESP32 |

写入后按字节数与哈希校验，失败以退出码 `1` 结束。

```bash
hiwonder-cli upload --port COM5 --local main.py --remote main.py --reset
```

### 7. `audit` — 本地 `.rob` 解析与安全审计

```
hiwonder-cli audit <文件路径.rob> | --file <文件路径.rob>
```

自动支持 `EYPT` 解密；打印动作名/格式/帧数/总耗时，再调用 `rob_safety::audit_rob_action()` 输出严重错误与警告。

```bash
hiwonder-cli audit 0号立正.rob
hiwonder-cli audit --file "resources/tonybot/rob-files/173号舞狮少年.rob"
```

> Windows PowerShell 中中文文件名建议加引号；编码问题见「三、排错」的 GBK 小节。

### 8. `play` — 串口 REPL 有线实时串流播放

```
hiwonder-cli play <文件路径.rob> [--port <串口>] [--baud <波特率>] [--speed <倍速>] [--repeat <次数>] [--dry-run]
```

| 参数 | 必填 | 默认值 |
| :--- | :--- | :--- |
| 位置参数 / `--file` | **是** | `.rob` 路径 |
| `--port` | 否 | 自动探测唯一 ESP32 候选端口；不唯一则报错要求显式指定 |
| `--baud` | 否 | `115200` |
| `--speed` | 否 | `1.0` |
| `--repeat` | 否 | `1` |
| `--dry-run` | 否 | 只打印前 5 帧的 55B UART 报文预览，不连接硬件 |

```bash
hiwonder-cli play "resources/tonybot/rob-files/9号挥手.rob" --port COM5 --speed 1.0
hiwonder-cli play "resources/tonybot/rob-files/0号立正.rob" --dry-run
```

### 9. `flash` — 烧录 `.rob` 到控制板 Flash（CMD 5）

```
hiwonder-cli flash <文件路径.rob> [--id/--group <0-230>] [--hid <设备路径>] [--dry-run]
```

- 未传文件时使用 `config.rs::ROB_FILE = "1.rob"`——**这是历史遗留默认值，几乎必然不是目标文件，务必显式传 `--file`**。
- 未传组号时使用 `DEFAULT_GROUP = 230`。
- 逐阶段 ACK 超时 `ACK_TIMEOUT_MS = 2000`（Phase 5 为 3000ms）。
- `--dry-run` 只生成 5 阶段报文并校验，不写硬件。

```bash
hiwonder-cli flash --file "resources/tonybot/rob-files/0号立正.rob" --group 0
hiwonder-cli flash --file "resources/tonybot/rob-files/1号前进.rob" --id 5 --dry-run
```

### 10. `erase` — 擦除动作组（CMD 8）

```
hiwonder-cli erase --id <0-230|all> [--hid <设备路径>] [--dry-run]
```

`--group` 与位置参数亦可；`all`（大小写不敏感）映射为 `255`，擦除全板 0-230 组。

```bash
hiwonder-cli erase --id 120
hiwonder-cli erase --id all --dry-run
```

### 11. `unload` — 舵机卸力（CMD 20）

```
hiwonder-cli unload [--hid <设备路径>] [--dry-run]
```

固定对 `1..=16` 全部舵机发送卸力，进入手掰示教状态（只发不读）。

```bash
hiwonder-cli unload
hiwonder-cli unload --dry-run
```

### 12. `read-pos` — 回读 16 路舵机实际角度（CMD 21）

```
hiwonder-cli read-pos [--hid <设备路径>] [--dry-run]
```

`--dry-run` 返回模拟值 500；真机超时 20000ms。输出 ID、原始脉宽与换算角度 `(pos - 500) × 0.24°`。

```bash
hiwonder-cli read-pos
hiwonder-cli read-pos --dry-run
```

### 13. `run` — 运行已固化动作组（CMD 6）

```
hiwonder-cli run --id/--group <0-230> [--hid <设备路径>] [--dry-run]
```

未传组号时兜底 `DEFAULT_GROUP = 230`。

```bash
hiwonder-cli run --group 230
hiwonder-cli run --id 0 --dry-run
```

### 14. `hid-stop` — 停止当前动作（CMD 7）

```
hiwonder-cli hid-stop [--hid <设备路径>] [--dry-run]
```

```bash
hiwonder-cli hid-stop
```

---

## 二、Windows MSVC / 源码构建与打包指南

### 2.1 前置准备

1. **Node.js**（建议 LTS，≥ 20）与 npm。
2. **Rust 工具链**：`rustup` 安装 `x86_64-pc-windows-msvc` target；安装 **Visual Studio Build Tools 2022** 并勾选「使用 C++ 的桌面开发」（MSVC 链接器与 Windows SDK 必需）。
3. **WebView2 Runtime**：Tauri 2 桌面端依赖，Windows 11 通常已内置；离线环境需预装 Evergreen Runtime。
4. Python 3.8+（仅 `scripts/preflight.py` 需要；`pyserial` 用于 ESP32 探针，`hidapi` 可选用于 HID 枚举）。

### 2.2 前端与 Rust 校验

在 `apps/studio/` 下：

```powershell
npm install
npm run check          # tsc --noEmit
npm run build          # tsc --noEmit && vite build
```

在 `apps/studio/src-tauri/` 下：

```powershell
cargo test -p hiwonder-core
```

当前源码共 **19 个 `#[test]`**（详见技术规格 §11.1）。**Windows 实测（2026-12-09）：`cargo test -p hiwonder-core` 19/19 全绿，`hiwonder-cli` 编译通过**；前端 `npm run check && npm run build` 0 错通过。`hiwonder-core` 已补全 Windows `hidapi` 依赖（`features = ["windows-native"]`，见 `crates/hiwonder-core/Cargo.toml:20`）与 `fleet_udp` 默认常量（`SCAN_TIMEOUT_MS_DEFAULT = 1200` / `DISPATCH_COPIES_DEFAULT = 3`，见 `fleet_udp.rs:13-14`）。`catalog.rs` 的 `loads_bundled_catalog_and_servo_map` 在受限沙箱下仍可能因资源目录 `PermissionDenied` 失败；这与协议实现无关，属环境限制。

### 2.3 MSVC 本地构建（推荐）

```powershell
# 调试 profile 下 MSVC 的 -Z7 会触发 D8050（c1.dll 调试记录错误）
$env:CARGO_PROFILE_DEV_DEBUG = "0"

# 必须用 tauri CLI 打包；直接 cargo build 只会装入 devUrl，运行后 WebView 显示 localhost 拒绝连接
npx tauri build --target x86_64-pc-windows-msvc --no-bundle --ignore-version-mismatches
```

- `--ignore-version-mismatches`：跳过前端 `@tauri-apps/api 2.13` 与 Rust `tauri 2.12.5` 之间的版本一致性检查；两者的 API 在本项目中兼容。
- 产物：`src-tauri/target/x86_64-pc-windows-msvc/release/hiwonder-studio.exe`，配套 `hiwonder-cli.exe` 可单独构建：

```powershell
cargo build --manifest-path src-tauri/Cargo.toml -p hiwonder-core --target x86_64-pc-windows-msvc --release --bin hiwonder-cli
```

### 2.4 GNU 交叉编译 / NSIS 安装包（备选）

`package.json` 内置 `build:win` 脚本，走 MinGW GNU target：

```bash
npm run build:win
```

其前置步骤 `build:cli:win` 会：

1. `cargo build ... --target x86_64-pc-windows-gnu --release --bin hiwonder-cli`
2. 拷贝 CLI 到 `src-tauri/binaries/hiwonder-cli-x86_64-pc-windows-gnu.exe` 与 `release/`
3. `tauri build --target x86_64-pc-windows-gnu --bundles nsis`
4. 拷贝 `Hiwonder Studio_0.2.0_x64-setup.exe` 与 `hiwonder-studio.exe` 到 `release/`

需在 Linux/Windows 上预装 `gcc-mingw-w64-x86-64-win32`、`nsis`，并配置 cargo 链接器；`tauri.conf.json` 中 `bundle.resources` 为 `"../resources": "resources"`，`externalBin` 为 `binaries/hiwonder-cli`。

> 仓库不保证随附预编译 `release/*.exe`；分发前请以本地实际构建产物为准。

---

## 三、双 USB 接线与 `preflight.py` 现场排错手册

### 3.1 两条线的正确接法

| 线缆 | 连接对象 | 识别特征 | 用途 |
| :--- | :--- | :--- | :--- |
| **USB 数据线 ①** | ESP32-WROOM-32（大脑） | CH340 / CP2102 虚拟串口，`COMx` / `/dev/ttyUSBx`，115200 8-N-1 | 配网、`main.py` 上传、REPL、有线串流播放、Wi-Fi 群控 |
| **USB 数据线 ②** | MM32F103 舵机板（小脑） | USB-HID，`VID 0x0483 / PID 0x5750`，`usage_page 0x008C / usage 0x0001`（条形码页） | Flash 烧录、手掰示教、零位校准、动作组擦除/运行 |

HID 报文口径：**64 字节逻辑报文 + 1 字节 Report ID `0x00` 前缀 = 65 字节底层缓冲**（`hid_servo.rs::write_frame`）。`hid_servo.rs::HidLink::open()` 会枚举所有 `0x0483:0x5750` 接口，并用 CMD 21 只读探测找出真正可应答的控制接口；找不到时报错「请确认第二条 USB-HID 数据线已连接」。

### 3.2 `preflight.py` 用法与输出

```powershell
python scripts/preflight.py
python scripts/preflight.py --port COM5
```

三段检查：

1. **`[OK]/[FAIL] ESP32 主控板 (Cable 1)`**：找 CH340/CP2102 端口，发 `\x03\r\n` 唤醒 REPL，等待 `>>> `；随后查询 `tonybot.batteryVoltage` 与板载文件数。
2. **`[OK]/[FAIL] MM32 舵机板 (Cable 2)`**：优先 `hidapi` 枚举，失败回退纯 `ctypes` SetupAPI；打印 VID/PID、usage page、句柄是否独占。
3. **`[INFO]/[SKIP] 局域网群控 (UDP 9025)`**：向 `255.255.255.255:9025` 发 `CMD|0|$`。

> **端口现状**：`preflight.py` 的 LAN 探针仍按旧口径只往 **9025** 发送。当前 `fleet_tcp.rs::discover()` 与 group-control 端是「向 **9027** 发送、绑定 **9025** 接收」。若固件只监听 9027，preflight 的 LAN 项会显示 SKIP，属正常现象；请以 `hiwonder-cli scan` 或 TCP 群控视图的发现结果为准。

### 3.3 常见问题与处理

| 现象 | 成因 | 处理 |
| :--- | :--- | :--- |
| `未找到 HID 舵机控制板 (VID 0x0483 / PID 0x5750)` | 第二条 USB-HID 线未接；或接成了 ESP32 的串口线；或接口被官方上位机独占 | 确认两条线分别插入；关闭占用 HID 的 `Bus Servo Control.exe`；设备管理器核对 VID/PID |
| HID `找到设备但打开句柄失败 / 被独占` | 另一进程已打开 HID 接口 | 关闭占用进程后重跑 `preflight.py`；`hiwonder-cli` 真机命令同样需要独占 |
| `串口已打开，但未响应 MicroPython REPL 提示符` | 选错 COM 口；波特率不符；ESP32 未跑 MicroPython；DTR/RTS 复位时序 | 用 `--port` 明确指定；核对 115200；必要时加 `--reset`（CLI `probe`/`upload`） |
| 终端中文文件名/日志乱码 | Windows PowerShell 5.1 默认 OEM 代码页（GBK/936）读写 UTF-8 中文，产生 mojibake；Rust/TS 源码与 `.rob` 文件名均为 UTF-8 | 用 PowerShell 7（`pwsh`）；临时 `chcp 65001`；读写文件显式 `-Encoding UTF8`；不要在 PowerShell 5.1 用 ANSI 方式改 JSON/Markdown |
| 电池电压告警 `[警告: 电池 xxxx mV 偏低，低于 11.8V…]` | `battery_mv < 11800`；低电压下舵机易无力/失步 | 先充电至 > 11.8 V 再做 Flash 烧录或实机播放 |
| CLI `flash` 报找不到 `1.rob` | 未传 `--file`，触发了 `config.rs::ROB_FILE` 默认 `"1.rob"` | 显式传 `--file "<真实路径>"`，或用位置参数 |
| WebView 显示 `localhost 拒绝连接` | 直接 `cargo build` 只装入 `devUrl`，未走 Tauri 打包 | 用 `npx tauri build --target x86_64-pc-windows-msvc --no-bundle --ignore-version-mismatches` |
| MSVC debug 构建报 D8050（`c1.dll`） | `-Z7` 调试记录格式问题 | 设置 `CARGO_PROFILE_DEV_DEBUG=0`，或使用 release 构建 |
| 动作执行异常后机器人姿态错乱 | 动作组中断或帧数据异常 | 优先 `hiwonder-cli hid-stop`（CMD 7），再播放 `0号立正.rob`（`play ".../0号立正.rob" --port COM5`）；TCP 群控侧可触发全员急停（内部即下发 0 号立正 + 800ms） |
| 初次接入需安全基线 | 烧录前需静态审计 | `hiwonder-cli audit "<文件.rob>"`；确认 `violations=0` 后再 `flash` |

### 3.4 建议排错顺序

1. `hiwonder-cli ports` —— 确认 ESP32 COM 口存在。
2. `python scripts/preflight.py --port COM5` —— 一次性看三段链路。
3. `hiwonder-cli probe --port COM5` —— 确认 REPL 与板载文件。
4. `hiwonder-cli audit "<目标.rob>"` —— 静态安全审计。
5. `hiwonder-cli flash --file "<目标.rob>" --group <编号> --dry-run` —— 报文干跑。
6. 去掉 `--dry-run` 真机烧录；`hiwonder-cli run --group <编号>` 验证。
7. 异常时用 `hid-stop` + `0号立正.rob` 恢复。

---

## 相关文档

- [Hiwonder Studio README](../README.md)
- [核心技术规格与逆向工程白皮书](./technical_spec_v0.2.0.md)
- [硬件接线与通信协议总览](../../../knowledge/docs/16-硬件接线与通信协议总览.md)
