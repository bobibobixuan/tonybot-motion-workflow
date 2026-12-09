use chrono::Utc;
use hiwonder_core::{
    catalog, esp32_repl, fleet_tcp, fleet_udp, hid_servo,
    models::{
        CommandSpec, CueProgram, CueRunReport, DeviceCalibration, DeviceRosterItem,
        DiscoveredDevice, DispatchResult, DispatchTarget, Esp32Config, Esp32Profile,
        FlashBurnReport, HidDeviceCandidate, HidExperimentalResult, HidPacketPreview,
        OfficialActionFull, OfficialActionIndex, RobAction, RobotModel, SafetyReport,
        SerialPortInfoDto, SerialProbeResult, SerialUploadReport, ServoMapDocument,
        ServoOffsetItem, ServoPosItem, SmartScanReport, SpliceSegmentInput, TcpActionReport,
        TcpCueProgram, TcpDiscoveredDevice, TcpDispatchResult, TcpRunReport, WiredPlaybackReport,
    },
    rob_codec, rob_safety, scheduler, store,
};
use serde::Serialize;
use std::fs;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use tauri::State;

pub struct AppState {
    pub paths: store::StudioPaths,
    pub cue_abort: Arc<AtomicBool>,
    pub fleet_cue: Arc<Mutex<Option<Arc<AtomicBool>>>>,
    pub lock: Mutex<()>,
}

struct FleetCueRun {
    active: Arc<Mutex<Option<Arc<AtomicBool>>>>,
    abort: Arc<AtomicBool>,
}

impl FleetCueRun {
    fn begin(state: &AppState) -> Result<Self, String> {
        let mut active = state.fleet_cue.lock().map_err(map_err)?;
        if active.is_some() {
            return Err("已有群控节目正在运行".into());
        }
        let abort = Arc::new(AtomicBool::new(false));
        *active = Some(Arc::clone(&abort));
        Ok(Self {
            active: Arc::clone(&state.fleet_cue),
            abort,
        })
    }
}

impl Drop for FleetCueRun {
    fn drop(&mut self) {
        if let Ok(mut active) = self.active.lock() {
            *active = None;
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioBootstrap {
    pub data_dir: String,
    pub resources_dir: String,
    pub servo_map: ServoMapDocument,
    pub official_index: OfficialActionIndex,
    pub esp32_profiles: Vec<Esp32Profile>,
    pub fleet_roster: Vec<DeviceRosterItem>,
    pub cue_programs: Vec<CueProgram>,
}

fn map_err<E: std::fmt::Display>(err: E) -> String {
    err.to_string()
}

#[tauri::command]
pub fn get_studio_bootstrap(state: State<'_, AppState>) -> Result<StudioBootstrap, String> {
    let servo_map = catalog::load_servo_map(&state.paths).map_err(map_err)?;
    let official_index = catalog::load_official_action_index(&state.paths).map_err(map_err)?;
    let esp32_profiles = store::load_esp32_profiles(&state.paths).map_err(map_err)?;
    let fleet_roster = store::load_fleet_roster(&state.paths).map_err(map_err)?;
    let cue_programs = store::load_cue_programs(&state.paths).map_err(map_err)?;

    Ok(StudioBootstrap {
        data_dir: state.paths.data_dir.display().to_string(),
        resources_dir: state.paths.resources_dir.display().to_string(),
        servo_map,
        official_index,
        esp32_profiles,
        fleet_roster,
        cue_programs,
    })
}

#[tauri::command]
pub fn load_commands_by_model(
    state: State<'_, AppState>,
    model: RobotModel,
) -> Result<Vec<CommandSpec>, String> {
    catalog::load_commands_for_model(&state.paths, model).map_err(map_err)
}

#[tauri::command]
pub fn esp32_list_ports() -> Result<Vec<SerialPortInfoDto>, String> {
    esp32_repl::list_serial_ports().map_err(map_err)
}

#[tauri::command]
pub fn esp32_render_main_py(config: Esp32Config) -> String {
    esp32_repl::render_main_py(&config)
}

#[tauri::command]
pub async fn esp32_probe(
    port_name: String,
    baud_rate: u32,
    reset_first: bool,
) -> Result<SerialProbeResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        esp32_repl::probe_esp32(&port_name, baud_rate, reset_first).map_err(map_err)
    })
    .await
    .map_err(map_err)?
}

#[tauri::command]
pub async fn esp32_read_file(
    port_name: String,
    baud_rate: u32,
    remote_path: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        esp32_repl::read_esp32_file(&port_name, baud_rate, &remote_path).map_err(map_err)
    })
    .await
    .map_err(map_err)?
}

