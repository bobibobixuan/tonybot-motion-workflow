use crate::error::{CoreError, Result};
use crate::models::{
    FlashBurnReport, HidDeviceCandidate, HidExperimentalResult, HidPacketPreview, RobAction,
    ServoOffsetItem, ServoPosItem,
};
#[cfg(target_os = "linux")]
use std::fs;

pub const FRAME_HEADER: [u8; 2] = [0x55, 0x55];
pub const CMD_SERVO_MOVE: u8 = 0x03;
pub const CMD_ACTION_DOWNLOAD: u8 = 0x05;
pub const CMD_ACTION_GROUP_RUN: u8 = 0x06;
pub const CMD_ACTION_GROUP_STOP: u8 = 0x07;
pub const CMD_ACTION_ERASE: u8 = 0x08;
pub const CMD_SERVO_UNLOAD: u8 = 0x14; // 20: 手掰示教（舵机掉电）
pub const CMD_SERVO_POS_READ: u8 = 0x15; // 21: 回读实际角度
pub const CMD_SERVO_OFFSET_WRITE: u8 = 0x16; // 22: 固化偏差到 Flash
pub const CMD_SERVO_OFFSET_READ: u8 = 0x17; // 23: 回读偏差
pub const CMD_SERVO_OFFSET_ADJUST: u8 = 0x18; // 24: 实时调偏

/// 通用 USB-HID 通信模块日志级别：0=静默 / 1=常规 / 2=逐帧协议日志（>=2 均视为详细）
pub const HID_LOG_LEVEL: u8 = 0;

/// 通用 USB-HID 通信模块：固化成帧之间的间隔（毫秒，0=不等待）
pub const HID_FRAME_GAP_MS: u64 = 1;

fn frame_gap() {
    if HID_FRAME_GAP_MS > 0 {
        std::thread::sleep(std::time::Duration::from_millis(HID_FRAME_GAP_MS));
    }
}

/// 与 MM32F103 舵机控制板通信的真实 USB-HID 链路。
///
/// 协议完全对齐官方 `Bus Servo Control V3.5`（WPF/.NET，经 ILSpy 反编译核对）：
/// - HID VID/PID = 0x0483/0x5750，65 字节输出报告（report ID 0 + 64B 负载）
/// - 帧格式 `55 55 LEN CMD ARGS...`，LEN = 参数个数 + 2
/// - 设备以输入报告应答：`55 55 LEN CMD ...`
#[cfg(target_os = "windows")]
pub struct HidLink {
    dev: hidapi::HidDevice,
    pub path: String,
}

#[cfg(target_os = "windows")]
impl HidLink {
    /// 枚举 0x0483:0x5750 的 HID 接口，并用 CMD 21 只读探测找到真正的控制接口
    pub fn open() -> Result<Self> {
        let api = hidapi::HidApi::new().map_err(hid_err)?;
        let mut candidates: Vec<String> = Vec::new();
        for info in api.device_list() {
            if info.vendor_id() == 0x0483 && info.product_id() == 0x5750 {
                let p = info.path().to_string_lossy().into_owned();
                if !candidates.contains(&p) {
                    candidates.push(p);
                }
            }
        }
        if candidates.is_empty() {
            return Err(CoreError::NotFound(
                "未找到 HID 舵机控制板 (VID 0x0483 / PID 0x5750)，请确认第二条 USB-HID 数据线已连接。"
                    .to_string(),
            ));
        }
        let mut last_err = String::from("HID 设备暂无可应答接口");
        let mut first_openable: Option<String> = None;
        for path in candidates {
            let Ok(cpath) = std::ffi::CString::new(path.clone()) else {
                continue;
            };
            match api.open_path(&cpath) {
                Ok(dev) => {
                    let link = HidLink { dev, path: path.clone() };
                    // 只读探测：回读 1 号舵机位置，能收到 CMD 21 应答即认定是控制接口
                    if let Ok(resp) = link.cmd_ack(CMD_SERVO_POS_READ, &[1, 1], 900) {
                        if resp.len() >= 4 && resp[3] == CMD_SERVO_POS_READ {
                            return Ok(link);
                        }
                    }
                    if first_openable.is_none() {
                        first_openable = Some(path.clone());
                    }
                    last_err = format!("HID 接口无应答: {}", link.path);
                }
                Err(e) => last_err = format!("打开 HID 接口失败: {e}"),
            }
        }
        // 探测无应答也返回第一个可打开接口，让上层给出更具体的通信错误
        if let Some(path) = first_openable {
            if let Ok(cpath) = std::ffi::CString::new(path.clone()) {
                if let Ok(dev) = api.open_path(&cpath) {
                    return Ok(HidLink { dev, path });
                }
            }
        }
        Err(CoreError::NotFound(last_err))
    }

    fn write_frame(&self, frame: &[u8]) -> Result<()> {
        if frame.len() > 64 {
            return Err(CoreError::Validation(format!(
                "HID 单报告负载超长: {} > 64 字节",
                frame.len()
            )));
        }
        let mut report = [0u8; 65];
        report[0] = 0x00; // report ID 0
        report[1..1 + frame.len()].copy_from_slice(frame);
        self.dev.write(&report).map_err(hid_err)?;
        if HID_LOG_LEVEL >= 2 {
            println!("[HID TX] {:02X?}", frame);
        }
        Ok(())
    }

