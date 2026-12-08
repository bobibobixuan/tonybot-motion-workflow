use crate::error::{CoreError, Result};
use crate::models::{
    DeliveryPlan, DeviceCalibration, DiscoveredDevice, DispatchResult, DispatchTarget, RobotModel,
};
use std::collections::HashMap;
use std::net::{SocketAddr, UdpSocket};
use std::thread;
use std::time::{Duration, Instant};

pub const RECV_PORT: u16 = 9025;
pub const SEND_PORT: u16 = 9027;
pub const DISCOVERY_PAYLOAD: &str = "CMD|0|$";

pub fn parse_discovery_reply(raw: &str) -> Option<String> {
    let cleaned = raw
        .trim_matches('\0')
        .split("|END")
        .next()
        .unwrap_or("")
        .trim();
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned.to_string())
    }
}

pub fn build_command_payload(model: RobotModel, action: i32, action_type: i32) -> String {
    match model {
        RobotModel::MechDog => format!("CMD|2|{}|{}|$", action_type, action),
        RobotModel::Tonybot | RobotModel::LeArm => format!("CMD|2|{}|$", action),
    }
}

pub fn compute_delivery_plan(
    probed: u8,
    replies: u8,
    median_rtt_ms: Option<u64>,
    model_mismatch: bool,
) -> (String, DeliveryPlan) {
    if model_mismatch {
        return (
            "device-mismatch".to_string(),
            DeliveryPlan {
                copies: 0,
                delay_ms: 0,
            },
        );
    }
    if replies == 0 {
        return (
            "offline".to_string(),
            DeliveryPlan {
                copies: 0,
                delay_ms: 0,
            },
        );
    }

    let rtt = median_rtt_ms.unwrap_or(80);
    let delay_ms = (rtt / 2 + 18).clamp(30, 160);
    if replies == probed && rtt <= 90 {
        (
            "ready".to_string(),
            DeliveryPlan {
                copies: 1,
                delay_ms,
            },
        )
    } else if replies.saturating_mul(2) >= probed {
        (
            "degraded".to_string(),
            DeliveryPlan {
                copies: 2,
                delay_ms,
            },
        )
    } else {
        (
            "degraded".to_string(),
            DeliveryPlan {
                copies: 3,
                delay_ms,
            },
        )
    }
}

fn bind_fleet_socket() -> Result<UdpSocket> {
    let sock = UdpSocket::bind(SocketAddr::from(([0, 0, 0, 0], RECV_PORT))).map_err(|e| {
        CoreError::Network(format!(
            "Failed to bind UDP port {}: {} (ensure no other GroupControl app holds port {})",
            RECV_PORT, e, RECV_PORT
        ))
    })?;
    sock.set_broadcast(true)?;
    sock.set_read_timeout(Some(Duration::from_millis(120)))?;
    Ok(sock)
}

pub fn scan_robots(timeout_ms: u64, broadcast_ip: Option<&str>) -> Result<Vec<DiscoveredDevice>> {
    let sock = bind_fleet_socket()?;
    let target_ip = broadcast_ip.unwrap_or("255.255.255.255");
    let dest = format!("{}:{}", target_ip, SEND_PORT);

    let mut found: HashMap<String, DiscoveredDevice> = HashMap::new();
    let start = Instant::now();
    let deadline = Duration::from_millis(timeout_ms.clamp(500, 10_000));
    let mut last_ping = Instant::now() - Duration::from_secs(2);
    let mut buf = [0u8; 1024];

    while start.elapsed() < deadline {
        if last_ping.elapsed() >= Duration::from_millis(900) {
            let _ = sock.send_to(DISCOVERY_PAYLOAD.as_bytes(), &dest);
            last_ping = Instant::now();
        }
        match sock.recv_from(&mut buf) {
            Ok((len, src)) => {
                let raw = String::from_utf8_lossy(&buf[..len]).into_owned();
                if let Some(id) = parse_discovery_reply(&raw) {
                    let ip = src.ip().to_string();
                    found.entry(ip.clone()).or_insert_with(|| DiscoveredDevice {
                        model: RobotModel::from_device_id(&id),
                        id,
                        ip,
                        raw_reply: raw,
                        rtt_ms: last_ping.elapsed().as_millis() as u64,
                    });
                }
            }
            Err(_) => continue,
        }
    }

    let mut items: Vec<_> = found.into_values().collect();
    items.sort_by(|a, b| a.ip.cmp(&b.ip));
    Ok(items)
}

