use std::{
    collections::{HashMap, HashSet},
    net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket},
    thread,
    time::{Duration, Instant},
};

use crate::models::{
    CalibratedSendReport, CalibrationEntry, CalibrationReport, DeviceAssignment, DeviceInfo,
    SendReport,
};

const RECEIVE_PORT: u16 = 9025;
const SEND_PORT: u16 = 9027;
const PROBE_COMMAND: &[u8] = b"CMD|0|$";

pub fn scan_devices() -> Result<Vec<DeviceInfo>, String> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, RECEIVE_PORT))
        .map_err(|error| format!("UDP 端口 {RECEIVE_PORT} 初始化失败: {error}"))?;
    socket
        .set_broadcast(true)
        .map_err(|error| format!("无法开启 UDP 广播: {error}"))?;
    socket
        .set_read_timeout(Some(Duration::from_millis(80)))
        .map_err(|error| format!("无法设置 UDP 接收超时: {error}"))?;

    let mut seen = HashSet::new();
    let mut devices = Vec::new();
    let mut buffer = [0_u8; 512];
    let deadline = Instant::now() + Duration::from_secs(4);
    while Instant::now() < deadline {
        socket
            .send_to(PROBE_COMMAND, (Ipv4Addr::BROADCAST, SEND_PORT))
            .map_err(|error| format!("扫描广播失败: {error}"))?;
        let cycle_end = Instant::now() + Duration::from_millis(100);
        while Instant::now() < cycle_end {
            match socket.recv_from(&mut buffer) {
                Ok((size, address)) => {
                    let device_id = parse_device_id(&buffer[..size]);
                    let ip = address.ip().to_string();
                    if !device_id.is_empty() && seen.insert(format!("{ip}|{device_id}")) {
                        devices.push(DeviceInfo { ip, device_id });
                    }
                }
                Err(error)
                    if error.kind() == std::io::ErrorKind::WouldBlock
                        || error.kind() == std::io::ErrorKind::TimedOut => break,
                Err(error) => return Err(format!("扫描接收失败: {error}")),
            }
        }
    }
    devices.sort_by(|left, right| left.ip.cmp(&right.ip));
    Ok(devices)
}

pub fn broadcast(command: &str, repeat: u32, delay_ms: u64) -> Result<SendReport, String> {
    let socket = sender_socket()?;
    let repeat = repeat.max(1);
    for _ in 0..repeat {
        socket
            .send_to(command.as_bytes(), (Ipv4Addr::BROADCAST, SEND_PORT))
            .map_err(|error| format!("动作广播失败: {error}"))?;
        pause(delay_ms);
    }
    Ok(SendReport { sent: 1, failed: 0 })
}

pub fn send_assignments(
    assignments: &[DeviceAssignment],
    repeat: u32,
    delay_ms: u64,
) -> Result<SendReport, String> {
    let socket = sender_socket()?;
    let repeat = repeat.max(1);
    let mut sent = 0;
    let mut failed = 0;
    for _ in 0..repeat {
        for assignment in assignments {
            let Some(target) = target_address(&assignment.ip) else {
                failed += 1;
                continue;
            };
            match socket.send_to(
                assignment.robot.command(assignment.action_type, assignment.action).as_bytes(),
                target,
            ) {
                Ok(_) => sent += 1,
                Err(_) => failed += 1,
            }
        }
        pause(delay_ms);
    }
    Ok(SendReport { sent, failed })
}

pub fn calibrate_assignments(
    assignments: &[DeviceAssignment],
    probe_count: u32,
    probe_timeout_ms: u64,
) -> Result<CalibrationReport, String> {
    let socket = probe_socket()?;
    Ok(calibrate_with_socket(
        &socket,
        assignments,
        probe_count,
        probe_timeout_ms,
    ))
}

pub fn calibrate_and_send_assignments(
    assignments: &[DeviceAssignment],
    probe_count: u32,
    probe_timeout_ms: u64,
) -> Result<CalibratedSendReport, String> {
    let socket = probe_socket()?;
    let calibration = calibrate_with_socket(&socket, assignments, probe_count, probe_timeout_ms);
    let delivery = send_calibrated_with_socket(&socket, assignments, &calibration.entries);
    Ok(CalibratedSendReport {
        calibration,
        delivery,
    })
}

