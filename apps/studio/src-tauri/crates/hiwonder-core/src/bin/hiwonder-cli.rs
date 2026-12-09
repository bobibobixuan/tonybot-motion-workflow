use hiwonder_core::{
    config as comm_cfg, esp32_repl, fleet_udp, hid_servo,
    models::{DispatchTarget, RobotModel},
    rob_codec, rob_safety,
};
use std::env;
use std::fs;
use std::path::Path;

/// 编译期配置：来自 `hiwonder-core/src/config.rs`，修改后 cargo build 会重新编译 Rust 源码
fn config_default_group() -> u8 {
    comm_cfg::DEFAULT_GROUP
}

fn config_rob_file() -> String {
    resolve_path(comm_cfg::ROB_FILE)
}

fn config_ack_timeout_ms() -> i32 {
    comm_cfg::ACK_TIMEOUT_MS
}

/// 配置里的相对路径按“仓库根目录”兜底解析
fn resolve_path(p: &str) -> String {
    if Path::new(p).exists() {
        return p.to_string();
    }
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
    let cand = root.join(p);
    if cand.exists() {
        return normalize_path(&cand);
    }
    p.to_string()
}

fn normalize_path(p: &Path) -> String {
    let mut out = std::path::PathBuf::new();
    for comp in p.components() {
        match comp {
            std::path::Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    out.to_string_lossy().into_owned()
}

fn print_help() {
    println!(
        r#"Hiwonder CLI - 幻尔机器人融合通信与控制终端工具 (v0.2.0)

用法:
    hiwonder-cli <子命令> [选项...]

可用子命令:
    scan                      局域网广播扫描在线机器人 (UDP 9025/9027)
        --ip <广播地址>       默认: 255.255.255.255
        --timeout <毫秒>      默认: 1200

    dispatch                  向指定机器人或全员广播发送动作指令
        --ip <目标IP>         必填，机器人的局域网 IP
        --action <动作编号>   必填，动作组编号 (如 171)
        --type <动作类型>     可选，默认 2 (CMD|2|<action>|$)
        --model <机型>        可选，Tonybot | MechDog | LeArm (默认 Tonybot)
        --copies <重发次数>   可选，默认 3
        --delay <重发间隔ms>  可选，默认 35

    stop                      全员或单机急停 (CMD|2|0|$)
        --ip <目标IP>         可选，未指定时向 255.255.255.255 发送广播急停

    ports                     列出物理 USB 串口设备与 ESP32 识别提示

    probe                     探测指定串口的 MicroPython REPL
        --port <串口路径>     必填，如 /dev/ttyUSB0 或 COM5
        --baud <波特率>       可选，默认 115200
        --reset               可选，在连接前执行 DTR/RTS 80ms 硬复位

    upload                    通过串口上传文件到 ESP32 并校验哈希/字节数
        --port <串口路径>     必填，如 /dev/ttyUSB0 或 COM5
        --local <本地文件>    必填，要写入的文件路径 (如 main.py)
        --remote <远程文件>   可选，写入 ESP32 上的文件名 (默认 main.py)
        --baud <波特率>       可选，默认 115200
        --reset               可选，上传完成后复位 ESP32

    audit                     对本地 .rob 文件进行解析与静态安全审计
        <文件路径.rob>        必填，.rob 文件路径 (支持 --file，自动支持 EYPT 解密)

    play                      通过 ESP32 串口 REPL 有线直连实时串流播放 .rob 动作 (免 Flash / 免 Wi-Fi)
        <文件路径.rob>        必填，.rob 动作文件路径 (支持 --file)
        --port <串口路径>     可选，如 COM5 或 /dev/ttyUSB0 (默认自动探测)
        --baud <波特率>       可选，默认 115200
        --speed <倍速>        可选，默认 1.0 (如 0.5 或 1.5)
        --repeat <循环次数>   可选，默认 1
        --dry-run             可选，仅在终端打印帧解析与 55B UART 总线报文自检，不连接硬件

    flash                     将 .rob 动作组固化烧录进控制板 16MB Flash (CMD 5)
        <文件路径.rob>        必填，.rob 动作文件 (支持 --file)
        --id/--group <编号>   必填，0-230
        --hid <设备路径>      可选，如 /dev/hidraw0
        --dry-run             可选，干跑校验模式

    erase                     擦除控制板 Flash 中的指定动作组或全部动作组 (CMD 8)
        --id/--group <编号>   必填，指定编号 (0-230) 或 all (全擦除)
        --hid <设备路径>      可选
        --dry-run             可选

    unload                    释放全部舵机扭矩，使关节松弛以便人工手掰示教 (CMD 20)
        --hid <设备路径>      可选
        --dry-run             可选

    read-pos                  回读指定或全部 16 舵机物理实际角度 (CMD 21)
        --hid <设备路径>      可选
        --dry-run             可选

    run                       运行已固化到控制板 Flash 的动作组 (CMD 6)
        --id/--group <编号>   必填，动作组编号 (0-230)
        --hid <设备路径>      可选（Windows 下自动枚举控制接口）
        --dry-run             可选

    hid-stop                  停止当前正在执行的动作 (CMD 7)
        --hid <设备路径>      可选
        --dry-run             可选

示例:
    hiwonder-cli scan
    hiwonder-cli play resources/tonybot/rob-files/9号挥手.rob --port COM5
    hiwonder-cli play resources/tonybot/rob-files/0号立正.rob --dry-run
    hiwonder-cli flash --file "resources/tonybot/rob-files/0号立正.rob" --group 0
    hiwonder-cli erase --id 120
    hiwonder-cli unload
    hiwonder-cli read-pos
    hiwonder-cli run --group 230
    hiwonder-cli stop
    hiwonder-cli ports
    hiwonder-cli probe --port COM5
    hiwonder-cli audit 0号立正.rob
"#
    );
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() < 2 {
        print_help();
        return;
    }

    match args[1].as_str() {
        "scan" => handle_scan(&args[2..]),
        "dispatch" => handle_dispatch(&args[2..]),
        "stop" => handle_stop(&args[2..]),
        "ports" => handle_ports(),
        "probe" => handle_probe(&args[2..]),
        "upload" => handle_upload(&args[2..]),
        "audit" => handle_audit(&args[2..]),
        "play" => handle_play(&args[2..]),
        "flash" => handle_flash(&args[2..]),
        "erase" => handle_erase(&args[2..]),
        "unload" => handle_unload(&args[2..]),
        "read-pos" => handle_read_pos(&args[2..]),
        "run" => handle_run(&args[2..]),
        "hid-stop" => handle_hid_stop(&args[2..]),
        "help" | "--help" | "-h" => print_help(),
        other => {
            eprintln!("[!] 未知子命令: '{}'", other);
            print_help();
            std::process::exit(1);
        }
    }
}

fn get_arg_val(args: &[String], flag: &str) -> Option<String> {
    for i in 0..args.len() {
        if args[i] == flag && i + 1 < args.len() {
            return Some(args[i + 1].clone());
        }
    }
    None
}

fn has_flag(args: &[String], flag: &str) -> bool {
    args.iter().any(|a| a == flag)
}

fn handle_scan(args: &[String]) {
    let broadcast = get_arg_val(args, "--ip").unwrap_or_else(|| "255.255.255.255".to_string());
    let timeout_ms: u64 = get_arg_val(args, "--timeout")
        .and_then(|s| s.parse().ok())
        .unwrap_or(fleet_udp::SCAN_TIMEOUT_MS_DEFAULT);

    println!(
        "[*] UDP 通用参数: SCAN_TIMEOUT_MS_DEFAULT={}",
        fleet_udp::SCAN_TIMEOUT_MS_DEFAULT
    );
    println!(
        "[+] 正在局域网扫描机器人 (UDP 9025/9027, 广播地址: {}, 超时: {}ms)...",
        broadcast, timeout_ms
    );

    match fleet_udp::scan_robots(timeout_ms, Some(&broadcast)) {
        Ok(robots) => {
            if robots.is_empty() {
                println!("[-] 未收到局域网机器人的探针回应。");
            } else {
                println!("[OK] 成功发现 {} 台在线机器人:", robots.len());
                for r in robots {
                    println!(
                        "    - IP: {:<15} | 机型: {:<8} | RTT: {:>3}ms | 回显: {}",
                        r.ip,
                        r.model
                            .map(|m| format!("{:?}", m))
                            .unwrap_or_else(|| "未知".to_string()),
                        r.rtt_ms,
                        r.raw_reply.trim()
                    );
                }
            }
        }
        Err(e) => {
            eprintln!("[ERR] 扫描失败: {}", e);
            std::process::exit(1);
        }
    }
}

fn handle_dispatch(args: &[String]) {
    let ip = match get_arg_val(args, "--ip") {
        Some(val) => val,
        None => {
            eprintln!("[ERR] 缺少必要参数: --ip <目标IP>");
            std::process::exit(1);
        }
    };

    let action: i32 = match get_arg_val(args, "--action").and_then(|s| s.parse().ok()) {
        Some(val) => val,
        None => {
            eprintln!("[ERR] 缺少必要参数: --action <动作编号>");
            std::process::exit(1);
        }
    };

    let action_type: i32 = get_arg_val(args, "--type")
        .and_then(|s| s.parse().ok())
        .unwrap_or(2);

    let model = match get_arg_val(args, "--model").as_deref() {
        Some("MechDog") => RobotModel::MechDog,
        Some("LeArm") => RobotModel::LeArm,
        _ => RobotModel::Tonybot,
    };

    let copies: u8 = get_arg_val(args, "--copies")
        .and_then(|s| s.parse().ok())
        .unwrap_or(fleet_udp::DISPATCH_COPIES_DEFAULT);

    let delay_ms: u64 = get_arg_val(args, "--delay")
        .and_then(|s| s.parse().ok())
        .unwrap_or(35);

    println!(
        "[*] UDP 通用参数: DISPATCH_COPIES_DEFAULT={}",
        fleet_udp::DISPATCH_COPIES_DEFAULT
    );

    let target = DispatchTarget {
        ip: ip.clone(),
        alias: format!("unit-{}", ip),
        model,
        copies,
        delay_ms,
    };

    println!(
        "[+] 正在向 {} 发送指令: CMD|{}|{}|$ (重发: {} 次, 间隔: {}ms)...",
        ip, action_type, action, copies, delay_ms
    );

    match fleet_udp::dispatch_command(&[target], action, action_type) {
        Ok(results) => {
            let res = &results[0];
            if res.ok {
                println!(
                    "[OK] 写入成功：已成功向 {} 触发动作 #{} (有效发包: {} 次, 状态: OK)",
                    ip, action, res.copies_sent
                );
            } else {
                eprintln!(
                    "[ERR] 发送失败：目标 {} 报错: {}",
                    ip,
                    res.error.as_deref().unwrap_or("未知异常")
                );
                std::process::exit(1);
            }
        }
        Err(e) => {
            eprintln!("[ERR] 通信套接字异常: {}", e);
            std::process::exit(1);
        }
    }
}

fn handle_stop(args: &[String]) {
    let ip = get_arg_val(args, "--ip").unwrap_or_else(|| "255.255.255.255".to_string());
    let target = DispatchTarget {
        ip: ip.clone(),
        alias: "emergency-target".to_string(),
        model: RobotModel::Tonybot,
        copies: 3,
        delay_ms: 25,
    };

    println!("[!] 正在向 {} 发送全员急停指令 (CMD|2|0|$)...", ip);
    match fleet_udp::emergency_stop(&[target]) {
        Ok(_) => {
            println!("[OK] 写入成功：全员急停指令已广播发送完成。");
        }
        Err(e) => {
            eprintln!("[ERR] 急停发送失败: {}", e);
            std::process::exit(1);
        }
    }
}

fn handle_ports() {
    println!("[+] 正在枚举本地串口设备...");
    match esp32_repl::list_serial_ports() {
        Ok(ports) => {
            if ports.is_empty() {
                println!("[-] 未发现任何物理串口设备。");
            } else {
                println!("[OK] 发现 {} 个串口设备:", ports.len());
                for p in ports {
                    let hint = if p.likely_esp32 {
                        "[ESP32 候选设备]"
                    } else {
                        ""
                    };
                    let vid_str = p.vid.map(|v| format!("{:04x}", v)).unwrap_or_else(|| "-".to_string());
                    let pid_str = p.pid.map(|v| format!("{:04x}", v)).unwrap_or_else(|| "-".to_string());
                    println!(
                        "    - 端口: {:<16} | 类型: {:<8} | VID: {:<6} | PID: {:<6} {}",
                        p.port_name,
                        p.port_type,
                        vid_str,
                        pid_str,
                        hint
                    );
                }
            }
        }
        Err(e) => {
            eprintln!("[ERR] 枚举串口失败: {}", e);
            std::process::exit(1);
        }
    }
}

fn handle_probe(args: &[String]) {
    let port = match get_arg_val(args, "--port").or_else(|| args.first().cloned()) {
        Some(p) if !p.starts_with("--") => p,
        _ => {
            eprintln!("[ERR] 缺少必要参数: --port <串口路径> (如 /dev/ttyUSB0)");
            std::process::exit(1);
        }
    };

    let baud: u32 = get_arg_val(args, "--baud")
        .and_then(|s| s.parse().ok())
        .unwrap_or(115200);

    let reset_first = has_flag(args, "--reset");

    println!(
        "[+] 正在连接串口 {} (波特率: {}, 复位脉冲: {})...",
        port, baud, reset_first
    );

    match esp32_repl::probe_esp32(&port, baud, reset_first) {
        Ok(res) => {
            if res.repl_ready {
                println!("[OK] 探针成功：ESP32 MicroPython REPL 已就绪！");
                println!("     设备端口: {}", res.port_name);
                println!("     固件平台: {}", res.platform.as_deref().unwrap_or("未知"));
                println!("     芯片 UID: {}", res.unique_id_hex.as_deref().unwrap_or("未知"));
                println!("     板载文件 ({} 个): {:?}", res.files.len(), res.files);
            } else {
                eprintln!("[ERR] 串口已开启，但未能在规定时间内获得 MicroPython REPL 提示符。");
                if !res.transcript.is_empty() {
                    eprintln!("     串口回显:\n{}", res.transcript);
                }
                std::process::exit(1);
            }
        }
        Err(e) => {
            eprintln!("[ERR] 探针执行失败: {}", e);
            std::process::exit(1);
        }
    }
}

fn handle_upload(args: &[String]) {
    let port = match get_arg_val(args, "--port") {
        Some(p) => p,
        None => {
            eprintln!("[ERR] 缺少必要参数: --port <串口路径>");
            std::process::exit(1);
        }
    };

    let local_file = match get_arg_val(args, "--local") {
        Some(f) => f,
        None => {
            eprintln!("[ERR] 缺少必要参数: --local <本地文件路径>");
            std::process::exit(1);
        }
    };

    let remote_file = get_arg_val(args, "--remote").unwrap_or_else(|| "main.py".to_string());
    let baud: u32 = get_arg_val(args, "--baud")
        .and_then(|s| s.parse().ok())
        .unwrap_or(115200);
    let auto_reset = has_flag(args, "--reset");

    let content = match fs::read_to_string(&local_file) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("[ERR] 无法读取本地文件 '{}': {}", local_file, e);
            std::process::exit(1);
        }
    };

    println!(
        "[+] 正在将本地 '{}' ({} 字节) 上传至 {} 的 '{}'...",
        local_file,
        content.len(),
        port,
        remote_file
    );

    match esp32_repl::upload_esp32_file_verified(&port, baud, &remote_file, &content, auto_reset) {
        Ok(rep) => {
            if rep.verified_match {
                println!(
                    "[OK] 写入成功：已成功写入并校验 {} (本地: {} 字节, 设备: {} 字节, 校验: PASS)",
                    rep.remote_path, rep.bytes_written, rep.remote_bytes
                );
            } else {
                eprintln!(
                    "[ERR] 写入校验失败：本地 {} 字节 != 设备 {} 字节",
                    rep.bytes_written, rep.remote_bytes
                );
                std::process::exit(1);
            }
        }
        Err(e) => {
            eprintln!("[ERR] 上传失败: {}", e);
            std::process::exit(1);
        }
    }
}