    fn read_frame(&self, timeout_ms: i32) -> Result<Vec<u8>> {
        let mut buf = [0u8; 65];
        let n = self.dev.read_timeout(&mut buf, timeout_ms).map_err(hid_err)?;
        if n == 0 {
            return Err(CoreError::Io(std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                "等待 HID 应答超时",
            )));
        }
        let data = &buf[..n];
        // 兼容两种返回：带 report ID 前缀 / 不带
        let out = if data.len() >= 2 && data[0] == FRAME_HEADER[0] && data[1] == FRAME_HEADER[1] {
            data.to_vec()
        } else if data.len() >= 3 && data[1] == FRAME_HEADER[0] && data[2] == FRAME_HEADER[1] {
            data[1..].to_vec()
        } else {
            return Err(CoreError::Validation(format!(
                "无效 HID 应答帧: {:02X?}",
                data
            )));
        };
        if HID_LOG_LEVEL >= 2 {
            println!("[HID RX] {:02X?}", out);
        }
        Ok(out)
    }

    /// 发送命令并等待同命令号的应答帧（自动丢弃残留应答）
    pub fn cmd_ack(&self, cmd: u8, args: &[u8], timeout_ms: i32) -> Result<Vec<u8>> {
        let frame = build_frame(cmd, args)?;
        self.write_frame(&frame)?;
        let deadline = std::time::Instant::now() + std::time::Duration::from_millis(timeout_ms.max(50) as u64);
        loop {
            let remain = deadline.saturating_duration_since(std::time::Instant::now());
            if remain.is_zero() {
                return Err(CoreError::Io(std::io::Error::new(
                    std::io::ErrorKind::TimedOut,
                    format!("等待 CMD {} 应答超时 ({}ms)", cmd, timeout_ms),
                )));
            }
            if let Ok(payload) = self.read_frame(remain.as_millis().max(50) as i32) {
                if payload.len() >= 4 && payload[3] == cmd {
                    return Ok(payload);
                }
            }
        }
    }

    /// 仅发送、不等待应答（CMD 6 运行 / CMD 7 停止 / CMD 20 卸力）
    pub fn cmd_send(&self, cmd: u8, args: &[u8]) -> Result<()> {
        let frame = build_frame(cmd, args)?;
        self.write_frame(&frame)
    }

    pub fn send_raw_frame(&self, raw: &[u8]) -> Result<()> {
        self.write_frame(raw)
    }
}

#[cfg(target_os = "windows")]
fn hid_err(e: hidapi::HidError) -> CoreError {
    CoreError::Io(std::io::Error::new(
        std::io::ErrorKind::Other,
        format!("HID 通信错误: {e}"),
    ))
}

/// 组装 `55 55 LEN CMD ARGS` 帧
fn build_frame(cmd: u8, args: &[u8]) -> Result<Vec<u8>> {
    if args.len() > 158 {
        return Err(CoreError::Validation(format!(
            "命令参数过长: {} > 158 字节",
            args.len()
        )));
    }
    let mut v = Vec::with_capacity(args.len() + 4);
    v.extend_from_slice(&FRAME_HEADER);
    v.push(0); // 占位，末尾回填
    v.push(cmd);
    v.extend_from_slice(args);
    v[2] = (v.len() - 2) as u8;
    Ok(v)
}

/// 校验 CMD 5 五阶段应答：`55 55 LEN 05 <phase> ...`
fn check_download_ack(payload: &[u8], phase: u8, group: u8) -> Result<()> {
    let ok = payload.len() >= 5
        && payload[0] == FRAME_HEADER[0]
        && payload[1] == FRAME_HEADER[1]
        && payload[3] == CMD_ACTION_DOWNLOAD
        && payload[4] == phase;
    if ok {
        Ok(())
    } else {
        Err(CoreError::Validation(format!(
            "动作组 #{} Phase {} 应答异常: {:02X?}",
            group, phase, payload
        )))
    }
}

/// Packet builder for Hiwonder USB-HID servo controller sub-boards (`0x55 0x55 <len> <cmd> ...`).
/// Protocol reverse-engineered from official `Bus Servo Control.exe` (WPF .NET assembly).
pub fn build_servo_move_packet(time_ms: u16, servos: &[(u8, u16)]) -> Result<HidPacketPreview> {
    if servos.is_empty() || servos.len() > 24 {
        return Err(CoreError::Validation(
            "Servo move packet requires 1..=24 servo targets".to_string(),
        ));
    }
    let time_clamped = time_ms.clamp(20, 30_000);
    let len = (servos.len() * 3 + 5) as u8;
    let mut raw = Vec::with_capacity(2 + len as usize);
    raw.extend_from_slice(&FRAME_HEADER);
    raw.push(len);
    raw.push(CMD_SERVO_MOVE);
    raw.push(servos.len() as u8);
    raw.extend_from_slice(&time_clamped.to_le_bytes());

    for &(id, pos) in servos {
        if id == 0 || id > 40 {
            return Err(CoreError::Validation(format!("Invalid servo id {}", id)));
        }
        let pos_clamped = pos.min(1000);
        raw.push(id);
        raw.extend_from_slice(&pos_clamped.to_le_bytes());
    }

    Ok(make_preview("CMD_SERVO_MOVE (0x03)", raw))
}