#[tauri::command]
pub async fn esp32_delete_file(
    port_name: String,
    baud_rate: u32,
    remote_path: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        esp32_repl::delete_esp32_file(&port_name, baud_rate, &remote_path).map_err(map_err)
    })
    .await
    .map_err(map_err)?
}

#[tauri::command]
pub async fn esp32_run_file(
    port_name: String,
    baud_rate: u32,
    remote_path: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        esp32_repl::run_esp32_file(&port_name, baud_rate, &remote_path).map_err(map_err)
    })
    .await
    .map_err(map_err)?
}

#[tauri::command]
pub async fn esp32_stop_execution(port_name: String, baud_rate: u32) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        esp32_repl::stop_esp32_execution(&port_name, baud_rate).map_err(map_err)
    })
    .await
    .map_err(map_err)?
}

#[tauri::command]
pub async fn esp32_upload_file(
    port_name: String,
    baud_rate: u32,
    remote_path: String,
    content: String,
    auto_reset_after: bool,
) -> Result<SerialUploadReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        esp32_repl::upload_esp32_file_verified(
            &port_name,
            baud_rate,
            &remote_path,
            &content,
            auto_reset_after,
        )
        .map_err(map_err)
    })
    .await
    .map_err(map_err)?
}

#[tauri::command]
pub async fn esp32_play_rob_wired(
    state: State<'_, AppState>,
    port_name: String,
    baud_rate: u32,
    action: RobAction,
    speed: f64,
    repeat: usize,
) -> Result<WiredPlaybackReport, String> {
    let abort_flag = state.cue_abort.clone();
    abort_flag.store(false, Ordering::Relaxed);
    tauri::async_runtime::spawn_blocking(move || {
        esp32_repl::play_rob_via_esp32_uart(
            &port_name,
            baud_rate,
            &action,
            speed,
            repeat,
            Some(abort_flag),
        )
        .map_err(map_err)
    })
    .await
    .map_err(map_err)?
}

#[tauri::command]
pub fn esp32_abort_wired_play(state: State<'_, AppState>) {
    state.cue_abort.store(true, Ordering::Relaxed);
}

#[tauri::command]
pub fn esp32_save_profile(
    state: State<'_, AppState>,
    mut profile: Esp32Profile,
) -> Result<Vec<Esp32Profile>, String> {
    let _guard = state.lock.lock().map_err(map_err)?;
    let mut list = store::load_esp32_profiles(&state.paths).map_err(map_err)?;
    profile.updated_at = Utc::now().to_rfc3339();
    if let Some(existing) = list.iter_mut().find(|p| p.id == profile.id) {
        *existing = profile;
    } else {
        list.push(profile);
    }
    store::save_esp32_profiles(&state.paths, &list).map_err(map_err)?;
    Ok(list)
}