pub fn calibrate_device(
    ip: &str,
    target_model: RobotModel,
    probes: u8,
    per_probe_timeout_ms: u64,
) -> Result<DeviceCalibration> {
    let sock = bind_fleet_socket()?;
    let dest = format!("{}:{}", ip, SEND_PORT);
    let probe_count = probes.clamp(1, 5);
    let mut rtts = Vec::new();
    let mut reply_id: Option<String> = None;
    let mut detected_model: Option<RobotModel> = None;
    let mut buf = [0u8; 1024];

    for _ in 0..probe_count {
        let sent_at = Instant::now();
        sock.send_to(DISCOVERY_PAYLOAD.as_bytes(), &dest)?;
        let limit = Duration::from_millis(per_probe_timeout_ms.clamp(150, 2000));
        while sent_at.elapsed() < limit {
            if let Ok((len, src)) = sock.recv_from(&mut buf) {
                if src.ip().to_string() == ip {
                    let raw = String::from_utf8_lossy(&buf[..len]).into_owned();
                    if let Some(id) = parse_discovery_reply(&raw) {
                        rtts.push(sent_at.elapsed().as_millis() as u64);
                        detected_model = RobotModel::from_device_id(&id);
                        reply_id = Some(id);
                        break;
                    }
                }
            }
        }
    }

    rtts.sort_unstable();
    let median_rtt = if rtts.is_empty() {
        None
    } else {
        Some(rtts[rtts.len() / 2])
    };
    let mismatch = detected_model
        .map(|m| m != target_model)
        .unwrap_or(false);
    let (status, recommended_plan) =
        compute_delivery_plan(probe_count, rtts.len() as u8, median_rtt, mismatch);

    Ok(DeviceCalibration {
        ip: ip.to_string(),
        target_model,
        probed: probe_count,
        replies: rtts.len() as u8,
        reply_id,
        detected_model,
        median_rtt_ms: median_rtt,
        status,
        recommended_plan,
    })
}

pub fn dispatch_command(
    targets: &[DispatchTarget],
    action: i32,
    action_type: i32,
) -> Result<Vec<DispatchResult>> {
    if targets.is_empty() {
        return Ok(Vec::new());
    }
    let sock = bind_fleet_socket()?;
    let mut results = Vec::with_capacity(targets.len());

    for t in targets {
        if t.copies == 0 {
            continue;
        }
        let payload = build_command_payload(t.model, action, action_type);
        let dest = format!("{}:{}", t.ip, SEND_PORT);
        let mut sent = 0u8;
        let mut err_msg = None;

        for copy_idx in 0..t.copies {
            match sock.send_to(payload.as_bytes(), &dest) {
                Ok(_) => sent += 1,
                Err(e) => {
                    err_msg = Some(e.to_string());
                    break;
                }
            }
            if copy_idx + 1 < t.copies && t.delay_ms > 0 {
                thread::sleep(Duration::from_millis(t.delay_ms.min(250)));
            }
        }

        results.push(DispatchResult {
            ip: t.ip.clone(),
            alias: t.alias.clone(),
            payload,
            copies_sent: sent,
            ok: err_msg.is_none() && sent > 0,
            error: err_msg,
        });
    }

    Ok(results)
}

pub fn emergency_stop(targets: &[DispatchTarget]) -> Result<Vec<DispatchResult>> {
    let stop_targets: Vec<DispatchTarget> = targets
        .iter()
        .cloned()
        .map(|mut t| {
            t.copies = t.copies.max(2);
            t.delay_ms = 25;
            t
        })
        .collect();
    dispatch_command(&stop_targets, 0, 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_udp_commands_per_robot_model() {
        assert_eq!(build_command_payload(RobotModel::Tonybot, 12, 1), "CMD|2|12|$");
        assert_eq!(build_command_payload(RobotModel::MechDog, 5, 2), "CMD|2|2|5|$");
        assert_eq!(
            parse_discovery_reply("tonybot_3A|END\0\0").as_deref(),
            Some("tonybot_3A")
        );
    }

    #[test]
    fn adaptive_delivery_plan_handles_healthy_degraded_and_mismatch() {
        let (st_ok, p_ok) = compute_delivery_plan(3, 3, Some(40), false);
        assert_eq!(st_ok, "ready");
        assert_eq!(p_ok.copies, 1);
        assert_eq!(p_ok.delay_ms, 38);

        let (st_deg, p_deg) = compute_delivery_plan(3, 2, Some(150), false);
        assert_eq!(st_deg, "degraded");
        assert_eq!(p_deg.copies, 2);

        let (st_mis, p_mis) = compute_delivery_plan(3, 3, Some(20), true);
        assert_eq!(st_mis, "device-mismatch");
        assert_eq!(p_mis.copies, 0);
    }
}

