//! FlowKey desktop application: private runtime, credentials and local conversations.
mod files;
mod image_history;
mod images;
mod links;
mod runtime;
mod sessions;
mod skills;
mod updates;
mod window;

use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::{collections::HashMap, fs, path::PathBuf, sync::Mutex};
use tauri::Manager;
use tokio::sync::{mpsc, Mutex as AsyncMutex};

pub const API: &str = "https://aicodelink.top/v1";
pub struct FlowState {
    pub root: PathBuf,
    pub runtime_source: PathBuf,
    active: Mutex<HashMap<String, sessions::ActiveRun>>,
    pub mutation: AsyncMutex<()>,
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn atomic(path: &std::path::Path, bytes: &[u8]) -> Result<(), String> {
    crate::platform::atomic_write(path, bytes)
}
fn database(state: &FlowState) -> Result<Connection, String> {
    Connection::open(state.root.join("flowkey.sqlite3")).map_err(err)
}
fn initialize_database(root: &std::path::Path) -> Result<(), String> {
    fs::create_dir_all(root).map_err(err)?;
    let db = Connection::open(root.join("flowkey.sqlite3")).map_err(err)?;
    db.execute_batch("PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS documents(kind TEXT NOT NULL,id TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(kind,id));
      CREATE TABLE IF NOT EXISTS usage(id TEXT PRIMARY KEY,model TEXT NOT NULL,input INTEGER NOT NULL,output INTEGER NOT NULL,cached INTEGER NOT NULL,complete INTEGER NOT NULL,created INTEGER NOT NULL);
      PRAGMA user_version=1;").map_err(err)
}
pub fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 100
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c))
}
fn atbash(text: &str) -> String {
    text.chars()
        .map(|c| match c {
            'a'..='z' => (b'z' - (c as u8 - b'a')) as char,
            'A'..='Z' => (b'Z' - (c as u8 - b'A')) as char,
            _ => c,
        })
        .collect()
}
struct DecodedCard {
    secret: String,
    label: String,
    quota: Option<String>,
    prefix: String,
}
fn parse_card(card: &str) -> Result<DecodedCard, String> {
    let card = card.trim();
    if card.len() > 8192 {
        return Err("卡密内容无效".into());
    }
    let (prefix, label, quota, payload) = if let Some(payload) = card.strip_prefix("augenstern-") {
        (
            "augenstern-".to_owned(),
            "旧版卡密".to_owned(),
            None,
            payload,
        )
    } else {
        let parts: Vec<_> = card.splitn(4, '_').collect();
        if parts.len() != 4
            || parts[..3].iter().any(|part| {
                part.is_empty()
                    || part.chars().any(char::is_whitespace)
                    || part.chars().any(char::is_control)
            })
        {
            return Err("卡密格式不正确，应为网站名称_分组名称_额度_加密内容".into());
        }
        let amount = parts[2].parse::<f64>().map_err(|_| "卡密额度格式不正确")?;
        if !amount.is_finite() || amount < 0.0 {
            return Err("卡密额度格式不正确".into());
        }
        (
            format!("{}_{}_{}_", parts[0], parts[1], parts[2]),
            format!("{}_{}", parts[0], parts[1]),
            Some(parts[2].to_owned()),
            parts[3],
        )
    };
    if payload.len() < 4 || payload.len() > 4096 || !payload.bytes().all(|c| c.is_ascii_graphic()) {
        return Err("卡密内容无效".into());
    }
    Ok(DecodedCard {
        secret: atbash(payload),
        label,
        quota,
        prefix,
    })
}
#[cfg(test)]
fn decode(card: &str) -> Result<String, String> {
    Ok(parse_card(card)?.secret)
}
fn key(state: &FlowState) -> Result<String, String> {
    let store = credentials(state)?;
    let data = selected_credential(&store)?;
    crate::secrets::unprotect(data["sealed"].as_str().ok_or("凭据文件损坏")?)
}
fn credentials(state: &FlowState) -> Result<Value, String> {
    let path = state.root.join("credential.json");
    if !path.exists() {
        return Ok(json!({"selected":"","entries":[]}));
    }
    let data: Value = serde_json::from_slice(&fs::read(path).map_err(err)?)
        .map_err(|_| "凭据文件损坏，请重新输入卡密")?;
    if data["sealed"].is_string() {
        return Ok(
            json!({"selected":"legacy","entries":[{"id":"legacy","label":"卡密 1","sealed":data["sealed"],"models":data["models"]}]}),
        );
    }
    if !data["entries"].is_array() {
        return Err("凭据文件损坏".into());
    }
    Ok(data)
}
fn selected_credential(store: &Value) -> Result<&Value, String> {
    store["entries"]
        .as_array()
        .and_then(|entries| {
            entries
                .iter()
                .find(|entry| entry["id"] == store["selected"])
        })
        .ok_or_else(|| "请先输入卡密".into())
}
fn credential_view(store: &Value) -> Value {
    let entries: Vec<_> = store["entries"].as_array().into_iter().flatten()
        .map(|entry| json!({"id":entry["id"],"label":entry["label"],"selected":entry["id"] == store["selected"],"quota":entry["quota"],"image":entry["image"].as_u64().filter(|n| (1..=6).contains(n)).unwrap_or(1)})).collect();
    json!({"models":selected_credential(store).map(|entry| entry["models"].clone()).unwrap_or(json!([])),"cards":entries})
}
fn save_credentials(state: &FlowState, store: &Value) -> Result<(), String> {
    atomic(
        &state.root.join("credential.json"),
        &serde_json::to_vec(store).map_err(err)?,
    )
}

