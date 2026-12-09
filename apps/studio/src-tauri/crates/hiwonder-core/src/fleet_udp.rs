use crate::error::{CoreError, Result};
use crate::models::{
    DeliveryPlan, DeviceCalibration, DiscoveredDevice, DispatchResult, DispatchTarget, RobotModel,
};
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};
use std::process::Command;
use std::thread;
use std::time::{Duration, Instant};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

pub const RECV_PORT: u16 = 9025;
pub const SEND_PORT: u16 = 9027;
pub const DISCOVERY_PAYLOAD: &str = "CMD|0|$";
pub const SCAN_TIMEOUT_MS_DEFAULT: u64 = 1200;
pub const DISPATCH_COPIES_DEFAULT: u8 = 3;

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

pub fn parse_subnet_prefix(input: &str) -> Option<[u8; 3]> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return None;
    }
    let no_cidr = trimmed.split('/').next().unwrap_or(trimmed).trim_end_matches('.');
    let parts: Vec<&str> = no_cidr.split('.').collect();
    if parts.len() < 3 || parts.len() > 4 {
        return None;
    }
    let a: u8 = parts[0].parse().ok()?;
    let b: u8 = parts[1].parse().ok()?;
    let c: u8 = parts[2].parse().ok()?;
    if parts.len() == 4 {
        let _: u8 = parts[3].parse().ok()?;
    }
    // Reject loopback, unspecified, link-local, multicast
    if a == 0 || a == 127 || (a == 169 && b == 254) || a >= 224 {
        return None;
    }
    Some([a, b, c])
}

fn is_private_lan_prefix(p: [u8; 3]) -> bool {
    p[0] == 10 || (p[0] == 192 && p[1] == 168) || (p[0] == 172 && (16..=31).contains(&p[1]))
}

fn push_unique_subnet(out: &mut Vec<[u8; 3]>, p: [u8; 3]) {
    if !out.contains(&p) {
        out.push(p);
    }
}

/// Parse active private IPv4 /24 subnets from Windows `ipconfig` output (English & localized Chinese).
/// Physical LAN adapters are returned ahead of virtual switches (vEthernet / WSL / Hyper-V / Docker / VPN).
pub fn parse_windows_ipconfig_subnets(text: &str) -> Vec<[u8; 3]> {
    let mut physical: Vec<[u8; 3]> = Vec::new();
    let mut virtual_only: Vec<[u8; 3]> = Vec::new();
    let mut current_is_virtual = false;

    for line in text.lines() {
        let trimmed = line.trim();
        // Top-level adapter header lines start at column 0 and end with ':'
        if !line.starts_with(' ') && !line.starts_with('\t') && trimmed.ends_with(':') {
            let lower = trimmed.to_ascii_lowercase();
            current_is_virtual = lower.contains("vethernet")
                || lower.contains("wsl")
                || lower.contains("hyper-v")
                || lower.contains("docker")
                || lower.contains("vmware")
                || lower.contains("virtualbox")
                || lower.contains("loopback")
                || lower.contains("mihomo")
                || lower.contains("clash")
                || lower.contains("tailscale")
                || lower.contains("wireguard")
                || lower.contains("zerotier");
            continue;
        }
        if !line.contains("IPv4") && !line.contains("IP Address") {
            continue;
        }
        if let Some(rhs) = line.split(':').nth(1) {
            // Strip localized suffixes such as "(Preferred)" or "(首选)"
            let candidate = rhs.split('(').next().unwrap_or(rhs).trim();
            if let Ok(IpAddr::V4(v4)) = candidate.parse::<IpAddr>() {
                let o = v4.octets();
                let p = [o[0], o[1], o[2]];
                if is_private_lan_prefix(p) {
                    if current_is_virtual {
                        push_unique_subnet(&mut virtual_only, p);
                    } else {
                        push_unique_subnet(&mut physical, p);
                    }
                }
            }
        }
    }

    if physical.is_empty() {
        virtual_only
    } else {
        physical
    }
}

/// Auto-detect local private IPv4 /24 subnets (default route + NIC enumeration)
/// merged with user/roster hints so scanning works out-of-the-box even on an empty roster
/// or multi-homed Windows machines where 255.255.255.255 broadcast is dropped.
pub fn detect_local_subnets(hints: &[String]) -> Vec<[u8; 3]> {
    let mut subnets: Vec<[u8; 3]> = Vec::new();
    for h in hints {
        if let Some(p) = parse_subnet_prefix(h) {
            push_unique_subnet(&mut subnets, p);
        }
    }

    // 1. Default-route outbound interface probe (no packets actually sent)
    for probe_target in ["8.8.8.8:80", "192.168.1.1:80", "192.168.43.1:80"] {
        if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
            if sock.connect(probe_target).is_ok() {
                if let Ok(SocketAddr::V4(v4)) = sock.local_addr() {
                    let o = v4.ip().octets();
                    let p = [o[0], o[1], o[2]];
                    if is_private_lan_prefix(p) {
                        push_unique_subnet(&mut subnets, p);
                    }
                }
            }
        }
    }

    // 2. Enumerate active private LAN adapters
    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        if let Ok(output) = Command::new("ipconfig")
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            let text = String::from_utf8_lossy(&output.stdout);
            for p in parse_windows_ipconfig_subnets(&text) {
                push_unique_subnet(&mut subnets, p);
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        if let Ok(output) = Command::new("hostname").arg("-I").output() {
            let text = String::from_utf8_lossy(&output.stdout);
            for token in text.split_whitespace() {
                if let Ok(IpAddr::V4(v4)) = token.parse::<IpAddr>() {
                    let o = v4.octets();
                    let p = [o[0], o[1], o[2]];
                    if is_private_lan_prefix(p) {
                        push_unique_subnet(&mut subnets, p);
                    }
                }
            }
        }
    }

    // Prioritize 192.168.* (Wi-Fi routers & mobile hotspots) ahead of 172.* virtual NICs
    subnets.sort_by_key(|p| match p[0] {
        192 => 0u8,
        10 => 1u8,
        _ => 2u8,
    });
    subnets.truncate(4);
    subnets
}

