use crate::error::{CoreError, Result};
use crate::fleet_udp;
use crate::models::{
    DeviceRosterItem, DiscoveredDevice, RobotModel, SmartScanReport, SmartScannedDevice,
    TcpActionReport, TcpCueProgram, TcpDiscoveredDevice, TcpDispatchResult, TcpRunReport,
    TcpStepLog,
};
use crate::scheduler::{resolve_exact_cue_robots, validate_exact_cue_step};
use std::collections::{BTreeMap, HashMap};
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

pub const TCP_PORT: u16 = 9028;
pub const STAND: [u16; 16] = [
    500, 387, 500, 593, 500, 575, 800, 724, 500, 612, 500, 406, 500, 425, 200, 275,
];

/// `b'RT' | seq:u32 | duration_ms:u16 | 16 x i16` = 40 bytes.
pub fn build_frame(seq: u32, duration_ms: u16, pose: &[u16]) -> Result<Vec<u8>> {
    if pose.len() != 16 {
        return Err(CoreError::Validation(
            "pose must have exactly 16 values".into(),
        ));
    }
    let mut out = Vec::with_capacity(40);
    out.extend_from_slice(b"RT");
    out.extend_from_slice(&seq.to_le_bytes());
    out.extend_from_slice(&duration_ms.to_le_bytes());
    for &p in pose {
        out.extend_from_slice(&(p.min(1000) as i16).to_le_bytes());
    }
    Ok(out)
}

fn recv_exact(sock: &mut TcpStream, n: usize) -> Result<Vec<u8>> {
    let mut out = vec![0u8; n];
    let mut read = 0;
    while read < n {
        let got = sock.read(&mut out[read..])?;
        if got == 0 {
            return Err(CoreError::Network("connection closed".into()));
        }
        read += got;
    }
    Ok(out)
}

fn connect(ip: &str) -> Result<(TcpStream, String)> {
    let addr: std::net::IpAddr = ip
        .parse()
        .map_err(|_| CoreError::Validation(format!("invalid IP: {}", ip)))?;
    let mut sock = TcpStream::connect_timeout(
        &std::net::SocketAddr::new(addr, TCP_PORT),
        Duration::from_millis(800),
    )?;
    sock.set_read_timeout(Some(Duration::from_secs(2)))?;
    sock.set_write_timeout(Some(Duration::from_secs(2)))?;
    let mut hello = vec![b'H', b'I'];
    hello.resize(40, 0);
    sock.write_all(&hello)?;
    let reply = recv_exact(&mut sock, 8)?;
    if &reply[..2] != b"ID" {
        return Err(CoreError::Network(format!("bad ID reply: {:02X?}", reply)));
    }
    let mac = reply[2..].iter().map(|b| format!("{:02X}", b)).collect();
    Ok((sock, mac))
}

fn probe_tcp_fast(ip: Ipv4Addr, connect_timeout_ms: u64) -> Option<(String, u64)> {
    let t0 = Instant::now();
    let mut sock = TcpStream::connect_timeout(
        &SocketAddr::from((ip, TCP_PORT)),
        Duration::from_millis(connect_timeout_ms),
    )
    .ok()?;
    let _ = sock.set_read_timeout(Some(Duration::from_millis(450)));
    let _ = sock.set_write_timeout(Some(Duration::from_millis(450)));
    let mut hello = vec![b'H', b'I'];
    hello.resize(40, 0);
    sock.write_all(&hello).ok()?;
    let reply = recv_exact(&mut sock, 8).ok()?;
    if &reply[..2] != b"ID" {
        return None;
    }
    let mac = reply[2..].iter().map(|b| format!("{:02X}", b)).collect();
    Some((mac, t0.elapsed().as_millis() as u64))
}

