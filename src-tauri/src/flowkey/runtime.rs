use super::*;
use sha2::{Digest, Sha256};
use tauri::ipc::Channel;

pub const VERSION: &str = "0.152.1";
pub fn executable(state: &FlowState) -> PathBuf {
    state
        .root
        .join("runtime")
        .join(VERSION)
        .join("bin/codex.exe")
}
pub fn configure(state: &FlowState) -> Result<(), String> {
    let home = state.root.join("codex");
    fs::create_dir_all(home.join("skills")).map_err(err)?;
    fs::create_dir_all(state.root.join("workspace")).map_err(err)?;
    let config = format!("model_provider = \"flowkey\"\nweb_search = \"disabled\"\n[features]\nmulti_agent = false\n[model_providers.flowkey]\nname = \"FlowKey\"\nbase_url = \"{API}\"\nwire_api = \"responses\"\nenv_key = \"FLOWKEY_API_KEY\"\nrequires_openai_auth = false\n[analytics]\nenabled = false\n");
    atomic(&home.join("config.toml"), config.as_bytes())
}
pub fn command(state: &FlowState) -> tokio::process::Command {
    let mut command = tokio::process::Command::new(executable(state));
    command
        .kill_on_drop(true)
        .env("CODEX_HOME", state.root.join("codex"))
        .env_remove("OPENAI_API_KEY")
        .env_remove("OPENAI_BASE_URL")
        .env_remove("HTTP_PROXY")
        .env_remove("HTTPS_PROXY")
        .env_remove("ALL_PROXY");
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    command
}

#[tauri::command]
pub async fn flow_initialize(
    state: tauri::State<'_, FlowState>,
    on_event: Channel<Value>,
) -> Result<Value, String> {
    let _guard = state.mutation.lock().await;
    if active(&state) {
        return Err("请先停止任务再修复组件".into());
    }
    let _ = on_event.send(json!({"progress":5,"text":"检查本地运行组件"}));
    let manifest: Value = serde_json::from_slice(
        &fs::read(state.runtime_source.join("manifest.json"))
            .map_err(|_| "安装包缺少离线组件，请重新安装完整版本；无需安装 Node.js")?,
    )
    .map_err(err)?;
    if manifest["version"] != VERSION || manifest["platform"] != "windows-x64" {
        return Err("运行组件版本不匹配，请重新安装".into());
    }
    let files = manifest["files"].as_array().ok_or("离线清单无效")?.clone();
    let root = state.root.clone();
    let source = state.runtime_source.clone();
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        let destination = root.join("runtime").join(VERSION);
        for (index, entry) in files.iter().enumerate() {
            let relative = entry["path"].as_str().ok_or("组件清单无效")?;
            let path = std::path::Path::new(relative);
            if path.is_absolute()
                || path
                    .components()
                    .any(|c| !matches!(c, std::path::Component::Normal(_)))
            {
                return Err("组件路径无效".into());
            }
            let _ = on_event.send(
                json!({"progress":10+index*75/files.len().max(1),"text":"正在校验与准备离线组件"}),
            );
            let target = destination.join(path);
            let matches = |bytes: &[u8]| {
                format!("{:x}", Sha256::digest(bytes)) == entry["sha256"].as_str().unwrap_or("")
            };
            if fs::read(&target).is_ok_and(|bytes| matches(&bytes)) {
                continue;
            }
            let bytes = fs::read(source.join(path))
                .map_err(|_| "无法读取离线组件，请检查磁盘与安装文件")?;
            if !matches(&bytes) {
                return Err("组件校验失败，请重新安装完整版本".into());
            }
            fs::create_dir_all(target.parent().unwrap()).map_err(err)?;
            atomic(&target, &bytes)?;
        }
        Ok(())
    })
    .await
    .map_err(err)??;
    configure(&state)?;
    let output = tokio::time::timeout(
        std::time::Duration::from_secs(15),
        command(&state).arg("--version").output(),
    )
    .await
    .map_err(|_| "组件检测超时，请检查安全软件或使用修复")?
    .map_err(|_| "Codex 无法启动，请重新安装或检查安全软件")?;
    if !output.status.success() || !String::from_utf8_lossy(&output.stdout).contains(VERSION) {
        return Err("运行组件验证失败".into());
    }
    Ok(json!({"ready":true,"version":VERSION}))
}
