#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;

use commands::AppState;
use hiwonder_core::store::StudioPaths;
use std::sync::{atomic::AtomicBool, Arc, Mutex};
use tauri::Manager;

fn main() {
    // Keep WebView2's user data next to the executable: some Windows profiles
    // deny WebView2 access to %LOCALAPPDATA%, which makes webview creation fail.
    if std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_none() {
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", dir.join("webview-data"));
            }
        }
    }

    tauri::Builder::default()
        .setup(|app| {
            let resource_dir = app.path().resource_dir().ok().map(|p| p.join("resources"));
            let data_dir = app.path().app_data_dir().ok();
            let paths = StudioPaths::discover(resource_dir, data_dir)
                .expect("Failed to initialize Hiwonder Studio storage paths");

            app.manage(AppState {
                paths,
                cue_abort: Arc::new(AtomicBool::new(false)),
                fleet_cue: Arc::new(Mutex::new(None)),
                lock: Mutex::new(()),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_studio_bootstrap,
            commands::load_commands_by_model,
            commands::esp32_list_ports,
            commands::esp32_render_main_py,
            commands::esp32_probe,
            commands::esp32_read_file,
            commands::esp32_delete_file,
            commands::esp32_run_file,
            commands::esp32_stop_execution,
            commands::esp32_upload_file,
            commands::esp32_play_rob_wired,
            commands::esp32_abort_wired_play,
            commands::esp32_save_profile,
            commands::esp32_delete_profile,
            commands::rob_parse_bytes,
            commands::rob_open_file,
            commands::rob_export_bytes,
            commands::rob_save_file,
            commands::rob_audit_action,
            commands::rob_load_official_action,
            commands::rob_splice_official,
            commands::hid_probe_candidates,
            commands::hid_preview_servo_move,
            commands::hid_experimental_send,
            commands::hid_experimental_action_run,
            commands::hid_experimental_stop,
            commands::hid_experimental_unload,
            commands::fleet_save_roster,
            commands::fleet_scan_robots,
            commands::fleet_calibrate_device,
            commands::fleet_dispatch_command,
            commands::fleet_emergency_stop,
            commands::fleet_save_cue_programs,
            commands::fleet_play_cue_program,
            commands::fleet_abort_cue,
            commands::fleet_tcp_ping,
            commands::fleet_tcp_status,
            commands::fleet_tcp_discover,
            commands::fleet_smart_scan,
            commands::fleet_tcp_send_pose,
            commands::fleet_tcp_emergency_stop,
            commands::fleet_tcp_run_action,
            commands::fleet_tcp_run_action_probed,
            commands::fleet_tcp_stop_action,
            commands::fleet_tcp_play_cue,
            commands::hid_burn_action_to_flash,
            commands::hid_erase_action_group,
            commands::hid_capture_hand_teaching,
            commands::hid_read_servo_offsets,
            commands::hid_adjust_servo_offset,
            commands::hid_save_servo_offsets,
            commands::rob_list_bundled_actions,
            commands::rob_load_bundled_action,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Hiwonder Studio");
}