pub fn build_action_run_packet(group_id: u8, repeat: u16) -> HidPacketPreview {
    let mut raw = vec![FRAME_HEADER[0], FRAME_HEADER[1], 5, CMD_ACTION_GROUP_RUN, group_id];
    raw.extend_from_slice(&repeat.to_le_bytes());
    make_preview("CMD_ACTION_GROUP_RUN (0x06)", raw)
}

pub fn build_action_stop_packet() -> HidPacketPreview {
    make_preview(
        "CMD_ACTION_GROUP_STOP (0x07)",
        vec![FRAME_HEADER[0], FRAME_HEADER[1], 2, CMD_ACTION_GROUP_STOP],
    )
}

/// CMD 20: 卸载舵机扭矩，使关节松弛以便人工手掰摆姿态
pub fn build_servo_unload_packet(servo_ids: &[u8]) -> Result<HidPacketPreview> {
    if servo_ids.is_empty() || servo_ids.len() > 24 {
        return Err(CoreError::Validation(
            "Unload packet requires 1..=24 servo ids".to_string(),
        ));
    }
    let len = (servo_ids.len() + 3) as u8;
    let mut raw = Vec::with_capacity(2 + len as usize);
    raw.extend_from_slice(&FRAME_HEADER);
    raw.push(len);
    raw.push(CMD_SERVO_UNLOAD);
    raw.push(servo_ids.len() as u8);
    raw.extend_from_slice(servo_ids);
    Ok(make_preview("CMD_SERVO_UNLOAD (0x14 - 手掰卸力)", raw))
}

/// CMD 21: 回读指定舵机实际物理电位器位置（手掰姿态捕获）
pub fn build_servo_pos_read_packet(servo_ids: &[u8]) -> Result<HidPacketPreview> {
    if servo_ids.is_empty() || servo_ids.len() > 24 {
        return Err(CoreError::Validation(
            "Servo pos read requires 1..=24 servo ids".to_string(),
        ));
    }
    let len = (servo_ids.len() + 3) as u8;
    let mut raw = Vec::with_capacity(2 + len as usize);
    raw.extend_from_slice(&FRAME_HEADER);
    raw.push(len);
    raw.push(CMD_SERVO_POS_READ);
    raw.push(servo_ids.len() as u8);
    raw.extend_from_slice(servo_ids);
    Ok(make_preview("CMD_SERVO_POS_READ (0x15 - 回读关节角度)", raw))
}

/// CMD 8: 动作组擦除（group_id=255 为擦除全板 0-230 组）
pub fn build_action_erase_packet(group_id: u8) -> HidPacketPreview {
    let label = if group_id == 255 {
        "CMD_ACTION_ERASE (0x08 - 全板动作组擦除)".to_string()
    } else {
        format!("CMD_ACTION_ERASE (0x08 - 动作组 #{})", group_id)
    };
    let raw = vec![FRAME_HEADER[0], FRAME_HEADER[1], 3, CMD_ACTION_ERASE, group_id];
    make_preview(&label, raw)
}

/// CMD 23: 回读舵机 Flash 保存的零位偏差
pub fn build_servo_offset_read_packet(servo_ids: &[u8]) -> Result<HidPacketPreview> {
    if servo_ids.is_empty() || servo_ids.len() > 24 {
        return Err(CoreError::Validation(
            "Servo offset read requires 1..=24 servo ids".to_string(),
        ));
    }
    let len = (servo_ids.len() + 3) as u8;
    let mut raw = Vec::with_capacity(2 + len as usize);
    raw.extend_from_slice(&FRAME_HEADER);
    raw.push(len);
    raw.push(CMD_SERVO_OFFSET_READ);
    raw.push(servo_ids.len() as u8);
    raw.extend_from_slice(servo_ids);
    Ok(make_preview("CMD_BUS_SERVO_OFFSET_READ (0x17 - 回读零位偏差)", raw))
}

/// CMD 22: 固化舵机当前零位偏差到 Flash
pub fn build_servo_offset_write_packet(servo_ids: &[u8]) -> Result<HidPacketPreview> {
    if servo_ids.is_empty() || servo_ids.len() > 24 {
        return Err(CoreError::Validation(
            "Servo offset write requires 1..=24 servo ids".to_string(),
        ));
    }
    let len = (servo_ids.len() + 3) as u8;
    let mut raw = Vec::with_capacity(2 + len as usize);
    raw.extend_from_slice(&FRAME_HEADER);
    raw.push(len);
    raw.push(CMD_SERVO_OFFSET_WRITE);
    raw.push(servo_ids.len() as u8);
    raw.extend_from_slice(servo_ids);
    Ok(make_preview("CMD_BUS_SERVO_OFFSET_WRITE (0x16 - 固化零位偏差)", raw))
}

