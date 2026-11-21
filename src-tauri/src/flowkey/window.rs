use super::*;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

#[derive(Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Preferences {
    close_to_tray: bool,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            close_to_tray: true,
        }
    }
}
pub struct WindowState {
    preferences: Mutex<Preferences>,
    path: PathBuf,
    tray_ready: AtomicBool,
}
#[cfg(windows)]
const RUN_KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
fn autostart() -> Result<bool, String> {
    #[cfg(windows)]
    {
        use winreg::{enums::*, RegKey};
        let key = match RegKey::predef(HKEY_CURRENT_USER).open_subkey(RUN_KEY) {
            Ok(key) => key,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
            Err(error) => return Err(err(error)),
        };
        match key.get_value::<String, _>("FlowKey") {
            Ok(command) => Ok(!command.is_empty()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(error) => Err(err(error)),
        }
    }
    #[cfg(not(windows))]
    {
        Ok(false)
    }
}
fn set_autostart(enabled: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        use winreg::{enums::*, RegKey};
        let (key, _) = RegKey::predef(HKEY_CURRENT_USER)
            .create_subkey(RUN_KEY)
            .map_err(err)?;
        if enabled {
            let executable = std::env::current_exe().map_err(err)?;
            key.set_value("FlowKey", &format!("\"{}\"", executable.display()))
                .map_err(err)?;
        } else if let Err(error) = key.delete_value("FlowKey") {
            if error.kind() != std::io::ErrorKind::NotFound {
                return Err(err(error));
            }
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = enabled;
        Err("当前平台不支持开机自启".into())
    }
}
fn show(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}
pub(super) fn setup(app: &tauri::AppHandle, root: &std::path::Path) -> Result<(), String> {
    let path = root.join("window-preferences.json");
    let preferences = if path.exists() {
        serde_json::from_slice(&fs::read(&path).map_err(err)?).map_err(|_| "窗口设置文件损坏")?
    } else {
        Preferences::default()
    };
    app.manage(WindowState {
        preferences: Mutex::new(preferences),
        path,
        tray_ready: AtomicBool::new(false),
    });
    let open = MenuItem::with_id(app, "show", "显示 FlowKey", true, None::<&str>).map_err(err)?;
    let quit = MenuItem::with_id(app, "quit", "退出 FlowKey", true, None::<&str>).map_err(err)?;
    let menu = Menu::with_items(app, &[&open, &quit]).map_err(err)?;
    let icon = app.default_window_icon().ok_or("托盘图标不可用")?.clone();
    TrayIconBuilder::with_id("flowkey")
        .icon(icon)
        .tooltip("FlowKey")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                show(tray.app_handle());
            }
        })
        .build(app)
        .map_err(err)?;
    app.state::<WindowState>()
        .tray_ready
        .store(true, Ordering::Relaxed);
    Ok(())
}
pub(super) fn close(window: &tauri::Window, api: &tauri::CloseRequestApi) {
    let state = window.state::<WindowState>();
    if state.tray_ready.load(Ordering::Relaxed)
        && state.preferences.lock().unwrap().close_to_tray
        && window.hide().is_ok()
    {
        api.prevent_close();
    }
}
#[tauri::command]
pub fn flow_window_preferences(state: tauri::State<'_, WindowState>) -> Result<Value, String> {
    Ok(
        json!({"autostart":autostart()?, "closeToTray":state.preferences.lock().unwrap().close_to_tray}),
    )
}
#[tauri::command]
pub fn flow_window_preference_set(
    state: tauri::State<'_, WindowState>,
    name: String,
    enabled: bool,
) -> Result<Value, String> {
    match name.as_str() {
        "autostart" => set_autostart(enabled)?,
        "closeToTray" => {
            let mut preferences = state.preferences.lock().unwrap();
            let next = Preferences {
                close_to_tray: enabled,
            };
            atomic(&state.path, &serde_json::to_vec(&next).map_err(err)?)?;
            *preferences = next;
        }
        _ => return Err("窗口设置无效".into()),
    }
    flow_window_preferences(state)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn close_preference_defaults_and_persists() {
        let state = super::super::tests::fixture();
        let path = state.root.join("window-preferences.json");
        assert!(Preferences::default().close_to_tray);
        atomic(
            &path,
            &serde_json::to_vec(&Preferences {
                close_to_tray: false,
            })
            .unwrap(),
        )
        .unwrap();
        assert!(
            !serde_json::from_slice::<Preferences>(&fs::read(path).unwrap())
                .unwrap()
                .close_to_tray
        );
    }
}