#[tauri::command]
pub fn esp32_delete_profile(
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<Esp32Profile>, String> {
    let _guard = state.lock.lock().map_err(map_err)?;
    let mut list = store::load_esp32_profiles(&state.paths).map_err(map_err)?;
    list.retain(|p| p.id != id);
    store::save_esp32_profiles(&state.paths, &list).map_err(map_err)?;
    Ok(list)
}

#[tauri::command]
pub fn rob_parse_bytes(bytes: Vec<u8>, name: String) -> Result<RobAction, String> {
    rob_codec::parse_rob_bytes(&bytes, &name).map_err(map_err)
}

#[tauri::command]
pub fn rob_open_file(path: String) -> Result<RobAction, String> {
    let bytes = fs::read(&path).map_err(map_err)?;
    let name = std::path::Path::new(&path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("custom-action")
        .to_string();
    rob_codec::parse_rob_bytes(&bytes, &name).map_err(map_err)
}

#[tauri::command]
pub fn rob_export_bytes(action: RobAction, encrypt_eypt: bool) -> Result<Vec<u8>, String> {
    rob_codec::encode_rob_bytes(&action, encrypt_eypt).map_err(map_err)
}

#[tauri::command]
pub fn rob_save_file(path: String, action: RobAction, encrypt_eypt: bool) -> Result<usize, String> {
    let bytes = rob_codec::encode_rob_bytes(&action, encrypt_eypt).map_err(map_err)?;
    let len = bytes.len();
    fs::write(&path, bytes).map_err(map_err)?;
    Ok(len)
}

#[tauri::command]
pub fn rob_audit_action(action: RobAction) -> SafetyReport {
    rob_safety::audit_rob_action(&action)
}

#[tauri::command]
pub fn rob_load_official_action(
    state: State<'_, AppState>,
    slug: String,
) -> Result<OfficialActionFull, String> {
    catalog::load_official_action(&state.paths, &slug).map_err(map_err)
}

#[tauri::command]
pub fn rob_splice_official(
    state: State<'_, AppState>,
    name: String,
    segments: Vec<SpliceSegmentInput>,
) -> Result<RobAction, String> {
    let mut loaded = Vec::with_capacity(segments.len());
    for seg in segments {
        let action =
            catalog::load_official_action(&state.paths, &seg.action_slug).map_err(map_err)?;
        loaded.push((action, seg));
    }
    rob_codec::splice_official_segments(&name, &loaded).map_err(map_err)
}

#[tauri::command]
pub fn hid_probe_candidates() -> Vec<HidDeviceCandidate> {
    hid_servo::probe_hid_candidates()
}

#[tauri::command]
pub fn hid_preview_servo_move(
    time_ms: u16,
    servos: Vec<(u8, u16)>,
) -> Result<HidPacketPreview, String> {
    hid_servo::build_servo_move_packet(time_ms, &servos).map_err(map_err)
}

#[tauri::command]
pub fn hid_experimental_send(
    device_path: Option<String>,
    time_ms: u16,
    servos: Vec<(u8, u16)>,
    dry_run: bool,
) -> Result<HidExperimentalResult, String> {
    let pkt = hid_servo::build_servo_move_packet(time_ms, &servos).map_err(map_err)?;
    hid_servo::experimental_send_packet(device_path.as_deref(), pkt, dry_run).map_err(map_err)
}

#[tauri::command]
pub fn hid_experimental_action_run(
    device_path: Option<String>,
    group_id: u8,
    repeat: u16,
    dry_run: bool,
) -> Result<HidExperimentalResult, String> {
    let pkt = hid_servo::build_action_run_packet(group_id, repeat);
    hid_servo::experimental_send_packet(device_path.as_deref(), pkt, dry_run).map_err(map_err)
}

#[tauri::command]
pub fn hid_experimental_stop(
    device_path: Option<String>,
    dry_run: bool,
) -> Result<HidExperimentalResult, String> {
    let pkt = hid_servo::build_action_stop_packet();
    hid_servo::experimental_send_packet(device_path.as_deref(), pkt, dry_run).map_err(map_err)
}

#[tauri::command]
pub fn hid_experimental_unload(
    device_path: Option<String>,
    servo_ids: Vec<u8>,
    dry_run: bool,
) -> Result<HidExperimentalResult, String> {
    let pkt = hid_servo::build_servo_unload_packet(&servo_ids).map_err(map_err)?;
    hid_servo::execute_unload(device_path.as_deref(), &servo_ids, dry_run).map_err(map_err)?;
    Ok(HidExperimentalResult {
        simulated_only: dry_run,
        written_bytes: if dry_run { 0 } else { pkt.raw_bytes.len() },
        status_message: if dry_run {
            "干跑校验：CMD 20 卸力报文已生成（未发送）".to_string()
        } else {
            "手掰示教已开启：CMD 20 已写入控制板，舵机扭矩已释放".to_string()
        },
        packet: pkt,
    })
}

#[tauri::command]
pub fn fleet_save_roster(
    state: State<'_, AppState>,
    roster: Vec<DeviceRosterItem>,
) -> Result<Vec<DeviceRosterItem>, String> {
    let _guard = state.lock.lock().map_err(map_err)?;
    store::save_fleet_roster(&state.paths, &roster).map_err(map_err)?;
    Ok(roster)
}

#[tauri::command]
pub async fn fleet_scan_robots(
    timeout_ms: u64,
    broadcast_ip: Option<String>,
) -> Result<Vec<DiscoveredDevice>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        fleet_udp::scan_robots(timeout_ms, broadcast_ip.as_deref()).map_err(map_err)
    })
    .await
    .map_err(map_err)?
}

#[tauri::command]
pub async fn fleet_calibrate_device(
    ip: String,
    target_model: RobotModel,
    probes: u8,
) -> Result<DeviceCalibration, String> {
    tauri::async_runtime::spawn_blocking(move || {
        fleet_udp::calibrate_device(&ip, target_model, probes, 450).map_err(map_err)
    })
    .await
    .map_err(map_err)?
}

