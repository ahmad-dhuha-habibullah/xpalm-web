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
            let res_dir = app
                .path()
                .resource_dir()
                .expect("failed to resolve resource_dir");
            let bin_name = if cfg!(target_os = "windows") {
                "xpalm-server.exe"
            } else {
                "xpalm-server"
            };
            let bin_dir = res_dir.join("binaries").join("xpalm-server-bundle").join("bin");
            let exe_path = bin_dir.join(bin_name);
            let (_rx, child) = app
                .shell()
                .command(exe_path)
                .current_dir(bin_dir)
                .env("XPALM_HOST", "127.0.0.1")
                .env("XPALM_PORT", "8088")
                .env("XPALM_APP_DIR", &res_dir)
                .spawn()
                .expect("failed to spawn xpalm-server bundle");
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