fn calibrate_with_socket(
    socket: &UdpSocket,
    assignments: &[DeviceAssignment],
    probe_count: u32,
    probe_timeout_ms: u64,
) -> CalibrationReport {
    let probes = probe_count.clamp(2, 5);
    let timeout = Duration::from_millis(probe_timeout_ms.clamp(80, 1_500));
    let mut entries = Vec::with_capacity(assignments.len());

    for assignment in assignments {
        let Some(target) = target_address(&assignment.ip) else {
            entries.push(CalibrationEntry {
                ip: assignment.ip.clone(),
                device_id: assignment.device_id.clone(),
                observed_device_id: None,
                probes,
                replies: 0,
                median_rtt_ms: None,
                copies: 0,
                copy_delay_ms: 0,
                status: "invalid-address".to_owned(),
            });
            continue;
        };

        let expected_id = assignment.device_id.trim();
        let require_id_match = !expected_id.is_empty() && !expected_id.starts_with("Manual_");
        let mut replies = 0;
        let mut latencies = Vec::new();
        let mut observed_device_id = None;
        let mut mismatched = false;
        let mut transmit_failed = false;

        for attempt in 0..probes {
            drain_socket(socket);
            let started = Instant::now();
            if socket.send_to(PROBE_COMMAND, target).is_err() {
                transmit_failed = true;
                continue;
            }

            let deadline = started + timeout;
            while Instant::now() < deadline {
                let remaining = deadline.saturating_duration_since(Instant::now());
                let _ = socket.set_read_timeout(Some(remaining.min(Duration::from_millis(40))));
                let mut buffer = [0_u8; 512];
                match socket.recv_from(&mut buffer) {
                    Ok((size, source)) if source.ip() == target.ip() => {
                        let response_id = parse_device_id(&buffer[..size]);
                        if response_id.is_empty() {
                            continue;
                        }
                        observed_device_id = Some(response_id.clone());
                        if require_id_match && response_id != expected_id {
                            mismatched = true;
                            break;
                        }
                        replies += 1;
                        latencies.push(started.elapsed().as_millis() as u64);
                        break;
                    }
                    Ok(_) => continue,
                    Err(error)
                        if error.kind() == std::io::ErrorKind::WouldBlock
                            || error.kind() == std::io::ErrorKind::TimedOut => continue,
                    Err(_) => break,
                }
            }

            if attempt + 1 < probes {
                pause(24);
            }
        }

        let median_rtt_ms = median(&mut latencies);
        let (copies, copy_delay_ms) = delivery_plan(replies, probes, median_rtt_ms);
        let status = if mismatched {
            "device-mismatch"
        } else if transmit_failed && replies == 0 {
            "send-failed"
        } else if replies == 0 {
            "offline"
        } else if replies < probes {
            "unstable"
        } else {
            "ready"
        };
        entries.push(CalibrationEntry {
            ip: assignment.ip.clone(),
            device_id: assignment.device_id.clone(),
            observed_device_id,
            probes,
            replies,
            median_rtt_ms,
            copies: if mismatched { 0 } else { copies },
            copy_delay_ms,
            status: status.to_owned(),
        });
    }

    CalibrationReport { entries }
}

fn send_calibrated_with_socket(
    socket: &UdpSocket,
    assignments: &[DeviceAssignment],
    entries: &[CalibrationEntry],
) -> SendReport {
    let profiles = entries
        .iter()
        .map(|entry| (entry_key(&entry.ip, &entry.device_id), entry))
        .collect::<HashMap<_, _>>();
    let mut sent = 0;
    let mut failed = 0;

    for assignment in assignments {
        let key = entry_key(&assignment.ip, &assignment.device_id);
        let Some(profile) = profiles.get(&key) else {
            failed += 1;
            continue;
        };
        if profile.copies == 0 {
            failed += 1;
            continue;
        }
        let Some(target) = target_address(&assignment.ip) else {
            failed += 1;
            continue;
        };
        let command = assignment.robot.command(assignment.action_type, assignment.action);
        for copy in 0..profile.copies {
            match socket.send_to(command.as_bytes(), target) {
                Ok(_) => sent += 1,
                Err(_) => failed += 1,
            }
            if copy + 1 < profile.copies {
                pause(profile.copy_delay_ms);
            }
        }
    }
    SendReport { sent, failed }
}

fn delivery_plan(replies: u32, probes: u32, median_rtt_ms: Option<u64>) -> (u32, u64) {
    if replies == 0 || probes == 0 {
        return (0, 0);
    }
    let copies = if replies == probes && median_rtt_ms.unwrap_or(150) <= 90 {
        1
    } else if replies.saturating_mul(2) >= probes {
        2
    } else {
        3
    };
    let delay = median_rtt_ms
        .map(|rtt| (rtt / 2 + 18).clamp(30, 160))
        .unwrap_or(80);
    (copies, delay)
}

fn probe_socket() -> Result<UdpSocket, String> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, RECEIVE_PORT))
        .map_err(|error| format!("校准监听端口 {RECEIVE_PORT} 初始化失败: {error}"))?;
    socket
        .set_broadcast(true)
        .map_err(|error| format!("无法开启 UDP 广播: {error}"))?;
    socket
        .set_read_timeout(Some(Duration::from_millis(40)))
        .map_err(|error| format!("无法设置校准接收超时: {error}"))?;
    Ok(socket)
}

fn sender_socket() -> Result<UdpSocket, String> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0))
        .map_err(|error| format!("UDP 发送器初始化失败: {error}"))?;
    socket
        .set_broadcast(true)
        .map_err(|error| format!("无法开启 UDP 广播: {error}"))?;
    Ok(socket)
}

fn target_address(ip: &str) -> Option<SocketAddr> {
    ip.trim()
        .parse::<IpAddr>()
        .ok()
        .map(|address| SocketAddr::new(address, SEND_PORT))
}

fn parse_device_id(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes)
        .replace("|END", "")
        .trim()
        .to_owned()
}

fn entry_key(ip: &str, device_id: &str) -> String {
    format!("{}|{}", ip.trim(), device_id.trim())
}

fn drain_socket(socket: &UdpSocket) {
    let _ = socket.set_nonblocking(true);
    let mut buffer = [0_u8; 512];
    while socket.recv_from(&mut buffer).is_ok() {}
    let _ = socket.set_nonblocking(false);
}

fn median(values: &mut [u64]) -> Option<u64> {
    if values.is_empty() {
        return None;
    }
    values.sort_unstable();
    Some(values[values.len() / 2])
}

fn pause(delay_ms: u64) {
    if delay_ms > 0 {
        thread::sleep(Duration::from_millis(delay_ms));
    }
}

#[cfg(test)]
mod tests {
    use super::delivery_plan;

    #[test]
    fn stable_links_only_receive_one_copy() {
        assert_eq!(delivery_plan(3, 3, Some(42)), (1, 39));
    }

    #[test]
    fn unstable_links_receive_limited_adaptive_copies() {
        assert_eq!(delivery_plan(2, 3, Some(125)), (2, 80));
        assert_eq!(delivery_plan(1, 3, None), (3, 80));
        assert_eq!(delivery_plan(0, 3, None), (0, 0));
    }
}
