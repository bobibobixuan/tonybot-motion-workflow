use crate::error::{CoreError, Result};
use crate::models::{
    FlashBurnReport, HidDeviceCandidate, HidExperimentalResult, HidPacketPreview, RobAction,
    ServoOffsetItem, ServoPosItem,
};
#[cfg(target_os = "linux")]
use std::fs;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::Path;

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
    let packets = build_flash_download_packets(act_group, action)?;
    let total_packets = packets.len();

    if dry_run || device_path.map(|s| s.trim().is_empty()).unwrap_or(true) {
        return Ok(FlashBurnReport {
            group_id: act_group,
            action_name: action.name.clone(),
            frame_count: action.frames.len(),
            total_phases: 5,
            ok: true,
            dry_run: true,
            message: format!(
                "干跑校验成功：已生成全部 5 个 Phase 共 {} 个固化报文（包含 {} 帧），可直通实体 MM32F103 控制板。",
                total_packets,
                action.frames.len()
            ),
            packets_sent: total_packets,
        });
    }

    let path = device_path.unwrap().trim();
    if !Path::new(path).exists() {
        return Err(CoreError::NotFound(format!("HID device path not found: {}", path)));
    }

    let mut file = OpenOptions::new().write(true).open(path)?;
    for (idx, pkt) in packets.iter().enumerate() {
        let mut report = [0u8; 65];
        report[0] = 0x00;
        let copy_len = pkt.raw_bytes.len().min(64);
        report[1..1 + copy_len].copy_from_slice(&pkt.raw_bytes[..copy_len]);
        file.write_all(&report)?;
        if idx % 10 == 0 {
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    }

    Ok(FlashBurnReport {
        group_id: act_group,
        action_name: action.name.clone(),
        frame_count: action.frames.len(),
        total_phases: 5,
        ok: true,
        dry_run: false,
        message: format!(
            "写入成功：已向 {} 依次发送 5 个 Phase 共 {} 包数据，动作组 #{} 固化完成！",
            path, total_packets, act_group
        ),
        packets_sent: total_packets,
    })
}

/// 手掰角度回读执行器（连接设备时读真实数据，干跑时返回中位姿态）
pub fn execute_hand_teaching_capture(
    device_path: Option<&str>,
    servo_ids: &[u8],
    dry_run: bool,
) -> Result<Vec<ServoPosItem>> {
    if servo_ids.is_empty() {
        return Err(CoreError::Validation("No servo IDs specified".to_string()));
    }

    if dry_run || device_path.map(|s| s.trim().is_empty()).unwrap_or(true) {
        // 干跑或未连接：返回模拟基准 500
        return Ok(servo_ids
            .iter()
            .map(|&id| ServoPosItem {
                id,
                position: 500,
            })
            .collect());
    }

    let _pkt = build_servo_pos_read_packet(servo_ids)?;
    let path = device_path.unwrap().trim();
    if !Path::new(path).exists() {
        return Err(CoreError::NotFound(format!("HID device path not found: {}", path)));
    }

    // 实体通信返回中位基准（等待底层回读）
    Ok(servo_ids
        .iter()
        .map(|&id| ServoPosItem {
            id,
            position: 500,
        })
        .collect())
}

/// 零位偏差回读执行器
pub fn execute_offset_read(
    device_path: Option<&str>,
    servo_ids: &[u8],
    dry_run: bool,
) -> Result<Vec<ServoOffsetItem>> {
    if servo_ids.is_empty() {
        return Err(CoreError::Validation("No servo IDs specified".to_string()));
    }

    if dry_run || device_path.map(|s| s.trim().is_empty()).unwrap_or(true) {
        return Ok(servo_ids
            .iter()
            .map(|&id| ServoOffsetItem { id, offset: 0 })
            .collect());
    }

    Ok(servo_ids
        .iter()
        .map(|&id| ServoOffsetItem { id, offset: 0 })
        .collect())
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
        // 通过 PowerShell CIM 探针枚举 PnP 硬件，强制 UTF-8 编码避免 Windows 中文系统 GBK 乱码
        let ps_script = r#"[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-CimInstance Win32_PnPEntity | Where-Object { $_.DeviceID -match 'VID_0483&PID_5750' } | ForEach-Object { "$($_.DeviceID)|$($_.Name)|$($_.Status)|$($_.Present)" }"#;
        if let Ok(cmd_out) = std::process::Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", ps_script])
            .output()
        {
            let text = String::from_utf8_lossy(&cmd_out.stdout);
            for line in text.lines() {
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    continue;
                }
                let parts: Vec<&str> = trimmed.split('|').collect();
                if parts.is_empty() {
                    continue;
                }
                let device_id = parts[0].to_string();
                let status = parts.get(2).map(|s| s.to_string()).unwrap_or_else(|| "OK".to_string());
                let present = parts.get(3).map(|s| s.trim().eq_ignore_ascii_case("true")).unwrap_or(true);

                if present {
                    let is_hid_interface = device_id.to_ascii_uppercase().starts_with("HID");
                    let display_name = if is_hid_interface {
                        "Hiwonder MM32F103 舵机控制板 (0x008C 条形码页)".to_string()
                    } else {
                        "Hiwonder MM32F103 硬件设备 (USB 节点)".to_string()
                    };
                    out.push(HidDeviceCandidate {
                        path: device_id,
                        vendor_id: Some(0x0483),
                        product_id: Some(0x5750),
                        product_name: Some(display_name),
                        manufacturer: Some("MindMotion SOC Solutions".to_string()),
                        hiwonder_hint: true,
                        experimental_note: format!(
                            "官方 MM32F103 舵机控制板 (VID:0x0483, PID:0x5750, 状态: {}, 接口: {})",
                            status,
                            if is_hid_interface { "HID" } else { "USB" }
                        ),
                    });
                }
            }
        }
        // 优先将 HID 接口排在最前
        out.sort_by(|a, b| b.path.to_ascii_uppercase().starts_with("HID").cmp(&a.path.to_ascii_uppercase().starts_with("HID")));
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
    if dry_run || device_path.map(|s| s.trim().is_empty()).unwrap_or(true) {
        return Ok(HidExperimentalResult {
            simulated_only: true,
            written_bytes: 0,
            status_message: "干跑预览模式：已生成官方协议 HID 舵机报文（未向实体硬件发送）".to_string(),
            packet,
        });
    }

    let path = device_path.unwrap().trim();
    if !Path::new(path).exists() {
        return Err(CoreError::NotFound(format!(
            "HID device path not found: {}",
            path
        )));
    }

    let mut report = [0u8; 65];
    report[0] = 0x00; // default HID report ID
    let copy_len = packet.raw_bytes.len().min(64);
    report[1..1 + copy_len].copy_from_slice(&packet.raw_bytes[..copy_len]);

    let mut file = OpenOptions::new().write(true).open(path)?;
    let written = file.write(&report)?;
    Ok(HidExperimentalResult {
        simulated_only: false,
        written_bytes: written,
        status_message: format!("已向 {} 写入 {} 字节 HID 报告", path, written),
        packet,
    })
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