pub fn format_subnet_cidr(p: [u8; 3]) -> String {
    format!("{}.{}.{}.0/24", p[0], p[1], p[2])
}

pub fn scan_robots(timeout_ms: u64, broadcast_ip: Option<&str>) -> Result<Vec<DiscoveredDevice>> {
    scan_robots_with_hints(timeout_ms, broadcast_ip, &[])
}

pub fn scan_robots_with_hints(
    timeout_ms: u64,
    broadcast_ip: Option<&str>,
    hints: &[String],
) -> Result<Vec<DiscoveredDevice>> {
    let sock = bind_fleet_socket()?;
    let target_ip = broadcast_ip
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("255.255.255.255");
    let primary_dest = format!("{}:{}", target_ip, SEND_PORT);

    let mut all_hints: Vec<String> = hints.to_vec();
    if target_ip != "255.255.255.255" {
        all_hints.push(target_ip.to_string());
    }
    let subnets = detect_local_subnets(&all_hints);

    let send_probes = |sock: &UdpSocket, unicast_sweep: bool| {
        let _ = sock.send_to(DISCOVERY_PAYLOAD.as_bytes(), &primary_dest);
        if target_ip != "255.255.255.255" {
            let _ = sock.send_to(
                DISCOVERY_PAYLOAD.as_bytes(),
                format!("255.255.255.255:{}", SEND_PORT),
            );
        }
        for p in &subnets {
            let bcast = SocketAddr::from((Ipv4Addr::new(p[0], p[1], p[2], 255), SEND_PORT));
            let _ = sock.send_to(DISCOVERY_PAYLOAD.as_bytes(), bcast);
            if unicast_sweep {
                for host in 1u8..255 {
                    let dst = SocketAddr::from((Ipv4Addr::new(p[0], p[1], p[2], host), SEND_PORT));
                    let _ = sock.send_to(DISCOVERY_PAYLOAD.as_bytes(), dst);
                }
            }
        }
    };

    let mut found: HashMap<String, DiscoveredDevice> = HashMap::new();
    let start = Instant::now();
    let deadline = Duration::from_millis(timeout_ms.clamp(500, 10_000));
    let mut last_ping = Instant::now() - Duration::from_secs(2);
    let mut swept_once = false;
    let mut buf = [0u8; 1024];

    while start.elapsed() < deadline {
        if last_ping.elapsed() >= Duration::from_millis(850) {
            send_probes(&sock, !swept_once);
            swept_once = true;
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

    #[test]
    fn parses_subnet_prefixes_from_ip_cidr_and_prefix() {
        assert_eq!(parse_subnet_prefix("192.168.43.18"), Some([192, 168, 43]));
        assert_eq!(parse_subnet_prefix("192.168.1.0/24"), Some([192, 168, 1]));
        assert_eq!(parse_subnet_prefix("10.0.5"), Some([10, 0, 5]));
        assert_eq!(parse_subnet_prefix("127.0.0.1"), None);
        assert_eq!(parse_subnet_prefix("169.254.10.2"), None);
        assert_eq!(parse_subnet_prefix("not-an-ip"), None);
    }

    #[test]
    fn parses_localized_windows_ipconfig_and_deprioritizes_virtual_nics() {
        let sample = r#"
Windows IP Configuration

Unknown adapter Mihomo:

   IPv4 Address. . . . . . . . . . . : 198.18.0.1

以太网适配器 以太网:

   IPv4 地址 . . . . . . . . . . . . : 192.168.3.156(首选)

Ethernet adapter vEthernet (WSL (Hyper-V firewall)):

   IPv4 Address. . . . . . . . . . . : 172.20.80.1(Preferred)
"#;
        assert_eq!(parse_windows_ipconfig_subnets(sample), vec![[192, 168, 3]]);

        let virtual_only = r#"
Ethernet adapter vEthernet (Default Switch):

   IPv4 Address. . . . . . . . . . . : 172.22.176.1
"#;
        assert_eq!(
            parse_windows_ipconfig_subnets(virtual_only),
            vec![[172, 22, 176]]
        );
    }
}