#[tauri::command]
async fn flow_card_select(state: tauri::State<'_, FlowState>, id: String) -> Result<Value, String> {
    let _guard = state.mutation.lock().await;
    if active(&state) {
        return Err("请先停止当前任务再切换卡密".into());
    }
    let mut store = credentials(&state)?;
    let entry = store["entries"]
        .as_array()
        .unwrap()
        .iter()
        .find(|entry| entry["id"] == id)
        .ok_or("卡密不存在")?;
    crate::secrets::unprotect(entry["sealed"].as_str().ok_or("凭据文件损坏")?)?;
    store["selected"] = json!(id);
    save_credentials(&state, &store)?;
    Ok(credential_view(&store))
}

#[tauri::command]
async fn flow_card_read(state: tauri::State<'_, FlowState>, id: String) -> Result<String, String> {
    let _guard = state.mutation.lock().await;
    let store = credentials(&state)?;
    let entry = store["entries"]
        .as_array()
        .unwrap()
        .iter()
        .find(|entry| entry["id"] == id)
        .ok_or("卡密不存在")?;
    let secret = crate::secrets::unprotect(entry["sealed"].as_str().ok_or("凭据文件损坏")?)?;
    Ok(format!(
        "{}{}",
        entry["prefix"].as_str().unwrap_or("augenstern-"),
        atbash(&secret)
    ))
}
fn remove_card(store: &mut Value, id: &str) -> Result<(), String> {
    let entries = store["entries"].as_array_mut().unwrap();
    let index = entries
        .iter()
        .position(|entry| entry["id"] == id)
        .ok_or("卡密不存在")?;
    entries.remove(index);
    if store["selected"] == id {
        store["selected"] = store["entries"][0]["id"].as_str().unwrap_or("").into();
    }
    Ok(())
}
#[tauri::command]
async fn flow_card_delete(state: tauri::State<'_, FlowState>, id: String) -> Result<Value, String> {
    let _guard = state.mutation.lock().await;
    if active(&state) {
        return Err("请先停止当前任务再删除卡密".into());
    }
    let mut store = credentials(&state)?;
    remove_card(&mut store, &id)?;
    save_credentials(&state, &store)?;
    Ok(credential_view(&store))
}

#[tauri::command]
fn flow_open_card_shop() -> Result<(), String> {
    crate::browser::open("https://qmb3568-shop.cpolar.cn/")
}
fn active(state: &FlowState) -> bool {
    !state.active.lock().unwrap().is_empty()
}