fn handle_audit(args: &[String]) {
    let file_path = match get_arg_val(args, "--file").or_else(|| args.iter().find(|a| !a.starts_with("--")).cloned()) {
        Some(f) => f,
        None => {
            eprintln!("[ERR] 缺少必要参数: <文件路径.rob> (或 --file <文件路径>)");
            std::process::exit(1);
        }
    };

    println!("[+] 正在解析并审计动作文件: '{}'...", file_path);
    let bytes = match fs::read(&file_path) {
        Ok(b) => b,
        Err(e) => {
            eprintln!("[ERR] 无法读取文件 '{}': {}", file_path, e);
            std::process::exit(1);
        }
    };

    let name = Path::new(&file_path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("action");

    match rob_codec::parse_rob_bytes(&bytes, name) {
        Ok(action) => {
            let total_dur: u32 = action.frames.iter().map(|f| f.duration_ms as u32).sum();
            println!(
                "[OK] 解析成功: 动作='{}' | 格式={:?} | 关键帧数={} | 总耗时={:.2}s",
                action.name,
                action.tag,
                action.frames.len(),
                total_dur as f64 / 1000.0
            );

            let safety = rob_safety::audit_rob_action(&action);
            if safety.issues.is_empty() {
                println!("[OK] 安全审计通过：0 严重错误，0 警告。");
            } else {
                println!(
                    "[!] 安全审计发现 {} 处问题 (严重错误: {}, 警告: {}):",
                    safety.issues.len(),
                    safety.error_count,
                    safety.warning_count
                );
                for iss in &safety.issues {
                    let frame_str = iss
                        .frame_index
                        .map(|i| i.to_string())
                        .unwrap_or_else(|| "-".to_string());
                    println!("    [{:?}] 帧 #{}: {}", iss.severity, frame_str, iss.message);
                }
            }
        }
        Err(e) => {
            eprintln!("[ERR] 解析 .rob 失败: {}", e);
            std::process::exit(1);
        }
    }
}

fn handle_play(args: &[String]) {
    let file_path = match get_arg_val(args, "--file").or_else(|| args.iter().find(|a| !a.starts_with("--")).cloned()) {
        Some(f) => f,
        None => {
            eprintln!("[ERR] 缺少必要参数: <文件路径.rob> (或 --file <文件路径>)");
            std::process::exit(1);
        }
    };

    let speed: f64 = get_arg_val(args, "--speed")
        .and_then(|s| s.parse().ok())
        .unwrap_or(1.0);

    let repeat: usize = get_arg_val(args, "--repeat")
        .and_then(|s| s.parse().ok())
        .unwrap_or(1);

    let baud: u32 = get_arg_val(args, "--baud")
        .and_then(|s| s.parse().ok())
        .unwrap_or(115200);

    let dry_run = has_flag(args, "--dry-run");

    println!("[+] 正在解析动作文件: '{}'...", file_path);
    let bytes = match fs::read(&file_path) {
        Ok(b) => b,
        Err(e) => {
            eprintln!("[ERR] 无法读取文件 '{}': {}", file_path, e);
            std::process::exit(1);
        }
    };

    let name = Path::new(&file_path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("action");

    let action = match rob_codec::parse_rob_bytes(&bytes, name) {
        Ok(act) => act,
        Err(e) => {
            eprintln!("[ERR] 解析 .rob 失败: {}", e);
            std::process::exit(1);
        }
    };

    let total_dur: u32 = action.frames.iter().map(|f| f.duration_ms as u32).sum();
    println!(
        "[OK] 动作解析成功: '{}' | 共 {} 帧 | 标准时长: {:.2}s | 播放配置: speed={:.2}x, repeat={}",
        action.name,
        action.frames.len(),
        total_dur as f64 / 1000.0,
        speed,
        repeat
    );

    if dry_run {
        println!("[+] 【干跑校验模式】验证 55B UART 协议帧构建:");
        for (i, f) in action.frames.iter().enumerate().take(5) {
            let dur_ms = ((f.duration_ms as f64) / speed.max(0.1)).round() as u16;
            let pkt = esp32_repl::build_rob_frame_uart_packet(dur_ms, &f.pose);
            let hex_str = pkt.iter().take(12).map(|b| format!("{:02X} ", b)).collect::<String>();
            println!(
                "    帧 #{:<2}: 时长={:>4}ms (播放={:>4}ms) | 舵机数={} | 帧头预览: {}...",
                i, f.duration_ms, dur_ms, f.pose.len(), hex_str.trim()
            );
        }
        if action.frames.len() > 5 {
            println!("    ... (其余 {} 帧省略)", action.frames.len() - 5);
        }
        println!("[OK] 干跑自检通过: 55 字节总线帧格式符合固件 UART 协议。");
        return;
    }

    let port = match get_arg_val(args, "--port") {
        Some(p) => p,
        None => {
            match esp32_repl::list_serial_ports() {
                Ok(ports) => {
                    let esp_candidates: Vec<_> = ports.into_iter().filter(|p| p.likely_esp32).collect();
                    if esp_candidates.len() == 1 {
                        let p = esp_candidates[0].port_name.clone();
                        println!("[+] 自动检测到 ESP32 候选端口: {}", p);
                        p
                    } else {
                        eprintln!("[ERR] 未指定 --port，且无法唯一确定串口。请通过 --port <COMx|/dev/ttyUSBx> 指定。");
                        std::process::exit(1);
                    }
                }
                Err(e) => {
                    eprintln!("[ERR] 检测串口失败: {}", e);
                    std::process::exit(1);
                }
            }
        }
    };

    println!("[+] 正在通过串口 {} (波特率 {}) 实时串流播放...", port, baud);
    match esp32_repl::play_rob_via_esp32_uart(&port, baud, &action, speed, repeat, None) {
        Ok(rep) => {
            println!(
                "[OK] 实机有线播放完成！已执行 {}/{} 帧，用时 {:.2}s (中止={})",
                rep.frames_played,
                rep.total_frames,
                rep.elapsed_ms as f64 / 1000.0,
                rep.aborted
            );
        }
        Err(e) => {
            eprintln!("[ERR] 有线直连播放失败: {}", e);
            std::process::exit(1);
        }
    }
}

fn handle_flash(args: &[String]) {
    let file_path = match get_arg_val(args, "--file").or_else(|| args.iter().find(|a| !a.starts_with("--")).cloned()) {
        Some(f) => f,
        None => {
            let f = config_rob_file();
            println!("[*] 未指定 --file，使用编译期配置默认动作文件: {}", f);
            f
        }
    };

    let group_id: u8 = match get_arg_val(args, "--group").or_else(|| get_arg_val(args, "--id")).and_then(|s| s.parse().ok()) {
        Some(id) if id <= 230 => id,
        _ => {
            let id = config_default_group();
            if id > 230 {
                eprintln!("[ERR] 编译期配置的 DEFAULT_GROUP 非法: {} (应为 0-230)", id);
                std::process::exit(1);
            }
            println!("[*] 未指定 --group，使用编译期配置默认动作组 #{}", id);
            id
        }
    };

    let hid_path = get_arg_val(args, "--hid");
    let file_path = resolve_path(&file_path);
    let dry_run = has_flag(args, "--dry-run");
    let ack_timeout_ms = config_ack_timeout_ms();

    println!(
        "[*] 编译期通信配置生效: DEFAULT_GROUP={} | ACK_TIMEOUT_MS={} | ROB_FILE={}",
        comm_cfg::DEFAULT_GROUP, comm_cfg::ACK_TIMEOUT_MS, comm_cfg::ROB_FILE
    );
    println!(
        "[*] HID 通用参数: HID_LOG_LEVEL={} | HID_FRAME_GAP_MS={}",
        hid_servo::HID_LOG_LEVEL, hid_servo::HID_FRAME_GAP_MS
    );
    println!(
        "[+] 正在准备烧录动作文件: '{}' -> 动作组 #{} (模式: {})...",
        file_path,
        group_id,
        if dry_run { "干跑校验" } else { "硬件写入" }
    );

    let bytes = match fs::read(&file_path) {
        Ok(b) => b,
        Err(e) => {
            eprintln!("[ERR] 无法读取文件 '{}': {}", file_path, e);
            std::process::exit(1);
        }
    };

    let name = Path::new(&file_path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("action");

    let action = match rob_codec::parse_rob_bytes(&bytes, name) {
        Ok(act) => act,
        Err(e) => {
            eprintln!("[ERR] 解析 .rob 动作失败: {}", e);
            std::process::exit(1);
        }
    };

    match hid_servo::execute_flash_download_with_timeout(
        hid_path.as_deref(),
        group_id,
        &action,
        dry_run,
        ack_timeout_ms,
    ) {
        Ok(rep) => {
            if rep.dry_run {
                println!(
                    "[OK] 干跑校验通过: 动作='{}' | 帧数={} | 5 阶段共发 {} 包（未写入硬件）",
                    rep.action_name, rep.frame_count, rep.packets_sent
                );
            } else {
                println!(
                    "[OK] 真机烧录成功: 动作='{}' | 帧数={} | 5 阶段共发 {} 包（设备逐阶段应答已确认）",
                    rep.action_name, rep.frame_count, rep.packets_sent
                );
            }
            println!("     回显: {}", rep.message);
        }
        Err(e) => {
            eprintln!("[ERR] 动作组烧录失败: {}", e);
            std::process::exit(1);
        }
    }
}

fn handle_erase(args: &[String]) {
    let id_str = match get_arg_val(args, "--group").or_else(|| get_arg_val(args, "--id")).or_else(|| args.iter().find(|a| !a.starts_with("--")).cloned()) {
        Some(s) => s,
        None => {
            eprintln!("[ERR] 缺少必要参数: --id <0-230|all> (或 --group)");
            std::process::exit(1);
        }
    };

    let group_id: u8 = if id_str.to_ascii_lowercase() == "all" {
        255
    } else {
        match id_str.parse::<u8>() {
            Ok(id) if id <= 230 => id,
            _ => {
                eprintln!("[ERR] 无效的编号 '{}'，请输入 0-230 或 all", id_str);
                std::process::exit(1);
            }
        }
    };

    let hid_path = get_arg_val(args, "--hid");
    let dry_run = has_flag(args, "--dry-run");

    println!(
        "[+] 正在准备擦除控制板 Flash 动作组 (目标: {})...",
        if group_id == 255 { "全板 0-230 组".to_string() } else { format!("#{}", group_id) }
    );

    match hid_servo::execute_erase(hid_path.as_deref(), group_id, dry_run) {
        Ok(()) => {
            if dry_run {
                println!(
                    "[OK] 干跑校验通过：擦除报文已生成（未发送），目标={}",
                    if group_id == 255 {
                        "全板 0-230 组".to_string()
                    } else {
                        format!("#{}", group_id)
                    }
                );
            } else {
                println!(
                    "[OK] 动作组擦除成功 (CMD 8 设备应答已确认): 目标={}",
                    if group_id == 255 {
                        "全板 0-230 组".to_string()
                    } else {
                        format!("#{}", group_id)
                    }
                );
            }
        }
        Err(e) => {
            eprintln!("[ERR] 动作组擦除失败: {}", e);
            std::process::exit(1);
        }
    }
}

fn handle_unload(args: &[String]) {
    let hid_path = get_arg_val(args, "--hid");
    let dry_run = has_flag(args, "--dry-run");

    let all_16_servos: Vec<u8> = (1..=16).collect();
    println!("[+] 正在发送手掰示教释放指令 (CMD 20, 卸载全部 16 舵机扭矩)...");

    match hid_servo::execute_unload(hid_path.as_deref(), &all_16_servos, dry_run) {
        Ok(()) => {
            if dry_run {
                println!("[OK] 干跑校验通过：CMD 20 卸力报文已生成（未发送）");
            } else {
                println!("[OK] 手掰示教已开启：CMD 20 卸力指令已通过 HID 写入控制板，舵机已掉电松弛");
            }
        }
        Err(e) => {
            eprintln!("[ERR] 发送手掰卸力指令失败: {}", e);
            std::process::exit(1);
        }
    }
}

fn handle_read_pos(args: &[String]) {
    let hid_path = get_arg_val(args, "--hid");
    let dry_run = has_flag(args, "--dry-run");

    let all_16_servos: Vec<u8> = (1..=16).collect();
    println!("[+] 正在回读 16 路舵机物理实际角度 (CMD 21)...");

    match hid_servo::execute_hand_teaching_capture(hid_path.as_deref(), &all_16_servos, dry_run) {
        Ok(items) => {
            if dry_run {
                println!("[OK] 干跑模拟数据（未连接硬件，真实值需去掉 --dry-run）:");
            } else {
                println!("[OK] 成功读取 16 路舵机角度姿态（CMD 21 设备应答）:");
            }
            for it in items {
                println!("    ID #{:<2}: {:>4} (对应角度: {:.1}°)", it.id, it.position, (it.position as f32 - 500.0) * 0.24);
            }
        }
        Err(e) => {
            eprintln!("[ERR] 回读舵机角度失败: {}", e);
            std::process::exit(1);
        }
    }
}

fn handle_run(args: &[String]) {
    let group_id: u8 = match get_arg_val(args, "--group")
        .or_else(|| get_arg_val(args, "--id"))
        .and_then(|s| s.parse().ok())
    {
        Some(id) if id <= 230 => id,
        _ => {
            let id = config_default_group();
            if id > 230 {
                eprintln!("[ERR] 编译期配置的 DEFAULT_GROUP 非法: {} (应为 0-230)", id);
                std::process::exit(1);
            }
            println!("[*] 未指定 --group，使用编译期配置默认动作组 #{}", id);
            id
        }
    };

    let hid_path = get_arg_val(args, "--hid");
    let dry_run = has_flag(args, "--dry-run");

    println!("[+] 正在通过 HID 下发动作组 #{} 运行指令 (CMD 6)...", group_id);
    match hid_servo::execute_run_group(hid_path.as_deref(), group_id, dry_run) {
        Ok(()) => {
            if dry_run {
                println!("[OK] 干跑校验通过：动作组 #{} 运行报文已生成（未发送）", group_id);
            } else {
                println!("[OK] 动作组 #{} 运行指令已发送（CMD|6|{}|$）", group_id, group_id);
            }
        }
        Err(e) => {
            eprintln!("[ERR] 动作组运行失败: {}", e);
            std::process::exit(1);
        }
    }
}

fn handle_hid_stop(args: &[String]) {
    let hid_path = get_arg_val(args, "--hid");
    let dry_run = has_flag(args, "--dry-run");

    println!("[+] 正在通过 HID 发送停止指令 (CMD 7)...");
    match hid_servo::execute_stop(hid_path.as_deref(), dry_run) {
        Ok(()) => println!("[OK] 停止指令已发送"),
        Err(e) => {
            eprintln!("[ERR] 停止动作失败: {}", e);
            std::process::exit(1);
        }
    }
}