/// CMD 24: 实时微调舵机零位偏差
pub fn build_servo_offset_adjust_packet(servo_id: u8, offset: i8) -> HidPacketPreview {
    let offset_u16 = (offset as i16) as u16;
    let raw = vec![
        FRAME_HEADER[0],
        FRAME_HEADER[1],
        5,
        CMD_SERVO_OFFSET_ADJUST,
        servo_id,
        (offset_u16 & 0xFF) as u8,
        ((offset_u16 >> 8) & 0xFF) as u8,
    ];
    make_preview(
        &format!("CMD_BUS_SERVO_OFFSET_ADJUST (ID={}, offset={})", servo_id, offset),
        raw,
    )
}

/// CMD 5: 官方上位机 5-Phase 动作组 Flash 烧录协议分包器
pub fn build_flash_download_packets(act_group: u8, action: &RobAction) -> Result<Vec<HidPacketPreview>> {
    let total_frames = action.frames.len();
    if total_frames == 0 || total_frames > 510 {
        return Err(CoreError::Validation(format!(
            "Action frames count {} must be between 1 and 510",
            total_frames
        )));
    }

    let num_chunks = if total_frames % 255 == 0 {
        total_frames / 255
    } else {
        total_frames / 255 + 1
    };

    let mut packets = Vec::with_capacity(total_frames + 4);

    // Phase 1: 声明分包规格与总帧数
    let mut p1 = vec![FRAME_HEADER[0], FRAME_HEADER[1], 0, CMD_ACTION_DOWNLOAD, 1, act_group];
    for j in 0..num_chunks {
        let sz = if j == num_chunks - 1 {
            (total_frames - 255 * (num_chunks - 1)) as u8
        } else {
            255u8
        };
        p1.push(sz);
    }
    p1[2] = (p1.len() - 2) as u8;
    packets.push(make_preview(
        &format!("CMD_ACTION_DOWNLOAD (Phase 1 握手, 动作组={}, 分块数={})", act_group, num_chunks),
        p1,
    ));

    // Phase 2: 声明页数与分块参数
    let p2 = vec![
        FRAME_HEADER[0],
        FRAME_HEADER[1],
        6,
        CMD_ACTION_DOWNLOAD,
        2,
        act_group,
        num_chunks as u8,
        0,
    ];
    packets.push(make_preview(
        &format!("CMD_ACTION_DOWNLOAD (Phase 2 分页配置, 页数={})", num_chunks),
        p2,
    ));

    // Phase 3: 建立分块索引映射
    let mut p3 = vec![FRAME_HEADER[0], FRAME_HEADER[1], 0, CMD_ACTION_DOWNLOAD, 3, act_group, 0];
    for m in 0..num_chunks {
        p3.push(m as u8);
    }
    p3[2] = (p3.len() - 2) as u8;
    packets.push(make_preview(
        "CMD_ACTION_DOWNLOAD (Phase 3 块索引映射)",
        p3,
    ));

    // Phase 4: 循环下发各帧关键帧 (每帧包含 16 舵机目标角度与运行时间)
    for n in 0..num_chunks {
        let frames_in_chunk = if n == num_chunks - 1 {
            total_frames - 255 * (num_chunks - 1)
        } else {
            255
        };
        for step in 0..frames_in_chunk {
            let global_idx = n * 255 + step;
            let frame = &action.frames[global_idx];
            let mut p4 = vec![
                FRAME_HEADER[0],
                FRAME_HEADER[1],
                0,
                CMD_ACTION_DOWNLOAD,
                4,
                act_group,
                n as u8,
                step as u8,
                16u8,
                (frame.duration_ms & 0xFF) as u8,
                ((frame.duration_ms >> 8) & 0xFF) as u8,
            ];
            for s in 0..16 {
                let id = (s + 1) as u8;
                let angle = frame.pose[s];
                p4.push(id);
                p4.push((angle & 0xFF) as u8);
                p4.push(((angle >> 8) & 0xFF) as u8);
            }
            p4[2] = (p4.len() - 2) as u8;
            packets.push(make_preview(
                &format!("CMD_ACTION_DOWNLOAD (Phase 4 帧 #{}/{})", global_idx + 1, total_frames),
                p4,
            ));
        }
    }

    // Phase 5: 提交 Commit 刷入 Flash
    let p5 = vec![FRAME_HEADER[0], FRAME_HEADER[1], 4, CMD_ACTION_DOWNLOAD, 5, act_group];
    packets.push(make_preview(
        &format!("CMD_ACTION_DOWNLOAD (Phase 5 固化提交 Commit, 动作组={})", act_group),
        p5,
    ));

    Ok(packets)
}

/// 执行完整的动作组 Flash 烧录状态机
pub fn execute_flash_download(
    device_path: Option<&str>,
    act_group: u8,
    action: &RobAction,
    dry_run: bool,
) -> Result<FlashBurnReport> {
    execute_flash_download_with_timeout(device_path, act_group, action, dry_run, 2000)
}