#[tauri::command]
async fn flow_snapshot(state: tauri::State<'_, FlowState>) -> Result<Value, String> {
    let db = database(&state)?;
    let mut query = db
        .prepare("SELECT kind,value FROM documents")
        .map_err(err)?;
    let values: Vec<(String, String)> = query
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(err)?
        .collect::<Result<_, _>>()
        .map_err(err)?;
    let mut conversations = vec![];
    let mut prompts = vec![];
    for (kind, text) in values {
        if let Ok(mut value) = serde_json::from_str::<Value>(&text) {
            if kind == "conversation" && !active(&state) {
                if let Some(messages) = value["messages"].as_array_mut() {
                    for message in messages {
                        if message["status"] == "running" {
                            message["status"] = json!("interrupted");
                        }
                    }
                }
                if value["imageHistoryRecovered"] != true
                    && image_history::hydrate(&state, &mut value).is_ok()
                {
                    db.execute(
                        "UPDATE documents SET value=?1 WHERE kind='conversation' AND id=?2",
                        params![value.to_string(), value["id"].as_str().unwrap_or("")],
                    )
                    .map_err(err)?;
                }
            }
            match kind.as_str() {
                "conversation" => conversations.push(value),
                "prompt" => prompts.push(value),
                _ => {}
            }
        }
    }
    conversations.sort_by_key(|v| -v["updated"].as_i64().unwrap_or(0));
    let view = credential_view(&credentials(&state)?);
    Ok(
        json!({"activated":key(&state).is_ok(),"models":view["models"],"cards":view["cards"],"conversations":conversations,"prompts":prompts,"version":env!("CARGO_PKG_VERSION"),"runtimeVersion":runtime::VERSION}),
    )
}

#[tauri::command]
async fn flow_activate(
    state: tauri::State<'_, FlowState>,
    card: String,
    id: Option<String>,
    image: Option<u8>,
) -> Result<Value, String> {
    let _guard = state.mutation.lock().await;
    if active(&state) {
        return Err("请先停止当前任务再更换卡密".into());
    }
    let parsed = parse_card(&card)?;
    let secret = &parsed.secret;
    let image = image.unwrap_or(1);
    if !(1..=6).contains(&image) {
        return Err("卡面图片无效".into());
    }
    let mut store = credentials(&state)?;
    if let Some(id) = &id {
        if !store["entries"]
            .as_array()
            .unwrap()
            .iter()
            .any(|entry| entry["id"] == *id)
        {
            return Err("卡密不存在".into());
        }
    }
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(25))
        .build()
        .map_err(err)?;
    let response = client
        .get(format!("{API}/models"))
        .bearer_auth(secret)
        .send()
        .await
        .map_err(|_| "无法连接服务，请检查网络后重试；原卡密仍保留")?;
    let status = response.status();
    if !status.is_success() {
        return Err(match status.as_u16() {
            401 => "卡密验证失败，请核对卡密",
            403 => "站点拒绝访问，请联系服务提供方核对权限或额度",
            429 => "请求过于频繁，请稍后重试",
            _ => "暂时无法读取可用模型，请稍后重试",
        }
        .into());
    }
    let value: Value = response
        .json()
        .await
        .map_err(|_| "服务返回了无效的模型列表")?;
    let models: Vec<String> = value["data"]
        .as_array()
        .ok_or("服务未返回模型列表")?
        .iter()
        .filter_map(|v| v["id"].as_str())
        .filter(|id| {
            id.len() <= 200
                && id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._:/-".contains(&b))
        })
        .map(str::to_string)
        .collect();
    if models.is_empty() {
        return Err("此卡密暂无可用模型，请联系服务提供方".into());
    }
    runtime::configure(&state)?;
    store_card(&mut store, parsed, id, image, models)?;
    save_credentials(&state, &store)?;
    Ok(credential_view(&store))
}

fn store_card(
    store: &mut Value,
    parsed: DecodedCard,
    id: Option<String>,
    image: u8,
    models: Vec<String>,
) -> Result<(), String> {
    let entries = store["entries"].as_array_mut().unwrap();
    let existing = entries.iter().position(|entry| {
        entry["sealed"]
            .as_str()
            .and_then(|sealed| crate::secrets::unprotect(sealed).ok())
            .as_deref()
            == Some(parsed.secret.as_str())
    });
    if let (Some(id), Some(index)) = (&id, existing) {
        if entries[index]["id"] != *id {
            return Err("此卡密已添加，请直接选择对应卡片".into());
        }
    }
    let target = id
        .as_ref()
        .and_then(|id| entries.iter().position(|entry| entry["id"] == *id))
        .or(existing);
    let entry_id = target
        .map(|index| entries[index]["id"].as_str().unwrap().to_owned())
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let entry = json!({"id":entry_id,"label":parsed.label,"quota":parsed.quota,"prefix":parsed.prefix,"image":image,"sealed":crate::secrets::protect(&parsed.secret)?,"models":models});
    if let Some(index) = target {
        entries[index] = entry;
    } else {
        entries.push(entry);
    }
    if id.is_none() {
        store["selected"] = json!(entry_id);
    }
    Ok(())
}