#[tauri::command]
pub async fn fleet_dispatch_command(
    targets: Vec<DispatchTarget>,
    action: i32,
    action_type: i32,
) -> Result<Vec<DispatchResult>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        fleet_udp::dispatch_command(&targets, action, action_type).map_err(map_err)
    })
    .await
    .map_err(map_err)?
}

#[tauri::command]
pub async fn fleet_emergency_stop(
    targets: Vec<DispatchTarget>,
) -> Result<Vec<DispatchResult>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        fleet_udp::emergency_stop(&targets).map_err(map_err)
    })
    .await
    .map_err(map_err)?
}

#[tauri::command]
pub fn fleet_save_cue_programs(
    state: State<'_, AppState>,
    programs: Vec<CueProgram>,
) -> Result<Vec<CueProgram>, String> {
    let _guard = state.lock.lock().map_err(map_err)?;
    store::save_cue_programs(&state.paths, &programs).map_err(map_err)?;
    Ok(programs)
}

#[tauri::command]
pub async fn fleet_play_cue_program(
    state: State<'_, AppState>,
    program: CueProgram,
    roster: Vec<DeviceRosterItem>,
) -> Result<CueRunReport, String> {
    let run = FleetCueRun::begin(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        scheduler::play_cue_program(&program, &roster, &run.abort).map_err(map_err)
    })
    .await
    .map_err(map_err)?
}

#[tauri::command]
pub fn fleet_abort_cue(state: State<'_, AppState>) {
    if let Ok(active) = state.fleet_cue.lock() {
        if let Some(abort) = active.as_ref() {
            abort.store(true, Ordering::SeqCst);
        }
    }
}

#[tauri::command]
pub async fn fleet_tcp_status(ip: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || match fleet_tcp::ping_retry(&ip, 1) {
        Ok(mac) => Ok(Some(mac)),
        Err(_) => Ok(None),
    })
    .await
    .map_err(map_err)?
}

#[tauri::command]
pub async fn fleet_tcp_ping(ip: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || fleet_tcp::ping_retry(&ip, 3).map_err(map_err))
        .await
        .map_err(map_err)?
}

#[tauri::command]
pub async fn fleet_tcp_discover(
    timeout_ms: u64,
    hints: Vec<String>,
) -> Result<Vec<TcpDiscoveredDevice>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        fleet_tcp::discover(timeout_ms, &hints).map_err(map_err)
    })
    .await
    .map_err(map_err)?
}

#[tauri::command]
pub async fn fleet_smart_scan(
    timeout_ms: u64,
    hints: Vec<String>,
    broadcast_ip: Option<String>,
) -> Result<SmartScanReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        fleet_tcp::smart_scan(timeout_ms, &hints, broadcast_ip.as_deref())
    })
    .await
    .map_err(map_err)
}

#[tauri::command]
pub async fn fleet_tcp_send_pose(
    targets: Vec<(String, String)>,
    pose: Vec<u16>,
    duration_ms: u16,
) -> Result<Vec<TcpDispatchResult>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        Ok::<_, String>(fleet_tcp::dispatch_pose(&targets, &pose, duration_ms, 1))
    })
    .await
    .map_err(map_err)?
}

#[tauri::command]
pub async fn fleet_tcp_emergency_stop(
    targets: Vec<(String, String)>,
) -> Result<Vec<TcpDispatchResult>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        Ok::<_, String>(fleet_tcp::emergency_stop(&targets, 1))
    })
    .await
    .map_err(map_err)?
}

#[tauri::command]
pub async fn fleet_tcp_run_action(
    targets: Vec<(String, String)>,
    group: u8,
    repeat: u16,
) -> Result<Vec<TcpDispatchResult>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        Ok::<_, String>(fleet_tcp::run_action_group(&targets, group, repeat, 1))
    })
    .await
    .map_err(map_err)?
}

#[tauri::command]
pub async fn fleet_tcp_run_action_probed(
    targets: Vec<(String, String)>,
    group: u8,
    repeat: u16,
    probe_ms: u64,
) -> Result<Vec<TcpActionReport>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        Ok::<_, String>(fleet_tcp::run_action_group_probed(
            &targets, group, repeat, 1, probe_ms,
        ))
    })
    .await
    .map_err(map_err)?
}

#[tauri::command]
pub async fn fleet_tcp_stop_action(
    targets: Vec<(String, String)>,
) -> Result<Vec<TcpDispatchResult>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        Ok::<_, String>(fleet_tcp::stop_action_group(&targets, 1))
    })
    .await
    .map_err(map_err)?
}