/// 同 `execute_flash_download`，但可自定义逐阶段等待设备 ACK 的超时（毫秒）
pub fn execute_flash_download_with_timeout(
    device_path: Option<&str>,
    act_group: u8,
    action: &RobAction,
    dry_run: bool,
    ack_timeout_ms: i32,
) -> Result<FlashBurnReport> {
    let packets = build_flash_download_packets(act_group, action)?;
    let total_packets = packets.len();
    let frame_count = action.frames.len();

    if dry_run {
        return Ok(FlashBurnReport {
            group_id: act_group,
            action_name: action.name.clone(),
            frame_count,
            total_phases: 5,
            ok: true,
            dry_run: true,
            message: format!(
                "干跑校验成功：已生成全部 5 个 Phase 共 {} 个固化报文（包含 {} 帧），可直通实体 MM32F103 控制板。",
                total_packets, frame_count
            ),
            packets_sent: total_packets,
        });
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = device_path;
        return Err(CoreError::Validation(
            "真机 USB-HID 烧录当前仅在 Windows 构建中启用（hidapi 传输层）；可先用 --dry-run 校验报文。"
                .to_string(),
        ));
    }

    #[cfg(target_os = "windows")]
    {
        let _ = device_path; // 统一自动枚举 0x0483:0x5750 控制接口
        let link = HidLink::open()?;
        if frame_count == 0 || frame_count > 510 {
            return Err(CoreError::Validation(format!(
                "动作帧数 {} 必须在 1..=510 之间",
                frame_count
            )));
        }
        let num_chunks = if frame_count % 255 == 0 {
            frame_count / 255
        } else {
            frame_count / 255 + 1
        };
        let mut sent = 0usize;

        // Phase 1：动作组编号 + 分块规格
        let mut a1: Vec<u8> = vec![1, act_group];
        for j in 0..num_chunks {
            let sz = if j == num_chunks - 1 {
                (frame_count - 255 * (num_chunks - 1)) as u8
            } else {
                255u8
            };
            a1.push(sz);
        }
        let r = link.cmd_ack(CMD_ACTION_DOWNLOAD, &a1, ack_timeout_ms)?;
        check_download_ack(&r, 1, act_group)?;
        sent += 1;
        frame_gap();

        // Phase 2：页数参数
        let a2: Vec<u8> = vec![2, act_group, num_chunks as u8, 0];
        let r = link.cmd_ack(CMD_ACTION_DOWNLOAD, &a2, ack_timeout_ms)?;
        check_download_ack(&r, 2, act_group)?;
        sent += 1;
        frame_gap();

        // Phase 3：块索引映射
        let mut a3: Vec<u8> = vec![3, act_group, 0];
        for m in 0..num_chunks {
            a3.push(m as u8);
        }
        let r = link.cmd_ack(CMD_ACTION_DOWNLOAD, &a3, ack_timeout_ms)?;
        check_download_ack(&r, 3, act_group)?;
        sent += 1;
        frame_gap();

        // Phase 4：逐帧关键帧流（每帧最多 16 路：id、角度低、角度高）
        for n in 0..num_chunks {
            let frames_in_chunk = if n == num_chunks - 1 {
                frame_count - 255 * (num_chunks - 1)
            } else {
                255
            };
            for step in 0..frames_in_chunk {
                let frame = &action.frames[n * 255 + step];
                let mut a4: Vec<u8> = vec![
                    4,
                    act_group,
                    n as u8,
                    step as u8,
                    16u8,
                    (frame.duration_ms & 0xFF) as u8,
                    ((frame.duration_ms >> 8) & 0xFF) as u8,
                ];
                for s in 0..16 {
                    let angle = frame.pose[s];
                    a4.push((s + 1) as u8);
                    a4.push((angle & 0xFF) as u8);
                    a4.push((angle >> 8) as u8);
                }
                let r = link.cmd_ack(CMD_ACTION_DOWNLOAD, &a4, ack_timeout_ms)?;
                check_download_ack(&r, 4, act_group)?;
                sent += 1;
        frame_gap();
            }
        }

        // Phase 5：提交固化
        let a5: Vec<u8> = vec![5, act_group];
        let r = link.cmd_ack(CMD_ACTION_DOWNLOAD, &a5, ack_timeout_ms + 1000)?;
        if !(r.len() >= 4 && r[3] == CMD_ACTION_DOWNLOAD) {
            return Err(CoreError::Validation(format!(
                "动作组 #{} Phase 5 提交应答异常: {:02X?}",
                act_group, r
            )));
        }
        sent += 1;
        frame_gap();

        Ok(FlashBurnReport {
            group_id: act_group,
            action_name: action.name.clone(),
            frame_count,
            total_phases: 5,
            ok: true,
            dry_run: false,
            message: format!(
                "真机烧录成功：已通过 {} 接口按 5 阶段协议写入 {} 个报文（{} 帧），动作组 #{} 已固化！",
                link.path, sent, frame_count, act_group
            ),
            packets_sent: sent,
        })
    }
}


