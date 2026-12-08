#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod catalog;
mod commands;
mod models;
mod network;
mod state;
mod store;

use state::{AppState, ProjectPaths};
use tauri::Manager;

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            app.manage(AppState {
                paths: ProjectPaths::discover(
                    app.path().resource_dir().ok(),
                    app.path().app_data_dir().ok(),
                ),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_actions,
            commands::scan_devices,
            commands::load_action_groups,
            commands::save_action_groups,
            commands::send_broadcast,
            commands::send_assignments,
            commands::calibrate_assignments,
            commands::calibrate_and_send_assignments,
        ])
        .run(tauri::generate_context!())
        .expect("启动 GroupControl Studio 失败");
}