fn discover_with_rtt(timeout_ms: u64, hints: &[String]) -> Result<Vec<(TcpDiscoveredDevice, u64)>> {
    let subnets = fleet_udp::detect_local_subnets(hints);
    let results: Mutex<BTreeMap<String, (String, u64)>> = Mutex::new(BTreeMap::new());

    // Build candidate IPv4 host list from detected subnets (excluding .0 and .255)
    let mut hosts: Vec<Ipv4Addr> = Vec::with_capacity(subnets.len() * 254);
    for p in &subnets {
        for host in 1u8..255 {
            hosts.push(Ipv4Addr::new(p[0], p[1], p[2], host));
        }
    }

    let connect_ms = (timeout_ms / 10).clamp(160, 260);
    let cursor = AtomicUsize::new(0);
    let hosts_ref = &hosts;
    let results_ref = &results;
    let subnets_ref = &subnets;
    let cursor_ref = &cursor;

    thread::scope(|scope| {
        // Worker A: UDP quick probe on ephemeral port (catches GROUP|Tonybot<MAC> replies)
        scope.spawn(move || {
            if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
                let _ = sock.set_broadcast(true);
                let _ = sock.set_read_timeout(Some(Duration::from_millis(120)));
                let probe_start = Instant::now();
                let _ = sock.send_to(b"CMD|0|$", "255.255.255.255:9027");
                for p in subnets_ref {
                    let bcast = SocketAddr::from((Ipv4Addr::new(p[0], p[1], p[2], 255), 9027));
                    let _ = sock.send_to(b"CMD|0|$", bcast);
                    for host in 1u8..255 {
                        let dst = SocketAddr::from((Ipv4Addr::new(p[0], p[1], p[2], host), 9027));
                        let _ = sock.send_to(b"CMD|0|$", dst);
                    }
                }
                let deadline = Instant::now() + Duration::from_millis(timeout_ms.clamp(600, 3000));
                let mut buf = [0u8; 256];
                while Instant::now() < deadline {
                    if let Ok((len, src)) = sock.recv_from(&mut buf) {
                        let raw = String::from_utf8_lossy(&buf[..len]);
                        let body = raw.split("|END").next().unwrap_or("");
                        if let Some(mac) = body.strip_prefix("GROUP|Tonybot") {
                            if !mac.is_empty() {
                                let rtt = probe_start.elapsed().as_millis() as u64;
                                if let Ok(mut guard) = results_ref.lock() {
                                    guard
                                        .entry(src.ip().to_string())
                                        .or_insert_with(|| (mac.to_string(), rtt.max(1)));
                                }
                            }
                        }
                    }
                }
            }
        });

        // Workers B: Direct parallel TCP 9028 handshake sweep across detected /24 subnets
        let worker_count = 48usize.min(hosts_ref.len().max(1));
        for _ in 0..worker_count {
            scope.spawn(move || loop {
                let idx = cursor_ref.fetch_add(1, Ordering::Relaxed);
                if idx >= hosts_ref.len() {
                    break;
                }
                let ip = hosts_ref[idx];
                if let Some((mac, rtt)) = probe_tcp_fast(ip, connect_ms) {
                    if let Ok(mut guard) = results_ref.lock() {
                        guard.insert(ip.to_string(), (mac, rtt.max(1)));
                    }
                }
            });
        }
    });

    let found = results
        .into_inner()
        .unwrap_or_default()
        .into_iter()
        .map(|(ip, (mac, rtt))| (TcpDiscoveredDevice { mac, ip }, rtt))
        .collect();
    Ok(found)
}

/// Discover online Tonybot TCP 9028 devices using:
/// 1) Auto-detected local LAN /24 subnets + roster/user hints (works even with empty roster);
/// 2) Parallel direct TCP 9028 handshake sweep (works even when Windows drops UDP broadcast);
/// 3) UDP 9027 broadcast + subnet-directed unicast discovery in parallel.
pub fn discover(timeout_ms: u64, hints: &[String]) -> Result<Vec<TcpDiscoveredDevice>> {
    Ok(discover_with_rtt(timeout_ms, hints)?
        .into_iter()
        .map(|(dev, _)| dev)
        .collect())
}

