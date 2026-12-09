//! 机器人融合通信软件 · 编译期参数配置
//!
//! 本文件是 `hiwonder-cli` 编译期配置入口：修改下面的常量后，执行
//! `cargo build --release -p hiwonder-core --bin hiwonder-cli`
//! 会重新编译 Rust 源码并生成新的 `hiwonder-cli` 可执行程序，参数随软件一起生效。

/// 目标动作组
pub const DEFAULT_GROUP: u8 = 230;

/// 默认加载的 .rob 动作文件（支持绝对路径，或相对仓库根目录的路径）
pub const ROB_FILE: &str = "1.rob";

/// HID 设备应答超时（毫秒）：CMD 5 烧录逐阶段等待设备 ACK 的时间
pub const ACK_TIMEOUT_MS: i32 = 2000;

/// ESP32 串口默认波特率（play / probe / upload 使用）
pub const SERIAL_BAUD: u32 = 115200;
