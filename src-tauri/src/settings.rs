use crate::{store, State};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default, deny_unknown_fields)]
pub struct Preferences {
    pub theme: String,
    pub motion: bool,
    pub home_tools: Vec<String>,
    pub language: String,
    pub autostart: bool,
    pub close_to_tray: bool,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            theme: "system".into(),
            motion: true,
            home_tools: store::TOOLS.iter().map(|s| s.to_string()).collect(),
            language: "zh".into(),
            autostart: false,
            close_to_tray: true,
        }
    }
}
impl Preferences {
    fn validate(&self) -> Result<(), String> {
        if !["zh", "en"].contains(&self.language.as_str()) {
            return Err("界面语言无效".into());
        }
        if !["light", "dark", "system"].contains(&self.theme.as_str()) {
            return Err("主题无效".into());
        }
        if self.home_tools.is_empty()
            || self.home_tools.len() > store::TOOLS.len()
            || self
                .home_tools
                .iter()
                .any(|tool| !store::TOOLS.contains(&tool.as_str()))
        {
            return Err("请至少保留一个有效的首页工具".into());
        }
        let mut unique = self.home_tools.clone();
        unique.sort();
        unique.dedup();
        if unique.len() != self.home_tools.len() {
            return Err("首页工具不能重复".into());
        }
        Ok(())
    }
}
#[tauri::command]
pub async fn save_preferences(
    state: tauri::State<'_, State>,
    preferences: Preferences,
) -> Result<(), String> {
    preferences.validate()?;
    let _mutation = state.0.mutation.lock().await;
    let core = state.0.clone();
    tokio::task::spawn_blocking(move || {
        let mut live = core.store.lock().unwrap();
        let mut next = live.clone();
        next.data["preferences"] = json!(preferences);
        let previous_autostart = autostart_status()?;
        let startup_changed = preferences.autostart != previous_autostart;
        if startup_changed {
            set_autostart(preferences.autostart)?;
        }
        if let Err(error) = next.save() {
            if startup_changed {
                let _ = set_autostart(previous_autostart);
            }
            return Err(error);
        }
        *live = next;
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}

const STARTUP_KEY: &str = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
fn startup_command(executable: &std::path::Path) -> String {
    format!("\"{}\"", executable.display())
}
fn registry(args: &[&str]) -> Result<std::process::Output, String> {
    let mut command = std::process::Command::new("reg.exe");
    command.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command
        .output()
        .map_err(|error| format!("无法更新开机启动设置：{error}"))
}
fn set_autostart(enabled: bool) -> Result<(), String> {
    let result = if enabled {
        let executable = std::env::current_exe().map_err(|e| e.to_string())?;
        registry(&[
            "add",
            STARTUP_KEY,
            "/v",
            "EdgeSwitchEnterprise",
            "/t",
            "REG_SZ",
            "/d",
            &startup_command(&executable),
            "/f",
        ])?
    } else {
        if !registry(&["query", STARTUP_KEY, "/v", "EdgeSwitchEnterprise"])?
            .status
            .success()
        {
            return Ok(());
        }
        registry(&["delete", STARTUP_KEY, "/v", "EdgeSwitchEnterprise", "/f"])?
    };
    if !result.status.success() {
        return Err("无法更新开机启动设置，请检查当前 Windows 用户权限".into());
    }
    Ok(())
}

#[tauri::command]
pub fn autostart_status() -> Result<bool, String> {
    Ok(
        registry(&["query", STARTUP_KEY, "/v", "EdgeSwitchEnterprise"])?
            .status
            .success(),
    )
}
const RELEASES_URL: &str = "https://github.com/luozhang1024/Edge-Switch-Enterprise/releases";
#[tauri::command]
pub fn open_project_page() -> Result<(), String> {
    std::process::Command::new("explorer.exe")
        .arg("https://github.com/luozhang1024/Edge-Switch-Enterprise")
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}
#[tauri::command]
pub async fn check_update() -> Result<Value, String> {
    Ok(json!({
        "available": false,
        "version": env!("CARGO_PKG_VERSION"),
        "url": RELEASES_URL,
        "message": "企业版通过授权交付渠道提供更新，请联系维护者。"
    }))
}
#[tauri::command]
pub fn open_release_page() -> Result<(), String> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg(RELEASES_URL)
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Err("请在浏览器访问 GitHub 项目发布页".into())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_preferences_without_hiding_all_tools() {
        assert!(Preferences::default().validate().is_ok());
        let mut p = Preferences::default();
        p.home_tools.clear();
        assert!(p.validate().is_err());
        p.home_tools = vec!["codex".into(), "codex".into()];
        assert!(p.validate().is_err());
    }
    #[test]
    fn old_preferences_keep_safe_window_defaults_and_language_is_validated() {
        let old: Preferences =
            serde_json::from_value(json!({"theme":"dark","motion":false,"home_tools":["codex"]}))
                .unwrap();
        assert_eq!(old.language, "zh");
        assert!(!old.autostart);
        assert!(old.close_to_tray);
        let mut english = old;
        english.language = "en".into();
        assert!(english.validate().is_ok());
        english.language = "invalid".into();
        assert!(english.validate().is_err());
    }
    #[test]
    fn startup_path_is_quoted_when_it_contains_spaces() {
        assert_eq!(
            startup_command(std::path::Path::new(
                "C:\\Program Files\\Edge Switch Enterprise\\EdgeSwitchEnterprise.exe"
            )),
            "\"C:\\Program Files\\Edge Switch Enterprise\\EdgeSwitchEnterprise.exe\""
        );
    }
    #[tokio::test]
    async fn enterprise_updates_do_not_offer_community_builds() {
        let result = check_update().await.unwrap();
        assert_eq!(result["available"], false);
        assert_eq!(result["version"], env!("CARGO_PKG_VERSION"));
        assert_eq!(result["url"], RELEASES_URL);
        assert!(result["url"]
            .as_str()
            .unwrap()
            .contains("Edge-Switch-Enterprise"));
    }
}