/// 手掰角度回读执行器（CMD 21）：真机读取 16 路舵机电位器实际值（0..1000）
pub fn execute_hand_teaching_capture(
    device_path: Option<&str>,
    servo_ids: &[u8],
    dry_run: bool,
) -> Result<Vec<ServoPosItem>> {
    if servo_ids.is_empty() {
        return Err(CoreError::Validation("No servo IDs specified".to_string()));
    }
    if servo_ids.len() > 40 {
        return Err(CoreError::Validation("一次最多回读 40 路舵机".to_string()));
    }

    if dry_run {
        // 干跑：返回模拟基准 500
        return Ok(servo_ids
            .iter()
            .map(|&id| ServoPosItem { id, position: 500 })
            .collect());
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = device_path;
        return Err(CoreError::Validation(
            "真机 USB-HID 回读当前仅在 Windows 构建中启用；可先用 --dry-run 查看模拟值。"
                .to_string(),
        ));
    }

    #[cfg(target_os = "windows")]
    {
        let _ = device_path;
        let link = HidLink::open()?;
        let mut args: Vec<u8> = Vec::with_capacity(servo_ids.len() + 1);
        args.push(servo_ids.len() as u8);
        args.extend_from_slice(servo_ids);
        // 官方上位机对 CMD 21 的读取超时为 20s
        let resp = link.cmd_ack(CMD_SERVO_POS_READ, &args, 20000)?;
        if resp.len() < 5 {
            return Err(CoreError::Validation(format!(
                "CMD 21 应答过短: {:02X?}",
                resp
            )));
        }
        let count = resp[4] as usize;
        let mut out = Vec::with_capacity(count);
        for i in 0..count {
            let base = 5 + i * 3;
            if base + 2 >= resp.len() {
                break;
            }
            let id = resp[base];
            let position = u16::from_le_bytes([resp[base + 1], resp[base + 2]]);
            out.push(ServoPosItem {
                id,
                position: position.min(1000),
            });
        }
        if out.is_empty() {
            return Err(CoreError::Validation(format!(
                "CMD 21 应答未包含舵机数据: {:02X?}",
                resp
            )));
        }
        Ok(out)
    }
}

/// 零位偏差回读执行器（CMD 23）
pub fn execute_offset_read(
    device_path: Option<&str>,
    servo_ids: &[u8],
    dry_run: bool,
) -> Result<Vec<ServoOffsetItem>> {
    if servo_ids.is_empty() {
        return Err(CoreError::Validation("No servo IDs specified".to_string()));
    }

    if dry_run {
        return Ok(servo_ids
            .iter()
            .map(|&id| ServoOffsetItem { id, offset: 0 })
            .collect());
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = device_path;
        return Err(CoreError::Validation(
            "真机 USB-HID 偏差回读当前仅在 Windows 构建中启用；可先用 --dry-run 查看模拟值。"
                .to_string(),
        ));
    }

    #[cfg(target_os = "windows")]
    {
        let _ = device_path;
        let link = HidLink::open()?;
        let mut args: Vec<u8> = Vec::with_capacity(servo_ids.len() + 1);
        args.push(servo_ids.len() as u8);
        args.extend_from_slice(servo_ids);
        let resp = link.cmd_ack(CMD_SERVO_OFFSET_READ, &args, 3000)?;
        if resp.len() < 5 {
            return Err(CoreError::Validation(format!(
                "CMD 23 应答过短: {:02X?}",
                resp
            )));
        }
        let count = resp[4] as usize;
        let mut out = Vec::with_capacity(count);
        for i in 0..count {
            let base = 5 + i * 2;
            if base + 1 >= resp.len() {
                break;
            }
            out.push(ServoOffsetItem {
                id: resp[base],
                offset: resp[base + 1] as i8,
            });
        }
        if out.is_empty() {
            return Err(CoreError::Validation(format!(
                "CMD 23 应答未包含偏差数据: {:02X?}",
                resp
            )));
        }
        Ok(out)
    }
}

/// 手掰示教卸力（CMD 20）：官方上位机只发不读
pub fn execute_unload(device_path: Option<&str>, servo_ids: &[u8], dry_run: bool) -> Result<()> {
    if servo_ids.is_empty() {
        return Err(CoreError::Validation("No servo IDs specified".to_string()));
    }
    if dry_run {
        return Ok(());
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = device_path;
        return Err(CoreError::Validation(
            "真机 USB-HID 卸力当前仅在 Windows 构建中启用；可先用 --dry-run 校验。".to_string(),
        ));
    }

    #[cfg(target_os = "windows")]
    {
        let _ = device_path;
        let link = HidLink::open()?;
        let mut args: Vec<u8> = Vec::with_capacity(servo_ids.len() + 1);
        args.push(servo_ids.len() as u8);
        args.extend_from_slice(servo_ids);
        link.cmd_send(CMD_SERVO_UNLOAD, &args)
    }
}

/// 擦除动作组（CMD 8），group_id = 255 表示全板擦除
pub fn execute_erase(device_path: Option<&str>, group_id: u8, dry_run: bool) -> Result<()> {
    if dry_run {
        return Ok(());
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = device_path;
        return Err(CoreError::Validation(
            "真机 USB-HID 擦除当前仅在 Windows 构建中启用；可先用 --dry-run 校验。".to_string(),
        ));
    }

    #[cfg(target_os = "windows")]
    {
        let _ = device_path;
        let link = HidLink::open()?;
        let resp = link.cmd_ack(CMD_ACTION_ERASE, &[group_id], 3000)?;
        if resp.len() >= 4 && resp[3] == CMD_ACTION_ERASE {
            Ok(())
        } else {
            Err(CoreError::Validation(format!(
                "擦除应答异常: {:02X?}",
                resp
            )))
        }
    }
}

