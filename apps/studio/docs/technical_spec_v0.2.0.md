# Hiwonder Studio v0.2.0 核心技术规格与逆向工程白皮书

> **文档版本**：v0.2.0-r2（规格纠错版）
> **原始编写日期**：2026-11-16　**本次核对日期**：2026-12-09
> **核对基准（唯一事实来源）**：
> - `apps/studio/src-tauri/crates/hiwonder-core/src/rob_codec.rs`（`.rob` 格式与 TEA-32）
> - `apps/studio/src-tauri/crates/hiwonder-core/src/hid_servo.rs`（HID 报文与 CMD 表）
> - `apps/studio/src-tauri/crates/hiwonder-core/src/fleet_tcp.rs`（TCP 9028 协议）
> - `apps/studio/src-tauri/crates/hiwonder-core/src/fleet_udp.rs`（UDP 9027/9025 默认常量）
> - `apps/studio/src-tauri/crates/hiwonder-core/Cargo.toml`（Windows `hidapi` / `windows-native`）
> - `apps/studio/src-tauri/crates/hiwonder-core/src/bin/hiwonder-cli.rs` / `config.rs`（CLI 与编译期默认值）
> - `apps/studio/src/components/TonybotSim3DViewport.tsx` / `vite.config.ts`（3D 物理视口与 GLB 直连/拷贝）
> - `packages/tonybot-sim/src/config.ts`（`SERVO_RANGE_DEG = 240`，0.24°/unit）
> - `apps/studio/scripts/preflight.py`（现场自检探针）
> - `tools/python/rob_crypto.py`（Python 侧 TEA-32 交叉验证）
>
> **验证边界**：本版仅对当前源码与现场资产做逐条核对与规格纠错；涉及真机的历史验收记录保留为「历史记录（未复测）」，不代表本次重新完成物理验证。Windows 平台 `cargo test` 19/19 全绿属软件层实测，不等同真机验收。

---

## 目录