#[tauri::command]
fn flow_save(state: tauri::State<'_, FlowState>, kind: String, value: Value) -> Result<(), String> {
    if !["conversation", "prompt"].contains(&kind.as_str()) {
        return Err("数据类型无效".into());
    }
    let id = value["id"].as_str().ok_or("缺少记录标识")?;
    let text = serde_json::to_string(&value).map_err(err)?;
    if !valid_id(id) || text.len() > 4 * 1024 * 1024 {
        return Err("记录无效或过大".into());
    }
    database(&state)?.execute("INSERT INTO documents(kind,id,value) VALUES (?1,?2,?3) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value", params![kind,id,text]).map_err(err)?;
    Ok(())
}

#[tauri::command]
fn flow_delete(state: tauri::State<'_, FlowState>, kind: String, id: String) -> Result<(), String> {
    if active(&state) {
        return Err("请等待当前任务结束".into());
    }
    database(&state)?
        .execute(
            "DELETE FROM documents WHERE kind=?1 AND id=?2",
            params![kind, id],
        )
        .map_err(err)?;
    Ok(())
}

#[tauri::command]
fn flow_usage(state: tauri::State<'_, FlowState>, days: u32) -> Result<Value, String> {
    let since = chrono::Utc::now().timestamp() - i64::from(days.clamp(1, 366)) * 86400;
    let db = database(&state)?;
    let mut query = db.prepare("SELECT model,COUNT(*),COALESCE(SUM(input),0),COALESCE(SUM(output),0),COALESCE(SUM(cached),0),SUM(CASE WHEN complete=0 THEN 1 ELSE 0 END) FROM usage WHERE created>=? GROUP BY model").map_err(err)?;
    let rows = query.query_map([since], |r| Ok(json!({"model":r.get::<_,String>(0)?,"tasks":r.get::<_,i64>(1)?,"input":r.get::<_,i64>(2)?,"output":r.get::<_,i64>(3)?,"cached":r.get::<_,i64>(4)?,"incomplete":r.get::<_,i64>(5)?}))).map_err(err)?.collect::<Result<Vec<_>,_>>().map_err(err)?;
    Ok(json!(rows))
}