/// 运行已固化动作组（CMD 6：组号、执行次数 1、延迟 0）
pub fn execute_run_group(device_path: Option<&str>, group_id: u8, dry_run: bool) -> Result<()> {
    if dry_run {
        return Ok(());
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = device_path;
        return Err(CoreError::Validation(
            "真机 USB-HID 动作组运行当前仅在 Windows 构建中启用；可先用 --dry-run 校验。"
                .to_string(),
        ));
    }

    #[cfg(target_os = "windows")]
    {
        let _ = device_path;
        let link = HidLink::open()?;
        link.cmd_send(CMD_ACTION_GROUP_RUN, &[group_id, 1, 0])
    }
}

/// 停止当前动作（CMD 7，官方上位机参数为 7）
pub fn execute_stop(device_path: Option<&str>, dry_run: bool) -> Result<()> {
    if dry_run {
        return Ok(());
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = device_path;
        return Err(CoreError::Validation(
            "真机 USB-HID 停止当前仅在 Windows 构建中启用；可先用 --dry-run 校验。".to_string(),
        ));
    }

    #[cfg(target_os = "windows")]
    {
        let _ = device_path;
        let link = HidLink::open()?;
        link.cmd_send(CMD_ACTION_GROUP_STOP, &[7])
    }
}


fn make_preview(command_name: &str, raw_bytes: Vec<u8>) -> HidPacketPreview {
    let hex_bytes = raw_bytes
        .iter()
        .map(|b| format!("{:02X}", b))
        .collect::<Vec<_>>()
        .join(" ");
    HidPacketPreview {
        command_name: command_name.to_string(),
        hex_bytes,
        raw_bytes,
        experimental_warning: "官方协议反编译还原：基于 Bus Servo Control.exe 逆向成果实现。".to_string(),
    }
}

/// Scans `/sys/class/hidraw` on Linux cleanly without requiring C `libhidapi` headers.
/// On Windows/macOS without native HID binding loaded, returns an explicit empty/diagnostic list.
pub fn probe_hid_candidates() -> Vec<HidDeviceCandidate> {
    #[cfg(target_os = "linux")]
    {
        let mut out = Vec::new();
        let Ok(entries) = fs::read_dir("/sys/class/hidraw") else {
            return out;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let uevent_path = entry.path().join("device/uevent");
            let uevent = fs::read_to_string(&uevent_path).unwrap_or_default();
            let mut vid = None;
            let mut pid = None;
            let mut hid_name = None;
            for line in uevent.lines() {
                if let Some(rest) = line.strip_prefix("HID_ID=") {
                    let parts: Vec<&str> = rest.split(':').collect();
                    if parts.len() == 3 {
                        vid = u16::from_str_radix(parts[1].trim_start_matches('0'), 16).ok();
                        pid = u16::from_str_radix(parts[2].trim_start_matches('0'), 16).ok();
                    }
                } else if let Some(rest) = line.strip_prefix("HID_NAME=") {
                    hid_name = Some(rest.to_string());
                }
            }
            // 匹配官方 MM32F103 (VID 0x0483, PID 0x5750) 与兼容芯片
            let hiwonder_hint = matches!(vid, Some(0x0483 | 0x1A86))
                || (vid == Some(0x0483) && pid == Some(0x5750))
                || hid_name
                    .as_deref()
                    .unwrap_or("")
                    .to_ascii_lowercase()
                    .contains("lobot")
                || hid_name
                    .as_deref()
                    .unwrap_or("")
                    .to_ascii_lowercase()
                    .contains("hiwonder");
            out.push(HidDeviceCandidate {
                path: format!("/dev/{}", name),
                vendor_id: vid,
                product_id: pid,
                product_name: hid_name,
                manufacturer: None,
                hiwonder_hint,
                experimental_note: if hiwonder_hint {
                    "检测到官方 MM32F103/STM32 舵机板 HID 接口 (0x0483:0x5750)".to_string()
                } else {
                    "系统 HID 设备".to_string()
                },
            });
        }
        out.sort_by(|a, b| b.hiwonder_hint.cmp(&a.hiwonder_hint).then(a.path.cmp(&b.path)));
        out
    }
    #[cfg(target_os = "windows")]
    {
        let mut out = Vec::new();
        // 用 hidapi 枚举真实 HID 接口路径（可直接打开），而不是 PnP DeviceID
        if let Ok(api) = hidapi::HidApi::new() {
            for info in api.device_list() {
                if info.vendor_id() == 0x0483 && info.product_id() == 0x5750 {
                    let path = info.path().to_string_lossy().into_owned();
                    if out.iter().any(|c: &HidDeviceCandidate| c.path == path) {
                        continue;
                    }
                    out.push(HidDeviceCandidate {
                        path,
                        vendor_id: Some(info.vendor_id()),
                        product_id: Some(info.product_id()),
                        product_name: Some(
                            info.product_string()
                                .map(|s| s.to_string())
                                .unwrap_or_else(|| "Hiwonder MM32F103 舵机控制板".to_string()),
                        ),
                        manufacturer: Some(
                            info.manufacturer_string()
                                .map(|s| s.to_string())
                                .unwrap_or_else(|| "MindMotion / Hiwonder".to_string()),
                        ),
                        hiwonder_hint: true,
                        experimental_note: format!(
                            "真实 HID 接口 0x{:04X}:0x{:04X} · usage_page=0x{:04X} · interface={}",
                            info.vendor_id(),
                            info.product_id(),
                            info.usage_page(),
                            info.interface_number()
                        ),
                    });
                }
            }
        }
        out
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        Vec::new()
    }
}