pub fn merge_smart_scan_results(
    tcp_devices: Vec<(TcpDiscoveredDevice, u64)>,
    udp_devices: Vec<DiscoveredDevice>,
) -> Vec<SmartScannedDevice> {
    let mut merged: BTreeMap<String, SmartScannedDevice> = BTreeMap::new();

    for d in udp_devices {
        let subnet = fleet_udp::parse_subnet_prefix(&d.ip)
            .map(fleet_udp::format_subnet_cidr)
            .unwrap_or_default();
        merged.insert(
            d.ip.clone(),
            SmartScannedDevice {
                ip: d.ip,
                mac: None,
                device_id: Some(d.id),
                model: d.model,
                supports_tcp: false,
                supports_udp: true,
                rtt_ms: d.rtt_ms,
                subnet,
            },
        );
    }

    for (d, tcp_rtt_ms) in tcp_devices {
        let subnet = fleet_udp::parse_subnet_prefix(&d.ip)
            .map(fleet_udp::format_subnet_cidr)
            .unwrap_or_default();
        merged
            .entry(d.ip.clone())
            .and_modify(|existing| {
                existing.mac = Some(d.mac.clone());
                existing.supports_tcp = true;
                if existing.rtt_ms == 0 && tcp_rtt_ms > 0 {
                    existing.rtt_ms = tcp_rtt_ms;
                }
                if existing.model.is_none() {
                    existing.model = Some(RobotModel::Tonybot);
                }
            })
            .or_insert_with(|| SmartScannedDevice {
                ip: d.ip,
                mac: Some(d.mac),
                device_id: None,
                model: Some(RobotModel::Tonybot),
                supports_tcp: true,
                supports_udp: false,
                rtt_ms: tcp_rtt_ms,
                subnet,
            });
    }

    merged.into_values().collect()
}

/// Unified smart scanner: probes BOTH UDP 9027/9025 AND TCP 9028 across all detected
/// local LAN subnets + user hints in parallel, merging protocol capabilities per IP.
pub fn smart_scan(
    timeout_ms: u64,
    hints: &[String],
    broadcast_ip: Option<&str>,
) -> SmartScanReport {
    let start = Instant::now();
    let mut all_hints = hints.to_vec();
    if let Some(b) = broadcast_ip {
        if !b.trim().is_empty() && b.trim() != "255.255.255.255" {
            all_hints.push(b.trim().to_string());
        }
    }
    let scanned_subnets = fleet_udp::detect_local_subnets(&all_hints)
        .into_iter()
        .map(fleet_udp::format_subnet_cidr)
        .collect();

    let mut tcp_res: Vec<(TcpDiscoveredDevice, u64)> = Vec::new();
    let mut udp_res: Vec<DiscoveredDevice> = Vec::new();
    let mut udp_error: Option<String> = None;

    thread::scope(|scope| {
        let h_tcp = scope.spawn(|| discover_with_rtt(timeout_ms, &all_hints).unwrap_or_default());
        let h_udp =
            scope.spawn(|| fleet_udp::scan_robots_with_hints(timeout_ms, broadcast_ip, &all_hints));
        if let Ok(list) = h_tcp.join() {
            tcp_res = list;
        }
        if let Ok(res) = h_udp.join() {
            match res {
                Ok(list) => udp_res = list,
                Err(e) => udp_error = Some(e.to_string()),
            }
        }
    });

    let devices = merge_smart_scan_results(tcp_res, udp_res);
    SmartScanReport {
        devices,
        scanned_subnets,
        elapsed_ms: start.elapsed().as_millis() as u64,
        udp_error,
    }
}

/// Handshake only; returns the 12-hex-char MAC.
pub fn ping(ip: &str) -> Result<String> {
    let (_sock, mac) = connect(ip)?;
    Ok(mac)
}

pub fn ping_retry(ip: &str, attempts: u8) -> Result<String> {
    let mut last = "unknown error".to_string();
    for _ in 0..attempts.max(1) {
        match ping(ip) {
            Ok(mac) => return Ok(mac),
            Err(e) => {
                last = e.to_string();
                thread::sleep(Duration::from_millis(250));
            }
        }
    }
    Err(CoreError::Network(format!("{}: {}", ip, last)))
}

