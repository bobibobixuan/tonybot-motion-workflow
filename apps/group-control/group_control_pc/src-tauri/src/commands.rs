use tauri::State;

use crate::{catalog, models::{ActionGroup, ActionGroupsSave, ActionItem, CalibratedSendReport, CalibrationReport, DeviceAssignment, DeviceInfo, Robot, SendReport}, network, state::AppState, store};

#[tauri::command]
pub fn get_actions(robot: String, state: State<'_, AppState>) -> Result<Vec<ActionItem>, String> {
    catalog::load_actions(&state.paths.database_dir(), Robot::parse(&robot)?)
}

#[tauri::command]
pub fn scan_devices() -> Result<Vec<DeviceInfo>, String> {
    network::scan_devices()
}

#[tauri::command]
pub fn load_action_groups(state: State<'_, AppState>) -> Result<Vec<ActionGroup>, String> {
    store::load_groups(&state.paths.action_groups_path())
}

#[tauri::command]
pub fn save_action_groups(
    groups: Vec<ActionGroup>,
    state: State<'_, AppState>,
) -> Result<ActionGroupsSave, String> {
    let storage_path = state.paths.action_groups_path();
    let groups = store::save_groups(&storage_path, &groups)?;
    Ok(ActionGroupsSave {
        groups,
        storage_path: storage_path.display().to_string(),
    })
}

#[tauri::command]
pub fn send_broadcast(
    robot: String,
    action: i32,
    action_type: i32,
    repeat: u32,
    delay_ms: u64,
) -> Result<SendReport, String> {
    let robot = Robot::parse(&robot)?;
    network::broadcast(&robot.command(action_type, action), repeat, delay_ms)
}

#[tauri::command]
pub fn send_assignments(
    assignments: Vec<DeviceAssignment>,
    repeat: u32,
    delay_ms: u64,
) -> Result<SendReport, String> {
    network::send_assignments(&assignments, repeat, delay_ms)
}

#[tauri::command]
pub fn calibrate_assignments(
    assignments: Vec<DeviceAssignment>,
    probe_count: u32,
    probe_timeout_ms: u64,
) -> Result<CalibrationReport, String> {
    network::calibrate_assignments(&assignments, probe_count, probe_timeout_ms)
}

#[tauri::command]
pub fn calibrate_and_send_assignments(
    assignments: Vec<DeviceAssignment>,
    probe_count: u32,
    probe_timeout_ms: u64,
) -> Result<CalibratedSendReport, String> {
    network::calibrate_and_send_assignments(&assignments, probe_count, probe_timeout_ms)
}
