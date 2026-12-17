use std::sync::Mutex;
use tauri::Manager;
use tauri_plugin_shell::process::CommandChild;
use tauri_plugin_shell::ShellExt;

struct SidecarState(Mutex<Option<CommandChild>>);

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let sidecar_cmd = app
                .shell()
                .sidecar("xpalm-server")
                .expect("failed to find xpalm-server sidecar");
            let (_rx, child) = sidecar_cmd
                .env("XPALM_HOST", "127.0.0.1")
                .env("XPALM_PORT", "8088")
                .spawn()
                .expect("failed to spawn xpalm-server sidecar");
            app.manage(SidecarState(Mutex::new(Some(child))));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app_handle.try_state::<SidecarState>() {
                    if let Some(child) = state.0.lock().unwrap().take() {
                        let _ = child.kill();
                    }
                }
            }
        });
}
