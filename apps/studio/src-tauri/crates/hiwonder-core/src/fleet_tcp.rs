use crate::error::{CoreError, Result};
use crate::models::{
    TcpActionReport, TcpCueProgram, TcpDiscoveredDevice, TcpDispatchResult, TcpRunReport,
    TcpStepLog,
};
use std::io::{Read, Write};
use std::net::{TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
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

/// Broadcast the original discovery probe and collect robot MAC/IP pairs.
pub fn discover(timeout_ms: u64, hints: &[String]) -> Result<Vec<TcpDiscoveredDevice>> {
    let sock = UdpSocket::bind("0.0.0.0:0")?;
    sock.set_broadcast(true)?;
    sock.set_read_timeout(Some(Duration::from_millis(150)))?;
    sock.send_to(b"CMD|0|$", "255.255.255.255:9027")?;
    // Limited broadcast is often dropped on Windows. Sweep the /24 subnets of
    // the IPs already in the roster by unicast; that also finds robots whose
    // DHCP address changed.
    for hint in hints {
        if let Ok(std::net::IpAddr::V4(v4)) = hint.parse::<std::net::IpAddr>() {
            let o = v4.octets();
            for i in 1u8..255 {
                let target = format!("{}.{}.{}.{}", o[0], o[1], o[2], i);
                let _ = sock.send_to(b"CMD|0|$", (target.as_str(), 9027));
            }
        }
    }
    let deadline = Instant::now() + Duration::from_millis(timeout_ms.max(500));
    let mut found: Vec<TcpDiscoveredDevice> = Vec::new();
    let mut buf = [0u8; 256];
    while Instant::now() < deadline {
        match sock.recv_from(&mut buf) {
            Ok((len, src)) => {
                let raw = String::from_utf8_lossy(&buf[..len]);
                let body = raw.split("|END").next().unwrap_or("");
                if let Some(mac) = body.strip_prefix("GROUP|Tonybot") {
                    if !mac.is_empty() {
                        let ip = src.ip().to_string();
                        if !found.iter().any(|d| d.ip == ip) {
                            found.push(TcpDiscoveredDevice {
                                mac: mac.to_string(),
                                ip,
                            });
                        }
                    }
                }
            }
            Err(_) => {
                let _ = sock.send_to(b"CMD|0|$", "255.255.255.255:9027");
            }
        }
    }
    found.sort_by(|a, b| a.ip.cmp(&b.ip));
    Ok(found)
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
    dispatch_raw(targets, move |_| build_action_frame(seq, group, repeat, false))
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
    let mut steps = program.steps.clone();
    steps.sort_by_key(|s| s.offset_ms);
    let start = Instant::now();
    let mut logs = Vec::new();
    let mut seq = 0u32;

    for step in &steps {
        while start.elapsed().as_millis() < step.offset_ms as u128 {
            if abort.load(Ordering::SeqCst) {
                let all = resolve_targets("ALL", roster);
                let _ = emergency_stop(&all, seq);
                return Ok(TcpRunReport {
                    program_id: program.id.clone(),
                    program_name: program.name.clone(),
                    aborted: true,
                    steps: logs,
                    total_elapsed_ms: start.elapsed().as_millis() as u64,
                });
            }
            thread::sleep(Duration::from_millis(10));
        }
        seq += 1;
        let targets = resolve_targets(&step.target_group, roster);
        let dispatches = if let Some(group) = step.action_group {
            run_action_group(&targets, group, step.repeat.max(1), seq)
        } else {
            dispatch_pose(&targets, &step.pose, step.duration_ms, seq)
        };
        logs.push(TcpStepLog {
            step_id: step.id.clone(),
            label: step.label.clone(),
            offset_ms: start.elapsed().as_millis() as u64,
            dispatches,
        });
    }

    let all = resolve_targets("ALL", roster);
    seq += 1;
    let _ = emergency_stop(&all, seq);
    Ok(TcpRunReport {
        program_id: program.id.clone(),
        program_name: program.name.clone(),
        aborted: false,
        steps: logs,
        total_elapsed_ms: start.elapsed().as_millis() as u64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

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
    fn resolves_groups() {
        let roster = vec![
            ("192.168.1.1".into(), "lead".into(), "front".into()),
            ("192.168.1.2".into(), "wing".into(), "back".into()),
        ];
        assert_eq!(resolve_targets("ALL", &roster).len(), 2);
        assert_eq!(resolve_targets("front", &roster).len(), 1);
        assert_eq!(resolve_targets("wing", &roster)[0].0, "192.168.1.2");
    }
}