fn send_one(ip: &str, alias: &str, seq: u32, pose: &[u16], duration_ms: u16) -> TcpDispatchResult {
    let result: Result<(u8, f64, f64)> = (|| {
        let (mut sock, _mac) = connect(ip)?;
        sock.write_all(&build_frame(seq, duration_ms, pose)?)?;
        let ack = recv_exact(&mut sock, 12)?;
        if &ack[..2] != b"AK" {
            return Err(CoreError::Network(format!("bad ACK: {:02X?}", ack)));
        }
        let ack_seq = u32::from_le_bytes([ack[2], ack[3], ack[4], ack[5]]);
        if ack_seq != seq {
            return Err(CoreError::Network(format!(
                "seq mismatch {} != {}",
                ack_seq, seq
            )));
        }
        let status = ack[6];
        let pitch = i16::from_le_bytes([ack[7], ack[8]]) as f64 / 10.0;
        let roll = i16::from_le_bytes([ack[9], ack[10]]) as f64 / 10.0;
        Ok((status, pitch, roll))
    })();
    match result {
        Ok((status, pitch, roll)) => TcpDispatchResult {
            ip: ip.to_string(),
            alias: alias.to_string(),
            ok: true,
            status,
            pitch,
            roll,
            error: None,
        },
        Err(e) => TcpDispatchResult {
            ip: ip.to_string(),
            alias: alias.to_string(),
            ok: false,
            status: 0,
            pitch: 0.0,
            roll: 0.0,
            error: Some(e.to_string()),
        },
    }
}

/// Send the same pose to every target in parallel, each with its own short-lived
/// TCP connection (the firmware accepts only one connection at a time).
pub fn dispatch_pose(
    targets: &[(String, String)], // (ip, alias)
    pose: &[u16],
    duration_ms: u16,
    seq: u32,
) -> Vec<TcpDispatchResult> {
    let mut out = Vec::with_capacity(targets.len());
    thread::scope(|scope| {
        let handles: Vec<_> = targets
            .iter()
            .map(|(ip, alias)| scope.spawn(move || send_one(ip, alias, seq, pose, duration_ms)))
            .collect();
        for h in handles {
            if let Ok(r) = h.join() {
                out.push(r);
            }
        }
    });
    out
}

pub fn emergency_stop(targets: &[(String, String)], seq: u32) -> Vec<TcpDispatchResult> {
    dispatch_pose(targets, &STAND, 800, seq)
}

fn build_action_frame(seq: u32, group: u8, repeat: u16, stop: bool) -> Vec<u8> {
    let mut out = Vec::with_capacity(40);
    out.extend_from_slice(if stop { b"AS" } else { b"AG" });
    out.extend_from_slice(&seq.to_le_bytes());
    if stop {
        out.resize(40, 0);
    } else {
        out.push(group);
        out.extend_from_slice(&repeat.to_le_bytes());
        out.resize(40, 0);
    }
    out
}

fn dispatch_raw(
    targets: &[(String, String)],
    build: impl Fn(&str) -> Vec<u8> + Send + Sync,
) -> Vec<TcpDispatchResult> {
    let mut out = Vec::with_capacity(targets.len());
    let build = &build;
    thread::scope(|scope| {
        let handles: Vec<_> = targets
            .iter()
            .map(|(ip, alias)| {
                scope.spawn(move || {
                    let result: Result<(u8, f64, f64)> = (|| {
                        let (mut sock, _mac) = connect(ip)?;
                        sock.write_all(&build(ip))?;
                        let ack = recv_exact(&mut sock, 12)?;
                        if &ack[..2] != b"AK" {
                            return Err(CoreError::Network("bad ACK".into()));
                        }
                        Ok((
                            ack[6],
                            i16::from_le_bytes([ack[7], ack[8]]) as f64 / 10.0,
                            i16::from_le_bytes([ack[9], ack[10]]) as f64 / 10.0,
                        ))
                    })();
                    match result {
                        Ok((status, pitch, roll)) => TcpDispatchResult {
                            ip: ip.clone(),
                            alias: alias.clone(),
                            ok: true,
                            status,
                            pitch,
                            roll,
                            error: None,
                        },
                        Err(e) => TcpDispatchResult {
                            ip: ip.clone(),
                            alias: alias.clone(),
                            ok: false,
                            status: 0,
                            pitch: 0.0,
                            roll: 0.0,
                            error: Some(e.to_string()),
                        },
                    }
                })
            })
            .collect();
        for h in handles {
            if let Ok(r) = h.join() {
                out.push(r);
            }
        }
    });
    out
}