#[tauri::command]
pub async fn fleet_tcp_play_cue(
    state: State<'_, AppState>,
    program: TcpCueProgram,
    roster: Vec<(String, String, String)>,
    formation_roster: Option<Vec<DeviceRosterItem>>,
) -> Result<TcpRunReport, String> {
    let run = FleetCueRun::begin(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        match formation_roster {
            Some(devices) => {
                fleet_tcp::play_tcp_cue_with_targets(&program, &roster, &devices, &run.abort)
            }
            None => fleet_tcp::play_tcp_cue(&program, &roster, &run.abort),
        }
        .map_err(map_err)
    })
    .await
    .map_err(map_err)?
}

#[tauri::command]
pub fn hid_burn_action_to_flash(
    device_path: Option<String>,
    group_id: u8,
    action: RobAction,
    dry_run: bool,
) -> Result<FlashBurnReport, String> {
    hid_servo::execute_flash_download(device_path.as_deref(), group_id, &action, dry_run)
        .map_err(map_err)
}

#[tauri::command]
pub fn hid_erase_action_group(
    device_path: Option<String>,
    group_id: u8,
    dry_run: bool,
) -> Result<HidExperimentalResult, String> {
    let pkt = hid_servo::build_action_erase_packet(group_id);
    hid_servo::execute_erase(device_path.as_deref(), group_id, dry_run).map_err(map_err)?;
    Ok(HidExperimentalResult {
        simulated_only: dry_run,
        written_bytes: if dry_run { 0 } else { pkt.raw_bytes.len() },
        status_message: if dry_run {
            "干跑校验：擦除报文已生成（未发送）".to_string()
        } else {
            format!(
                "擦除成功（CMD 8 设备应答已确认）：{}",
                if group_id == 255 {
                    "全板 0-230 组".to_string()
                } else {
                    format!("#{}", group_id)
                }
            )
        },
        packet: pkt,
    })
}

#[tauri::command]
pub fn hid_capture_hand_teaching(
    device_path: Option<String>,
    servo_ids: Vec<u8>,
    dry_run: bool,
) -> Result<Vec<ServoPosItem>, String> {
    hid_servo::execute_hand_teaching_capture(device_path.as_deref(), &servo_ids, dry_run)
        .map_err(map_err)
}

#[tauri::command]
pub fn hid_read_servo_offsets(
    device_path: Option<String>,
    servo_ids: Vec<u8>,
    dry_run: bool,
) -> Result<Vec<ServoOffsetItem>, String> {
    hid_servo::execute_offset_read(device_path.as_deref(), &servo_ids, dry_run).map_err(map_err)
}

#[tauri::command]
pub fn hid_adjust_servo_offset(
    device_path: Option<String>,
    servo_id: u8,
    offset: i8,
    dry_run: bool,
) -> Result<HidExperimentalResult, String> {
    let pkt = hid_servo::build_servo_offset_adjust_packet(servo_id, offset);
    hid_servo::experimental_send_packet(device_path.as_deref(), pkt, dry_run).map_err(map_err)
}

#[tauri::command]
pub fn hid_save_servo_offsets(
    device_path: Option<String>,
    servo_ids: Vec<u8>,
    dry_run: bool,
) -> Result<HidExperimentalResult, String> {
    let pkt = hid_servo::build_servo_offset_write_packet(&servo_ids).map_err(map_err)?;
    hid_servo::experimental_send_packet(device_path.as_deref(), pkt, dry_run).map_err(map_err)
}

#[tauri::command]
pub fn rob_list_bundled_actions(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let dir = state.paths.resources_dir.join("tonybot/rob-files");
    let mut names = Vec::new();
    if dir.exists() {
        if let Ok(entries) = fs::read_dir(dir) {
            for entry in entries.flatten() {
                if let Some(name) = entry.file_name().to_str() {
                    if name.ends_with(".rob") {
                        names.push(name.to_string());
                    }
                }
            }
        }
    }
    names.sort();
    Ok(names)
}

#[tauri::command]
pub fn rob_load_bundled_action(
    state: State<'_, AppState>,
    filename: String,
) -> Result<RobAction, String> {
    let path = state
        .paths
        .resources_dir
        .join("tonybot/rob-files")
        .join(&filename);
    if !path.exists() {
        return Err(format!("Bundled action file not found: {}", filename));
    }
    let bytes = fs::read(&path).map_err(map_err)?;
    let stem = std::path::Path::new(&filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(&filename);
    rob_codec::parse_rob_bytes(&bytes, stem).map_err(map_err)
}