#[tauri::command]
fn flow_prompt_file(
    state: tauri::State<'_, FlowState>,
    path: String,
    export: bool,
) -> Result<Value, String> {
    use std::io::Read;
    let mut db = database(&state)?;
    if export {
        let mut query = db
            .prepare("SELECT value FROM documents WHERE kind='prompt'")
            .map_err(err)?;
        let entries = query
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(err)?;
        let values: Vec<Value> = entries
            .iter()
            .filter_map(|s| serde_json::from_str(s).ok())
            .collect();
        atomic(
            std::path::Path::new(&path),
            &serde_json::to_vec_pretty(&values).map_err(err)?,
        )?;
        return Ok(json!({"exported":values.len()}));
    }
    let mut bytes = vec![];
    fs::File::open(path)
        .map_err(err)?
        .take(2 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(err)?;
    if bytes.len() > 2 * 1024 * 1024 {
        return Err("提示词文件超过 2 MiB".into());
    }
    let values: Vec<Value> =
        serde_json::from_slice(&bytes).map_err(|_| "请选择 FlowKey 提示词 JSON 文件")?;
    if values.len() > 500 {
        return Err("单次最多导入 500 条提示词".into());
    }
    let transaction = db.transaction().map_err(err)?;
    let mut result = vec![];
    for value in values {
        let title = value["title"]
            .as_str()
            .filter(|s| !s.trim().is_empty() && s.len() <= 300)
            .ok_or("提示词名称无效")?;
        let content = value["content"]
            .as_str()
            .filter(|s| !s.trim().is_empty() && s.len() <= 100000)
            .ok_or("提示词内容无效或过长")?;
        let id = uuid::Uuid::new_v4().to_string();
        let prompt = json!({"id":id,"title":title,"content":content});
        transaction
            .execute(
                "INSERT INTO documents VALUES ('prompt',?1,?2)",
                params![id, prompt.to_string()],
            )
            .map_err(err)?;
        result.push(prompt);
    }
    transaction.commit().map_err(err)?;
    Ok(json!({"prompts":result}))
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .setup(|app| {
            let root = std::env::var_os("LOCALAPPDATA")
                .map(PathBuf::from)
                .ok_or("无法定位用户数据目录")?
                .join("FlowKey");
            initialize_database(&root)?;
            let resource = app.path().resource_dir()?.join("runtime");
            let runtime_source = if resource.join("manifest.json").exists() {
                resource
            } else {
                PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../build/flowkey-runtime")
            };
            window::setup(app.handle(), &root)?;
            app.manage(FlowState {
                root,
                runtime_source,
                active: Mutex::new(HashMap::new()),
                mutation: AsyncMutex::new(()),
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                window::close(window, api);
            }
        })
        .invoke_handler(tauri::generate_handler![
            window::flow_window_preferences,
            window::flow_window_preference_set,
            flow_snapshot,
            flow_activate,
            flow_card_select,
            flow_card_read,
            flow_card_delete,
            flow_open_card_shop,
            flow_save,
            flow_delete,
            flow_usage,
            files::flow_file_import,
            links::flow_open_result,
            links::flow_result_path,
            images::flow_result_image,
            images::flow_image_import,
            images::flow_image_paste,
            images::flow_image_read,
            updates::flow_check_update,
            updates::flow_open_release,
            updates::flow_open_latest_release,
            flow_prompt_file,
            runtime::flow_initialize,
            sessions::flow_run,
            sessions::flow_control,
            skills::flow_skills,
            skills::flow_skill_import,
            skills::flow_skill_toggle,
            skills::flow_skill_remove,
            skills::flow_skill_discover,
            skills::flow_skill_install
        ])
        .run(tauri::generate_context!())
        .expect("FlowKey 无法启动");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn card_rule_preserves_case_numbers_and_punctuation() {
        assert_eq!(atbash("sk-aB19Z"), "hp-zY19A");
        assert_eq!(atbash(&atbash("sk-AbC123_xyz")), "sk-AbC123_xyz");
        assert_eq!(
            decode(" augenstern-hp-zY19A12345 ").unwrap(),
            "sk-aB19Z12345"
        );
        assert!(decode("sk-raw-key-not-a-card").is_err());
        assert!(decode("augenstern-\naaaaaaa").is_err());
    }

    #[test]
    fn named_cards_parse_metadata_without_decoding_the_prefix() {
        let parsed = parse_card(" 网站名称_专业组_100.50_hp-zY19A_xyz ").unwrap();
        assert_eq!(parsed.label, "网站名称_专业组");
        assert_eq!(parsed.quota.as_deref(), Some("100.50"));
        assert_eq!(parsed.secret, "sk-aB19Z_cba");
        assert_eq!(
            format!("{}{}", parsed.prefix, atbash(&parsed.secret)),
            "网站名称_专业组_100.50_hp-zY19A_xyz"
        );
        for invalid in [
            "网站__10_abcd",
            "网站_组_NaN_abcd",
            "网站_组_-1_abcd",
            "网站_组_10_abc\ndef",
            "网站_组_10_",
            "网站_组_abcd",
        ] {
            assert!(parse_card(invalid).is_err());
        }
    }
    #[test]
    fn card_updates_deduplicate_keep_selection_and_remove_safely() {
        let mut store = json!({"selected":"", "entries":[]});
        let models = vec!["gpt-test".to_owned()];
        store_card(
            &mut store,
            parse_card("网站_一组_10_hp-first").unwrap(),
            None,
            2,
            models.clone(),
        )
        .unwrap();
        let first = store["selected"].as_str().unwrap().to_owned();
        store_card(
            &mut store,
            parse_card("网站_二组_20_hp-second").unwrap(),
            None,
            6,
            models.clone(),
        )
        .unwrap();
        let second = store["selected"].as_str().unwrap().to_owned();
        store_card(
            &mut store,
            parse_card("网站_一组_30_hp-updated").unwrap(),
            Some(first.clone()),
            3,
            models.clone(),
        )
        .unwrap();
        assert_eq!(store["selected"], second);
        assert_eq!(store["entries"][0]["quota"], "30");
        assert_eq!(store["entries"][0]["image"], 3);
        let unchanged = store.clone();
        assert!(store_card(
            &mut store,
            parse_card("网站_二组_20_hp-second").unwrap(),
            Some(first.clone()),
            1,
            models.clone()
        )
        .is_err());
        assert_eq!(store, unchanged);
        store_card(
            &mut store,
            parse_card("网站_二组_20_hp-second").unwrap(),
            None,
            6,
            models,
        )
        .unwrap();
        assert_eq!(store["entries"].as_array().unwrap().len(), 2);
        let view = credential_view(&store).to_string();
        assert!(!view.contains("sealed") && !view.contains("prefix") && !view.contains("second"));
        assert!(remove_card(&mut store, "missing").is_err());
        remove_card(&mut store, &second).unwrap();
        assert_eq!(store["selected"], first);
        remove_card(&mut store, &first).unwrap();
        assert_eq!(store["selected"], "");
        assert_eq!(credential_view(&store)["models"], json!([]));
    }

    pub(super) fn fixture() -> FlowState {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../build/flowkey-tests")
            .join(uuid::Uuid::new_v4().to_string());
        initialize_database(&root).unwrap();
        FlowState {
            root,
            runtime_source: PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("../build/flowkey-runtime"),
            active: Mutex::new(HashMap::new()),
            mutation: AsyncMutex::new(()),
        }
    }
    #[test]
    fn private_config_does_not_contain_a_key_and_does_not_touch_user_home() {
        let state = fixture();
        runtime::configure(&state).unwrap();
        let text = fs::read_to_string(state.root.join("codex/config.toml")).unwrap();
        let value: toml::Value = toml::from_str(&text).unwrap();
        assert_eq!(
            value["model_providers"]["flowkey"]["base_url"].as_str(),
            Some(API)
        );
        assert_eq!(
            value["model_providers"]["flowkey"]["env_key"].as_str(),
            Some("FLOWKEY_API_KEY")
        );
        assert!(!text.contains("sk-"));
        assert!(state.root.join("codex/skills").is_dir());
    }
    #[test]
    fn database_restart_preserves_conversations_and_usage_rows() {
        let state = fixture();
        let db = database(&state).unwrap();
        db.execute(
            "INSERT INTO documents VALUES ('conversation','fixture','{\"id\":\"fixture\"}')",
            [],
        )
        .unwrap();
        drop(db);
        initialize_database(&state.root).unwrap();
        assert_eq!(
            database(&state)
                .unwrap()
                .query_row("SELECT COUNT(*) FROM documents", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            1
        );
    }
    #[test]
    #[cfg(windows)]
    fn private_credentials_round_trip_without_plaintext_on_disk() {
        let state = fixture();
        let secret = "sk-fixture-value-12345";
        atomic(
            &state.root.join("credential.json"),
            json!({"sealed":crate::secrets::protect(secret).unwrap(),"models":["fixture"]})
                .to_string()
                .as_bytes(),
        )
        .unwrap();
        assert_eq!(key(&state).unwrap(), secret);
        assert!(!fs::read_to_string(state.root.join("credential.json"))
            .unwrap()
            .contains(secret));
        let mut store = credentials(&state).unwrap();
        assert_eq!(store["entries"].as_array().unwrap().len(), 1);
        assert_eq!(store["selected"], "legacy");
        store["entries"].as_array_mut().unwrap().push(json!({
            "id":"second","label":"卡密 2",
            "sealed":crate::secrets::protect("second-secret").unwrap(),
            "models":["gpt-6.1-sol"]
        }));
        store["selected"] = json!("second");
        save_credentials(&state, &store).unwrap();
        assert_eq!(key(&state).unwrap(), "second-secret");
        let public = credential_view(&credentials(&state).unwrap());
        assert_eq!(public["cards"].as_array().unwrap().len(), 2);
        assert_eq!(public["models"], json!(["gpt-6.1-sol"]));
        assert!(!public.to_string().contains("sealed"));
        assert!(!public.to_string().contains("secret"));
        store["selected"] = json!("legacy");
        save_credentials(&state, &store).unwrap();
        assert_eq!(key(&state).unwrap(), secret);
    }
}