/// Tell MM32 to play an action group stored in its own flash.
pub fn run_action_group(
    targets: &[(String, String)],
    group: u8,
    repeat: u16,
    seq: u32,
) -> Vec<TcpDispatchResult> {
    dispatch_raw(targets, move |_| {
        build_action_frame(seq, group, repeat, false)
    })
}

pub fn stop_action_group(targets: &[(String, String)], seq: u32) -> Vec<TcpDispatchResult> {
    dispatch_raw(targets, move |_| build_action_frame(seq, 0, 0, true))
}

fn probe_one(
    ip: &str,
    alias: &str,
    group: u8,
    repeat: u16,
    seq: u32,
    probe_ms: u64,
) -> TcpActionReport {
    let out = |ack_ok, status, motion, delta, samples, error| TcpActionReport {
        ip: ip.to_string(),
        alias: alias.to_string(),
        ack_ok,
        status,
        motion_detected: motion,
        max_delta: delta,
        samples,
        error,
    };
    let result: Result<(u8, f64, usize)> = (|| {
        let (mut sock, _mac) = connect(ip)?;
        sock.write_all(&build_action_frame(seq, group, repeat, false))?;
        let ack = recv_exact(&mut sock, 12)?;
        if &ack[..2] != b"AK" {
            return Err(CoreError::Network("bad AG ACK".into()));
        }
        let status = ack[6];
        let baseline = (
            i16::from_le_bytes([ack[7], ack[8]]) as f64 / 10.0,
            i16::from_le_bytes([ack[9], ack[10]]) as f64 / 10.0,
        );
        let mut max_delta = 0.0f64;
        let mut samples = 0usize;
        let start = Instant::now();
        while start.elapsed().as_millis() < probe_ms as u128 {
            thread::sleep(Duration::from_millis(200));
            let mut im = Vec::with_capacity(40);
            im.extend_from_slice(b"IM");
            im.extend_from_slice(&(seq + 1).to_le_bytes());
            im.resize(40, 0);
            sock.write_all(&im)?;
            let r = recv_exact(&mut sock, 12)?;
            if &r[..2] != b"AK" {
                continue;
            }
            let pitch = i16::from_le_bytes([r[7], r[8]]) as f64 / 10.0;
            let roll = i16::from_le_bytes([r[9], r[10]]) as f64 / 10.0;
            let d = ((pitch - baseline.0).powi(2) + (roll - baseline.1).powi(2)).sqrt();
            if d > max_delta {
                max_delta = d;
            }
            samples += 1;
        }
        Ok((status, max_delta, samples))
    })();
    match result {
        Ok((status, delta, samples)) => out(true, status, delta > 3.0, delta, samples, None),
        Err(e) => out(false, 0, false, 0.0, 0, Some(e.to_string())),
    }
}

/// Send an action group and verify actual motion via IMU polling.
pub fn run_action_group_probed(
    targets: &[(String, String)],
    group: u8,
    repeat: u16,
    seq: u32,
    probe_ms: u64,
) -> Vec<TcpActionReport> {
    let mut out = Vec::with_capacity(targets.len());
    thread::scope(|scope| {
        let handles: Vec<_> = targets
            .iter()
            .map(|(ip, alias)| {
                scope.spawn(move || probe_one(ip, alias, group, repeat, seq, probe_ms))
            })
            .collect();
        for h in handles {
            if let Ok(r) = h.join() {
                out.push(r);
            }
        }
    });
    out
}