1. [系统总体拓扑与双脑硬件架构](#1-系统总体拓扑与双脑硬件架构)
2. [MM32F103 舵机控制板底层通信协议规约](#2-mm32f103-舵机控制板底层通信协议规约)
3. [16MB Flash 动作组固化烧录协议（CMD 5）五阶段状态机](#3-16mb-flash-动作组固化烧录协议cmd-5-五阶段状态机)
4. [手掰示教工作流与关节电位器回读（CMD 20 & 21）](#4-手掰示教工作流与关节电位器回读cmd-20--21)
5. [硬件零位偏差校准与永久保存（CMD 22 / 23 / 24）](#5-硬件零位偏差校准与永久保存cmd-22--23--24)
6. [动作组擦除协议（CMD 8）](#6-动作组擦除协议cmd-8)
7. [`.rob` 二进制文件格式与 TEA-32 对称加密](#7-rob-二进制文件格式与-tea-32-对称加密)
8. [动作资产索引（现场统计）](#8-动作资产索引现场统计)
9. [TCP 9028 实时群控协议](#9-tcp-9028-实时群控协议)
10. [桌面端 GUI 与 CLI 架构演进](#10-桌面端-gui-与-cli-架构演进)
11. [软件验证与现场自检边界](#11-软件验证与现场自检边界)
12. [历史缺陷与修复记录（未复测）](#12-历史缺陷与修复记录未复测)
13. [真实 UART 总线协议格式逆向成果](#13-真实-uart-总线协议格式逆向成果)

---

## 1. 系统总体拓扑与双脑硬件架构

幻尔 Tonybot 人形机器人采用**双脑分布式异构架构**：上位机与机器人之间**并非共用单根线缆**，而是通过两条各自独立的物理 USB 数据线分别直连两块主板。

```
+-----------------------------------------------------------------------------------------------+
|                                     PC 上位机 / 开发者环境                                     |
|              Hiwonder Studio v0.2.0 (GUI 桌面端)   /   hiwonder-cli (独立通信与烧录 CLI)       |
+------------------------------+-------------------------------+--------------------------------+
                               |                               |
       【物理 USB 数据线 ①】    |                               |    【物理 USB 数据线 ②】
    (USB-to-Serial 虚拟串口)   |                               |       (原生 USB-HID 接口)
    波特率 115200, 8-N-1       |                               |       VID:0x0483, PID:0x5750
                               v                               v
+----------------------------------------------+      +-----------------------------------------+
| ESP32-WROOM-32 主控主板 (大脑 / 网络与业务)   |      | MM32F103 16路总线舵机驱动小板 (小脑/硬件) |
| - MicroPython 实时控制运行时                 |      | - 16MB SPI Flash 动作组存储芯片         |
| - Wi-Fi AP/STA 双模网卡 (UDP 9025/9027)      |      | - 16 路串行总线舵机驱动并联总线         |
| - 板载 CH340/CP2102 串口转 USB               |      | - 手掰示教 ADC 电位器采样与卸力逻辑     |
|                                              |      | - 硬件零位校准与偏差固化存储            |
| [UART2 TX2=IO17] ----------------------------+------+-> [UART RX] (TTL 电平 115200)           |
| [UART2 RX2=IO16] <---------------------------+------+-- [UART TX]                             |
+----------------------------------------------+      +--------------------+--------------------+
      (机身内部板间串口通信总线，用于脱机自主运行与 Wi-Fi 群控透传)          |
                                                                           v
                                                      +-----------------------------------------+
                                                      | 16x 幻尔高压串行总线伺服舵机 (LX-824HV)  |
                                                      | - 单线半双工异步串行总线 (TTL 115200)    |
                                                      | - 内部减速齿轮箱与位置采样电位器        |
                                                      +-----------------------------------------+
```

### 关键接口与接线定义

1. **上位机 ➔ ESP32（USB 数据线 ①，独立串口线）**：
   - 物理接口：Micro-USB / Type-C，直通 ESP32 板载 USB 转串口芯片（CH340 或 CP2102）。
   - 驱动类型：虚拟串口（`COM5`、`/dev/ttyUSB0` 等）。
   - 功能范畴：ESP32 固件烧录、Wi-Fi/BLE 配网参数下发、MicroPython REPL 交互、板载脚本上传与管理。
2. **上位机 ➔ MM32 舵机驱动板（USB 数据线 ②，独立 HID 线）**：
   - 物理接口：Mini-USB / Type-C，直通 MM32F103C8T6 原生全速 USB。
   - 驱动类型：USB-HID（免驱），`VID = 0x0483`，`PID = 0x5750`。
   - 端点配置：双向中断端点；**HID 报告 ID 0x00 + 64 字节负载 = 65 字节底层缓冲**（详见 §2.1）。
   - 功能范畴：16MB Flash 动作组分块烧录（`CMD 5`）、手掰示教回读（`CMD 20/21`）、零位偏差校准（`CMD 22/23/24`）、动作组擦除（`CMD 8`）。
3. **机身内部板间总线（第 3 条链路，非上位机连线）**：TTL 异步串口，115200 8-N-1；ESP32 `IO17 (TX2)` → MM32 `RX`，ESP32 `IO16 (RX2)` ← MM32 `TX`。协议与 USB-HID 共用 `0x55 0x55` 帧体系（见 §13）。

---

## 2. MM32F103 舵机控制板底层通信协议规约

### 2.1 基础帧格式与 HID 报文长度口径

所有发往 MM32F103 的指令（无论经 USB-HID 还是 TTL 串口）均遵循：

```
+---------+---------+--------+---------+----------------------+
| 0x55    | 0x55    | Length | CMD     | Payload...           |
| 1 Byte  | 1 Byte  | 1 Byte | 1 Byte  | (Length - 2) Bytes   |
+---------+---------+--------+---------+----------------------+
```

- **帧头**：固定 `0x55, 0x55`（`hid_servo.rs::FRAME_HEADER`）。
- **长度**：`Length = 2 + sizeof(Payload)`，即自 `CMD` 起至载荷末尾的字节数（`build_frame` 中 `v[2] = (v.len() - 2) as u8`）。
- **HID 长度口径（重要）**：`hid_servo.rs::write_frame()` 的底层缓冲是 **65 字节**：`report[0] = 0x00` 为 **HID Report ID**，真正的逻辑报文（最多 64 字节）放在 `report[1..]`。因此：
  - **64 字节 = 逻辑 HID 报文上限**（`write_frame` 校验 `frame.len() > 64` 即拒绝）；
  - **65 字节 = 实际 `hidapi::write()` 写出的底层缓冲**；
  - 读取侧兼容「带 Report ID 前缀」与「不带前缀」两种输入报告：`buf[0..2] == 55 55` 时整段取用，否则若 `buf[1..3] == 55 55` 则丢弃首字节 Report ID。
  - 注：`build_frame()` 的参数上限为 158 字节，但受 64 字节逻辑报文窗口限制，实际下发帧仍须 ≤ 64 字节；`CMD 5` Phase 4 的 16 舵机帧为 59 字节，恰好落在该窗口内。

### 2.2 核心操作码表

| 命令字 | 十六进制 | 官方功能名称 | 说明 |
| :--- | :--- | :--- | :--- |
| `CMD_SERVO_MOVE` | `0x03` | 多舵机驱动 | 实时驱动若干舵机在指定时间内转到目标脉宽 |
| `CMD_ACTION_DOWNLOAD` | `0x05` | 动作组烧录 | 5 阶段状态机，写入板载 16MB Flash |
| `CMD_ACTION_GROUP_RUN` | `0x06` | 运行动作组 | 从 Flash 读取并运行指定编号动作组 |
| `CMD_ACTION_GROUP_STOP` | `0x07` | 停止动作组 | 立即中止当前动作组 |
| `CMD_ACTION_ERASE` | `0x08` | 擦除动作组 | `255` 表示全板擦除 |
| `CMD_SERVO_UNLOAD` | `0x14` | 舵机掉电卸力 | 关闭 PWM，进入手掰示教 |
| `CMD_SERVO_POS_READ` | `0x15` | 读取舵机位置 | 读取电位器采样值（0~1000） |
| `CMD_SERVO_OFFSET_WRITE` | `0x16` | 写入零位偏差 | 固化到 Flash |
| `CMD_SERVO_OFFSET_READ` | `0x17` | 读取零位偏差 | 回读已保存偏差 |
| `CMD_SERVO_OFFSET_ADJUST` | `0x18` | 动态微调偏差 | 实时调整，掉电不保存 |

---

## 3. 16MB Flash 动作组固化烧录协议（CMD 5）五阶段状态机

`build_flash_download_packets()` 与 `execute_flash_download_with_timeout()` 实现如下状态机（动作帧数限制 **1..=510**）：

```
+-----------+       +-----------+       +-----------+       +-----------+       +-----------+
|  Phase 1  | ----> |  Phase 2  | ----> |  Phase 3  | ----> |  Phase 4  | ----> |  Phase 5  |
| 组块初始化 |       |  分页配置  |       | 块索引映射 |       | 稠密帧下发 |       | 固化提交   |
+-----------+       +-----------+       +-----------+       +-----------+       +-----------+
```

分块计算：`num_chunks = ceil(total_frames / 255)`，每块最多 255 帧。

- **Phase 1（握手）**：`55 55 LEN 05 01 actGroup [chunk_size...]`；逐块声明帧数，末块为余数。
- **Phase 2（分页配置）**：`55 55 06 05 02 actGroup num_chunks 00`。
- **Phase 3（块索引映射）**：`55 55 LEN 05 03 actGroup 00 [0,1,...,num_chunks-1]`。
- **Phase 4（逐帧下发）**：`55 55 LEN 05 04 actGroup chunk_idx step_idx 16 time_l time_h (id, pos_l, pos_h) × 16`。
  - 单帧报文共 **59 字节**：11 字节前置（`55 55 LEN 05 04 actGroup chunk_idx step_idx 16 time_l time_h`）+ `16 × 3 = 48` 字节舵机三元组。
  - 源码用 `p4[2] = (p4.len() - 2) as u8` 回填 `LEN`，因此 `LEN = 57`；整包 59 字节落在 64 字节逻辑 HID 报文窗口内。
  - 每帧 16 路 `id=1..16`，位置 0~1000 小端 `u16`。
- **Phase 5（提交）**：`55 55 04 05 05 actGroup`；超时为 `ACK_TIMEOUT_MS + 1000`（默认 3000ms）。

`dry_run` 模式只生成报文不写硬件；非 Windows 平台真机烧录直接返回错误，只能用 `--dry-run` 校验。逐阶段 ACK 校验 `payload[3] == 0x05` 且 `payload[4] == phase`。

---

## 4. 手掰示教工作流与关节电位器回读（CMD 20 & 21）

- **CMD 20 / 0x14 卸力**：`55 55 LEN 14 count id1..idN`，只发不读（`cmd_send`）。CLI `unload` 固定对 `1..=16` 全部舵机卸力。
- **CMD 21 / 0x15 回读**：`55 55 LEN 15 count id1..idN`；应答 `55 55 LEN 15 count (id, pos_l, pos_h)...`，位置为小端 `u16` 并截断到 ≤1000。源码 `execute_hand_teaching_capture()` 使用 **20000ms** 超时（对齐官方上位机），一次最多回读 40 路。

---

## 5. 硬件零位偏差校准与永久保存（CMD 22 / 23 / 24）

| 命令 | 十六进制 | 方向 | 报文 / 说明 |
| :--- | :--- | :--- | :--- |
| `CMD_SERVO_OFFSET_ADJUST` | `0x18` | 发 | `55 55 05 18 servo_id offset_lo offset_hi`，`offset` 为 `i8` 经 `i16` 小端编码；实时生效，掉电丢失 |
| `CMD_SERVO_OFFSET_WRITE` | `0x16` | 发 | `55 55 LEN 16 count id1..idN`（`LEN = 3 + count`），把当前偏差固化到 Flash；GUI 一次传入多个舵机 ID |
| `CMD_SERVO_OFFSET_READ` | `0x17` | 发/收 | 请求 `55 55 LEN 17 count id1..idN`；应答 `55 55 LEN 17 count (id, offset_i8)...`（3000ms 超时） |

---

## 6. 动作组擦除协议（CMD 8）

- 单组：`55 55 03 08 actGroup`（`0..=230`）。
- 全板：`55 55 03 08 FF`（`255`，擦除 0-230 全部动作组）；`ack_timeout = 3000ms`。

---

## 7. `.rob` 二进制文件格式与 TEA-32 对称加密

> 本节按 `rob_codec.rs` 逐字段重写，取代旧版白皮书中的 `ACT-40PLAIN / ACT-40EYPT` 12 字节头、40 字节帧等错误描述。

### 7.1 文件头（16 字节）

| 偏移 | 长度 | 字段 | 取值与说明 |
| :--- | :--- | :--- | :--- |
| `0x00` | 6 B | Magic | ASCII `ACT-40`（`MAGIC = b"ACT-40"`） |
| `0x06` | 2 B | `frame_count` | 小端 `u16`，帧数 |
| `0x08` | 4 B | `tag` | `00 00 00 00` = 明文（`RobTag::Plain`）；`EYPT` = TEA 密文（`RobTag::Eypt`） |
| `0x0C` | 2 B | `version` | 小端 `u16`，由 `official_to_rob_action()` 写为 `2` |
| `0x0E` | 2 B | `reserved` | 小端 `u16`，通常 `0` |

文件总长严格为 `16 + frame_count × 248` 字节；长度不符即报错。

### 7.2 帧结构（每帧 248 字节）

| 偏移（帧内） | 长度 | 字段 | 说明 |
| :--- | :--- | :--- | :--- |
| `+0x00` | 2 B | `duration_ms` | 小端 `u16`，本帧运行时长（毫秒） |
| `+0x02` | 2 B | `marker` | 小端 `u16`，固定 `0x5555`（`FRAME_MARKER`），校验不符即拒绝 |
| `+0x04` | 2 B | `reserved_a` | 小端 `u16` |
| `+0x06` | 2 B | `reserved_b` | 小端 `u16` |
| `+0x08` | 240 B | 40 通道 × 6 B | 每通道 3 个小端 `u16` 字 `[w0, w1, w2]` |

- **通道布局**：`TOTAL_CHANNELS = 40`，其中 `ACTIVE_SERVOS = 16`。
  - `ch 0..15`（16 个有效舵机通道）：`w0` = 舵机目标（0..1000），`w1 = w2 = 0`。
  - `ch 16..39`（24 个 filler 通道）：默认 `[0x5555, 0, 0]`（`default_filler_channels()`）。
- **帧长验证**：`8 + 40 × 6 = 248` 字节（`FRAME_SIZE = 248`）。

### 7.3 TEA-32 参数与密钥（关键纠错）

| 参数 | 正确值 | 说明 |
| :--- | :--- | :--- |
| 算法 | 标准 32 轮 TEA | `TEA_ROUNDS = 32` |
| `DELTA` | `0x9E3779B9` | 黄金分割常数 |
| `Key[0]` | `0x00003D09`（15625） | 小端 `u32` |
| `Key[1]` | `0x00000017`（23） | 小端 `u32` |
| `Key[2]` | `0x00001CCD`（7373） | 小端 `u32` |
| **`Key[3]`** | **`0x3B7B8488`（十进制 997950600）** | **旧版白皮书误写为 `0x3B7DE168`，已纠错** |

- Rust 侧：`TEA_KEY: [u32; 4] = [0x0000_3D09, 0x0000_0017, 0x0000_1CCD, 0x3B7B_8488]`
- Python 侧：`tools/python/rob_crypto.py` 的 `ENCRYPT_ARRAY = (0x00003D09, 0x00000017, 0x00001CCD, 0x3B7B8488)`，两侧完全一致。

> 注意：十进制 `997950600` 与 `0x3B7B8488` 等价；`0x3B7DE168` 是错误值（等于 998105192），切勿再引用。

### 7.4 加密范围

- **仅加密文件头之后的 payload**，即 `data[16:]`；**16 字节文件头不参与 TEA**。
- payload 按每 8 字节切块，每块拆成两个小端 `u32`（`v0`, `v1`），逐块做 32 轮 TEA 加/解密后写回。
- `transform_payload()` 强制要求 `payload.len() % 8 == 0`；因 `248 = 8 × 31`，`frame_count × 248` 恒为 8 的倍数，合法文件天然满足该条件。
- `eypt_bytes` 的 `[8..12]` 必须为 `EYPT`，且 `[16..]` 与明文文件不同；解密后 `duration_ms` / `pose` 与明文一致（由 `tea_block_roundtrip_and_rob_codec_roundtrip` 单测覆盖）。

核心解密逻辑（`tea_decrypt_block`，与源码逐行对应）：

```rust
pub fn tea_decrypt_block(v: &mut [u32; 2]) {
    let mut v0 = v[0];
    let mut v1 = v[1];
    let mut sum: u32 = TEA_DELTA.wrapping_mul(TEA_ROUNDS);
    for _ in 0..TEA_ROUNDS {
        v1 = v1.wrapping_sub(((v0 << 4).wrapping_add(TEA_KEY[2]))
            ^ (v0.wrapping_add(sum)) ^ ((v0 >> 5).wrapping_add(TEA_KEY[3])));
        v0 = v0.wrapping_sub(((v1 << 4).wrapping_add(TEA_KEY[0]))
            ^ (v1.wrapping_add(sum)) ^ ((v1 >> 5).wrapping_add(TEA_KEY[1])));
        sum = sum.wrapping_sub(TEA_DELTA);
    }
    v[0] = v0; v[1] = v1;
}
```

---

## 8. 动作资产索引（现场统计）

> 统计口径：`apps/studio/resources/` 目录现场枚举，核对日期 2026-12-09。**旧版白皮书 §8 的 14 个示例文件名在目录中并不存在，已全部剔除**。

### 8.1 `resources/tonybot/rob-files/`（现场 102 个文件）

- **101 个 `.rob` 文件**（历史误留备份 `0号立正.rob.bak_被展翅覆盖` 已于 v0.8.0 仓库整理时清理）。
- 其中 **78 个**采用官方编号命名（`N号...rob`，如 `0号立正.rob`、`1号前进.rob`、`173号舞狮少年.rob`）。
- 其余 **23 个**为自定义 / 测试 / 草稿命名，不应被误列为「官方动作」：

```
1.2.rob      1.3.rob      1.5版.rob    111.rob      2.2.rob
2.5.rob      2222.rob     234.rob      3.3.rob      333.rob
444.rob      555.rob      666.rob      777.rob      888.rob
999.rob      不知道.rob    举手.rob      展翅.rob      扭腰.rob
改了吗.rob    第1版.rob    锤胸.rob
```

- 另有 `48号介绍动作 - 副本.rob` 属于编号命名的副本文件；`16号下蹲 .rob` 文件名含尾随空格，UI 检索时需留意。

### 8.2 已从旧版白皮书剔除的 14 个不存在示例文件名

```
3号左转.rob        4号右转.rob         170号听我说谢谢你.rob  171号极乐净土.rob
172号千灯之约.rob  174号科目三.rob      20号右冲拳.rob        21号左冲拳.rob
25号右踢腿.rob     26号左踢腿.rob      13号招手.rob          14号挥手.rob
15号比心.rob       16号鼓掌.rob
```

> 旧版所称「101 款官方动作 + 5 类精确数量（24/35/22/15/5）」无现场依据，本版不再沿用；改用上述「78 编号 + 23 自定义」的真实构成。

### 8.3 `resources/tonybot/official-actions/`

| 路径 | 数量 | 说明 |
| :--- | :--- | :--- |
| `actions/*.json` | **200** | 官方动作 JSON 数据库（主索引源） |
| `index.json` | 1 | 动作索引 |
| `categories.json` | 1 | 分类表 |
| `schema.md` | 1 | 动作 JSON schema 说明 |

另有 `resources/tonybot/servo-map.json`（16 路舵机映射）。

### 8.4 `resources/databases/`（3 份 SQLite DB）

`Tonybot.db`、`MechDog.db`、`LeArm.db`。经 SHA-256 比对，三份 DB 与 `apps/group-control/group_control_pc/databases/` 下同名文件**逐字节一致**（同源资产，非各自维护的副本）。`catalog.rs` 按 `SELECT id, title, title_en, title_tw, action, type FROM command ORDER BY type, id` 读取。

---

## 9. TCP 9028 实时群控协议

> 依据 `fleet_tcp.rs`。该模块对接运行 TCP+ACK 固件的 ESP32（端口 **9028**），与 UDP 9025/9027 群控是两条独立链路，互不替代。

### 9.1 设备发现（UDP）

- 发送 `CMD|0|$` 到 `255.255.255.255:9027`；因 Windows 常丢弃受限广播，另对台账中已知 IP 所在 `/24` 网段逐地址单播探测（`1..254`）。
- 接收侧解析形如 `GROUP|Tonybot<MAC>...|END` 的回复，取 `GROUP|Tonybot` 前缀后的 MAC 字符串（12 位十六进制），按 IP 去重并排序。
- 接收 socket 超时 150ms；`timeout_ms` 最小 500ms；无回应时重发广播。

### 9.2 握手 `HI` → `ID` + MAC

```
客户端 -> 设备 : "HI" + 38 字节 0x00 填充 = 40 字节
设备   -> 客户端: "ID"(2B) + MAC(6B) = 8 字节
```

- 连接超时 800ms，读写超时各 2s；MAC 以 `{:02X}` 拼成 12 字符十六进制串。
- 固件**一次只接受一个连接**，因此每次下发都建立独立短连接，完成后立即关闭。

### 9.3 实时姿态帧 `RT`（40 字节）

| 偏移 | 长度 | 字段 |
| :--- | :--- | :--- |
| 0 | 2 B | `RT` |
| 2 | 4 B | `seq` 小端 `u32` |
| 6 | 2 B | `duration_ms` 小端 `u16` |
| 8 | 32 B | 16 × 小端 `i16` 舵机目标（原始 `u16` 先 `min(1000)` 再转 `i16`） |

`pose` 必须恰好 16 个值，否则 `build_frame()` 报错。

### 9.4 ACK（12 字节）

| 偏移 | 长度 | 字段 |
| :--- | :--- | :--- |
| 0 | 2 B | `AK` |
| 2 | 4 B | `seq` 小端 `u32`（须与发出的 seq 一致，否则报错） |
| 6 | 1 B | `status` |
| 7 | 2 B | IMU pitch，小端 `i16` ÷ 10（度） |
| 9 | 2 B | IMU roll，小端 `i16` ÷ 10（度） |
| 11 | 1 B | 保留 |

`dispatch_pose()` 用 `thread::scope` 并行下发，逐机返回 `TcpDispatchResult { ip, alias, ok, status, pitch, roll, error }`。

### 9.5 板载动作组指令 `AG` / `AS`

- `AG`（播放）：`AG` + `seq` u32 + `group` u8 + `repeat` u16 + 补零至 40 字节。由 ESP32 转发 `runActionGroup` 给 MM32，整段动作由舵机板 Flash 自行播放，避免逐帧下发。
- `AS`（停止）：`AS` + `seq` u32 + 补零至 40 字节。
- 两者均复用同一 12 字节 ACK 格式。

### 9.6 运动探测 `IM` 与急停

- `IM`：`IM` + `(seq+1)` u32 + 补零至 40 字节；在 `probe_ms` 窗口内每 200ms 轮询一次，以 AG 的 ACK 中 pitch/roll 为基线，计算 `sqrt(Δpitch² + Δroll²)`，最大偏差 > 3.0 度判定为 `motion_detected`。
- 急停 `emergency_stop()` 等价于向全员下发 0 号立正姿态（`STAND = [500,387,500,593,500,575,800,724,500,612,500,406,500,425,200,275]`）+ 800ms 时长。
- `play_tcp_cue()` 按 `offset_ms` 排序逐步执行；用户中止或正常结束都会对 `ALL` 组补发一次急停。

---

## 10. 桌面端 GUI 与 CLI 架构演进

### 10.1 前端 GUI（React 19 + Vite + Tailwind + Framer Motion + React Flow）

当前 `App.tsx` 实际挂载 4 个导航视图：

| 视图 | 源文件 | 定位 |
| :--- | :--- | :--- |
| ESP32 配网写入 | `src/components/Esp32ProvisionView.tsx` | 串口枚举、REPL、配网模板与上传 |
| 动作工作室 | `src/components/ActionStudioView.tsx` | `.rob` 解析/拼接/审计、HID 面板、时间轴 |
| TCP 实时群控 | `src/components/TcpFleetView.tsx` | 姿态/动作组/cue 时间线，端口 9028 |
| 设备自检拓扑 | `src/components/DiagnosticsView.tsx` | React Flow 12 硬件拓扑图与一键诊断 |

> `src/components/FleetSchedulerView.tsx` 为旧 UDP 群控视图，**当前未被 `App.tsx` 引用，属于待清理的历史实现**；勿与新 TCP 视图混淆。

**动作工作室内的 3D 物理视口（新增）**：动作工作室已正式接入 `@avorenq/tonybot-sim`（`vite.config.ts` 将包别名指向 `packages/tonybot-sim/src/index.ts`），在 `src/components/TonybotSim3DViewport.tsx` 嵌入 **240 Hz Rapier3D 刚体物理视口**。要点：

- **四态预览切换**：`3D 物理 (240Hz)` / `3D FK` / `2D 骨骼` / `隐藏`（`ActionStudioView.tsx` 的 `previewMode`，默认 `3d-physics`）。
- **诊断叠层**：实时穿模红框告警、CoM / 支撑面 / 碰撞盒 3D 叠层与稳定裕度 HUD；滚翻、俯卧撑、仰卧起坐、地板等动作自动识别为地板模式并关闭倒地断电。
- **240° 角度刻度修正**：按实机舵机包络显示 `0–1000 counts = 0°–240°`（`0.24°/unit`，`SERVO_RANGE_DEG = 240`，见 `packages/tonybot-sim/src/config.ts:98/127`），纠正旧版 180° 口径。
- **单一 GLB 事实源**：`simulator/assets/tonybot_rigged.glb`；dev/preview 经 Vite 中间件直连，构建期由 `writeBundle` 拷贝至 `dist/tonybot-assets/tonybot_rigged.glb` 随 Tauri 打包，不在源码树重复二进制资产。

### 10.2 独立 CLI（`hiwonder-cli`）

14 个子命令的完整语法、默认值与示例见 [cli-and-troubleshooting.md](./cli-and-troubleshooting.md)。典型用法：

```bash
hiwonder-cli scan
hiwonder-cli play resources/tonybot/rob-files/0号立正.rob --dry-run
hiwonder-cli flash --file "resources/tonybot/rob-files/0号立正.rob" --group 0
hiwonder-cli unload
hiwonder-cli read-pos
```

注意：`config.rs` 中 `ROB_FILE = "1.rob"`、`DEFAULT_GROUP = 230`、`ACK_TIMEOUT_MS = 2000`、`SERIAL_BAUD = 115200`；`flash` 若未显式传 `--file` 会误用 `1.rob`，**实务中务必显式传 `--file`**。

---

## 11. 软件验证与现场自检边界

### 11.1 单元测试数量（现场核对）

`apps/studio/src-tauri/crates/hiwonder-core/src/` 下共 **19 个 `#[test]` 函数**，分布于 8 个模块：

| 模块 | 测试数 | 模块 | 测试数 |
| :--- | :--- | :--- | :--- |
| `catalog.rs` | 1 | `esp32_repl.rs` | 5 |
| `fleet_tcp.rs` | 4 | `fleet_udp.rs` | 2 |
| `hid_servo.rs` | 4 | `rob_codec.rs` | 1 |
| `rob_safety.rs` | 1 | `scheduler.rs` | 1 |

> 旧 CHANGELOG 中的「17/18 通过」是添加 TCP 模块前的历史快照；以当前源码的 19 个测试函数为准。执行：`cargo test -p hiwonder-core`（在 `apps/studio/src-tauri/` 下）。

**Windows 编译与实测状态（2026-12-09）**：`hiwonder-core` 已补全 Windows `hidapi` 依赖（`hidapi = { version = "2.6", default-features = false, features = ["windows-native"] }`，见 `crates/hiwonder-core/Cargo.toml:20`）与 `fleet_udp` 默认常量（`SCAN_TIMEOUT_MS_DEFAULT: u64 = 1200`、`DISPATCH_COPIES_DEFAULT: u8 = 3`，见 `fleet_udp.rs:13-14`）。Windows 平台 `cargo test` **19/19 实测全绿**，`hiwonder-cli` 编译通过；前端 `npm run check && npm run build` 0 错通过。旧版「`SCAN_TIMEOUT_MS_DEFAULT` / `DISPATCH_COPIES_DEFAULT` 未定义导致 CLI `unresolved import`」的阻塞提示已解除。

### 11.2 `preflight.py` 端口现状

`apps/studio/scripts/preflight.py` 三段探针：

| 探针 | 目标 | 现状 |
| :--- | :--- | :--- |
| HID（Cable 2） | `VID 0x0483 / PID 0x5750`，`usage_page 0x008C / usage 0x0001` | 优先 `hidapi`，回退纯 `ctypes` SetupAPI；检查句柄是否被独占 |
| ESP32（Cable 1） | CH340/CP2102 串口，115200，`>>> ` REPL | 查询电池电压；`< 11800 mV` 给出低电压告警 |
| 局域网 | 向 `255.255.255.255:**9025**` 发送 `CMD|0|$` | **注意：这是旧口径**——当前 `fleet_tcp.rs::discover()` 与群控端均向 **9027** 发送、在 **9025** 接收；`preflight.py` 只往 9025 发探测，可能收不到仅监听 9027 的固件回复。现场排查应以 `hiwonder-cli scan` / TCP 群控视图的结果为准。 |

---

## 12. 历史缺陷与修复记录（未复测）

> 以下内容转录自上一版白皮书，属于 2026-11-16 的历史记录，本次规格纠错**未重新执行真机复测**。

### 12.1 0 号立正动作曾表现为「展翅」

- 历史根因：`0号立正.rob` 与 `展翅.rob` 曾逐字节相同（3488 字节），导致立正动作展翅 7.3 秒。
- 历史修复：从真机备份提取正本（264 字节、1 帧、1200ms、SHA256 `e9f2f0ba42a4994fe8a083be712dad23fd8fbe7eaa591cf36a4e5ea120302f1e`），替换正式文件（历史 `.bak` 备份文件已于 v0.8.0 清理）。

### 12.2 NSIS 安装目录曾缺失 `hiwonder-cli.exe`

- 历史修复：`tauri.conf.json` 配置 `bundle.externalBin`；`build:win` 前置 `build:cli:win` 拷贝 CLI 到 `src-tauri/binaries/`。

### 12.3 Wi-Fi 局域网扫描无响应

- 历史根因：ESP32 Wi-Fi 仅支持 2.4 GHz；现场笔记本连接 5 GHz（信道 149）；出厂 `main.py` 硬编码历史 SSID/密码。
- 建议：使用 2.4 GHz 热点并通过配网模块重写 `main.py`；在此之前可用串口有线直连播放。

### 12.4 历史验收表（转录，未复测）

| 验证项 | 历史记录 | 状态 |
| :--- | :--- | :--- |
| 有线直连动作串流 | `9号挥手` 11 帧耗时 3.40s 完成 | 历史记录：PASS |
| 真机 USB-HID Flash 固化 | Group 0 下载并执行成功 | 历史记录：PASS |
| TEA-32 加解密 | 单元测试 + 官方样本比对 | 软件层可复现 |
| 5-Phase 报文构建 | 227 帧动作生成 231 报文 | 软件层可复现 |
| Windows NSIS 打包 | 安装包内置 CLI | 历史记录：PASS |

---

## 13. 真实 UART 总线协议格式逆向成果

```
55 55 | LEN | 03 | count | time_le (2B) | (id, pos_le (2B)) * count
```

- 帧头 `0x55 0x55`；`LEN = 5 + 3 × count`；命令字 `0x03`；`count` 为舵机数（Tonybot 为 16）；`time_le` 为小端 `u16` 毫秒；每个舵机 3 字节（`id` 1~16，小端 `u16` 位置 0~1000）。
- 16 舵机完整帧长 `2 + 1 + 5 + 3×16 = 55` 字节，与 `esp32_repl.rs::build_rob_frame_uart_packet()` 及 `hiwonder-cli play --dry-run` 的 55B 自检一致。

---

## 相关文档

- [Hiwonder Studio README](../README.md)
- [CLI 完整手册与故障排查](./cli-and-troubleshooting.md)
- [硬件接线与通信协议总览](../../../knowledge/docs/16-硬件接线与通信协议总览.md)