/// Sends a raw 64-byte HID report (`0x00` report ID + frame) if `device_path` exists and `dry_run` is false.
pub fn experimental_send_packet(
    device_path: Option<&str>,
    packet: HidPacketPreview,
    dry_run: bool,
) -> Result<HidExperimentalResult> {
    if dry_run {
        return Ok(HidExperimentalResult {
            simulated_only: true,
            written_bytes: 0,
            status_message: "干跑预览模式：已生成官方协议 HID 舵机报文（未向实体硬件发送）".to_string(),
            packet,
        });
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = device_path;
        return Err(CoreError::Validation(
            "真机 USB-HID 发送当前仅在 Windows 构建中启用；可先用 --dry-run 校验报文。".to_string(),
        ));
    }

    #[cfg(target_os = "windows")]
    {
        let _ = device_path;
        let link = HidLink::open()?;
        link.send_raw_frame(&packet.raw_bytes)?;
        Ok(HidExperimentalResult {
            simulated_only: false,
            written_bytes: packet.raw_bytes.len(),
            status_message: format!(
                "已通过 {} 向实体舵机板写入 {} 字节 HID 报文",
                link.path,
                packet.raw_bytes.len()
            ),
            packet,
        })
    }
}


#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{RobFrame, RobTag};

    #[test]
    fn builds_valid_hiwonder_servo_packet() {
        let pkt = build_servo_move_packet(500, &[(1, 500), (2, 387)]).unwrap();
        assert_eq!(&pkt.raw_bytes[0..4], &[0x55, 0x55, 11, 0x03]);
        assert_eq!(pkt.raw_bytes[4], 2); // 2 servos
        assert_eq!(u16::from_le_bytes([pkt.raw_bytes[5], pkt.raw_bytes[6]]), 500);
        assert_eq!(pkt.raw_bytes[7], 1);
        assert_eq!(u16::from_le_bytes([pkt.raw_bytes[8], pkt.raw_bytes[9]]), 500);
    }

    #[test]
    fn builds_action_download_and_erase_packets() {
        let action = RobAction {
            name: "TestDance".to_string(),
            tag: RobTag::Plain,
            header_version: 1,
            header_reserved: 0,
            frames: vec![
                RobFrame {
                    index: 0,
                    duration_ms: 100,
                    reserved_a: 0,
                    reserved_b: 0,
                    pose: [500; 16],
                    extra_channels: vec![],
                },
                RobFrame {
                    index: 1,
                    duration_ms: 200,
                    reserved_a: 0,
                    reserved_b: 0,
                    pose: [600; 16],
                    extra_channels: vec![],
                },
            ],
        };
        let pkts = build_flash_download_packets(15, &action).unwrap();
        assert_eq!(pkts.len(), 6); // Phase 1, Phase 2, Phase 3, 2 frames, Phase 5
        assert_eq!(pkts[0].raw_bytes[3], CMD_ACTION_DOWNLOAD);
        assert_eq!(pkts[0].raw_bytes[4], 1); // Phase 1
        assert_eq!(pkts[0].raw_bytes[5], 15); // act_group 15
        assert_eq!(pkts[5].raw_bytes[4], 5); // Phase 5 Commit

        let erase_pkt = build_action_erase_packet(15);
        assert_eq!(&erase_pkt.raw_bytes, &[0x55, 0x55, 3, 0x08, 15]);

        let erase_all_pkt = build_action_erase_packet(255);
        assert_eq!(&erase_all_pkt.raw_bytes, &[0x55, 0x55, 3, 0x08, 255]);
    }

    #[test]
    fn dry_run_returns_simulated_result() {
        let pkt = build_action_stop_packet();
        let res = experimental_send_packet(None, pkt, true).unwrap();
        assert!(res.simulated_only);
        assert_eq!(res.written_bytes, 0);
    }

    #[test]
    fn offset_and_hand_teaching_packets_valid() {
        let unload = build_servo_unload_packet(&[1, 2, 3]).unwrap();
        assert_eq!(&unload.raw_bytes[0..5], &[0x55, 0x55, 6, 0x14, 3]);

        let pos_read = build_servo_pos_read_packet(&[1, 2]).unwrap();
        assert_eq!(&pos_read.raw_bytes[0..5], &[0x55, 0x55, 5, 0x15, 2]);

        let adjust = build_servo_offset_adjust_packet(1, -15);
        assert_eq!(adjust.raw_bytes[3], 0x18);
        assert_eq!(adjust.raw_bytes[4], 1);
    }
}