fn resolve_targets(group: &str, roster: &[(String, String, String)]) -> Vec<(String, String)> {
    // (ip, alias, group_tag)
    roster
        .iter()
        .filter(|(_, alias, tag)| group == "ALL" || group == alias || group == tag)
        .map(|(ip, alias, _)| (ip.clone(), alias.clone()))
        .collect()
}

pub fn play_tcp_cue(
    program: &TcpCueProgram,
    roster: &[(String, String, String)],
    abort: &Arc<AtomicBool>,
) -> Result<TcpRunReport> {
    play_tcp_cue_with_targets(program, roster, &[], abort)
}

pub fn play_tcp_cue_with_targets(
    program: &TcpCueProgram,
    roster: &[(String, String, String)],
    formation_roster: &[DeviceRosterItem],
    abort: &Arc<AtomicBool>,
) -> Result<TcpRunReport> {
    let mut steps = program.steps.clone();
    steps.sort_by_key(|s| s.offset_ms);
    let exact_plan = steps.iter().any(|step| step.target_uids.is_some());
    let mut all = resolve_targets("ALL", roster);
    let mut end_by_uid = HashMap::new();
    let step_targets = steps
        .iter()
        .map(|step| {
            if !exact_plan {
                return Ok(resolve_targets(&step.target_group, roster));
            }
            let uids = step.target_uids.as_deref().unwrap_or_default();
            if step.repeat > 1 {
                return Err(CoreError::Validation(
                    "Formation repeats must use scheduled steps".into(),
                ));
            }
            validate_exact_cue_step(
                uids,
                step.action_group.map(i32::from),
                step.offset_ms,
                step.hold_ms.unwrap_or_default(),
                &mut end_by_uid,
            )?;
            Ok(resolve_exact_cue_robots(uids, formation_roster)?
                .into_iter()
                .map(|robot| (robot.ip.clone(), robot.alias.clone()))
                .collect())
        })
        .collect::<Result<Vec<_>>>()?;
    let end_ms = end_by_uid.values().copied().max().unwrap_or_default();
    if exact_plan {
        let mut uids: Vec<_> = end_by_uid.keys().map(|uid| uid.to_string()).collect();
        uids.sort();
        all = resolve_exact_cue_robots(&uids, formation_roster)?
            .into_iter()
            .map(|robot| (robot.ip.clone(), robot.alias.clone()))
            .collect();
    }
    let start = Instant::now();
    let mut logs = Vec::new();
    let mut seq = 0u32;
    let mut aborted = false;

    for (step, targets) in steps.iter().zip(step_targets) {
        loop {
            if abort.load(Ordering::SeqCst) {
                let _ = emergency_stop(&all, seq);
                return Ok(TcpRunReport {
                    program_id: program.id.clone(),
                    program_name: program.name.clone(),
                    aborted: true,
                    steps: logs,
                    total_elapsed_ms: start.elapsed().as_millis() as u64,
                });
            }
            if start.elapsed().as_millis() >= step.offset_ms as u128 {
                break;
            }
            thread::sleep(Duration::from_millis(10));
        }
        seq += 1;
        let dispatches = if let Some(group) = step.action_group {
            run_action_group(&targets, group, step.repeat.max(1), seq)
        } else {
            dispatch_pose(&targets, &step.pose, step.duration_ms, seq)
        };
        let failed =
            dispatches.len() != targets.len() || dispatches.iter().any(|dispatch| !dispatch.ok);
        logs.push(TcpStepLog {
            step_id: step.id.clone(),
            label: step.label.clone(),
            offset_ms: start.elapsed().as_millis() as u64,
            dispatches,
        });
        if exact_plan && failed {
            aborted = true;
            break;
        }
    }

    if exact_plan {
        while !aborted && start.elapsed().as_millis() < end_ms as u128 {
            aborted = abort.load(Ordering::SeqCst);
            if !aborted {
                thread::sleep(Duration::from_millis(10));
            }
        }
        aborted |= abort.load(Ordering::SeqCst);
    }
    if !exact_plan || aborted {
        let _ = emergency_stop(&all, seq + 1);
    }
    Ok(TcpRunReport {
        program_id: program.id.clone(),
        program_name: program.name.clone(),
        aborted,
        steps: logs,
        total_elapsed_ms: start.elapsed().as_millis() as u64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::TcpCueStep;

    #[test]
    fn builds_40_byte_frame() {
        let f = build_frame(7, 120, &STAND).unwrap();
        assert_eq!(f.len(), 40);
        assert_eq!(&f[..2], b"RT");
        assert_eq!(u32::from_le_bytes([f[2], f[3], f[4], f[5]]), 7);
        assert_eq!(u16::from_le_bytes([f[6], f[7]]), 120);
        assert_eq!(i16::from_le_bytes([f[8], f[9]]), 500);
    }

    #[test]
    fn rejects_bad_pose_length() {
        assert!(build_frame(1, 100, &[500; 15]).is_err());
    }

    #[test]
    fn builds_action_group_frame() {
        let f = build_action_frame(9, 21, 2, false);
        assert_eq!(f.len(), 40);
        assert_eq!(&f[..2], b"AG");
        assert_eq!(f[6], 21);
        assert_eq!(u16::from_le_bytes([f[7], f[8]]), 2);
        let s = build_action_frame(10, 0, 0, true);
        assert_eq!(&s[..2], b"AS");
    }

    #[test]
    fn tcp_formation_rejects_missing_uid_before_using_legacy_alias_targets() {
        let program = TcpCueProgram {
            id: "formation".into(),
            name: "formation".into(),
            steps: vec![TcpCueStep {
                id: "step".into(),
                target_group: "ALL".into(),
                target_uids: Some(vec!["missing-uid".into()]),
                action_group: Some(9),
                hold_ms: Some(800),
                ..TcpCueStep::default()
            }],
        };
        let roster = vec![("127.0.0.1".into(), "missing-uid".into(), "ALL".into())];
        let abort = Arc::new(AtomicBool::new(false));
        let error = play_tcp_cue(&program, &roster, &abort).unwrap_err();
        assert!(error
            .to_string()
            .contains("Invalid or duplicate Tonybot target"));
    }

    #[test]
    fn resolves_groups() {
        let roster = vec![
            ("192.168.1.1".into(), "lead".into(), "front".into()),
            ("192.168.1.2".into(), "wing".into(), "back".into()),
        ];
        assert_eq!(resolve_targets("ALL", &roster).len(), 2);
        assert_eq!(resolve_targets("front", &roster).len(), 1);
        assert_eq!(resolve_targets("wing", &roster)[0].0, "192.168.1.2");
    }

    #[test]
    fn merges_tcp_and_udp_scan_results_by_ip() {
        let tcp = vec![
            (
                TcpDiscoveredDevice {
                    mac: "AABBCCDDEEFF".into(),
                    ip: "192.168.1.20".into(),
                },
                9,
            ),
            (
                TcpDiscoveredDevice {
                    mac: "112233445566".into(),
                    ip: "192.168.1.21".into(),
                },
                17,
            ),
        ];
        let udp = vec![DiscoveredDevice {
            id: "Tonybot_20".into(),
            ip: "192.168.1.20".into(),
            model: Some(RobotModel::Tonybot),
            raw_reply: "Tonybot_20|END".into(),
            rtt_ms: 14,
        }];
        let merged = merge_smart_scan_results(tcp, udp);
        assert_eq!(merged.len(), 2);
        assert!(merged[0].supports_tcp && merged[0].supports_udp);
        assert_eq!(merged[0].mac.as_deref(), Some("AABBCCDDEEFF"));
        assert_eq!(merged[0].device_id.as_deref(), Some("Tonybot_20"));
        assert_eq!(merged[0].rtt_ms, 14);
        assert!(merged[1].supports_tcp && !merged[1].supports_udp);
        assert_eq!(merged[1].rtt_ms, 17);
    }
}
