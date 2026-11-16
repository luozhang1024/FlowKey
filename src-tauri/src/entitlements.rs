use crate::store::{Profile, Store};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{fs, path::PathBuf, time::Duration};

// Passed over IPC for a single operation; never serialized to the local store or logs.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Auth {
    base_url: String,
    access_token: String,
    client_id: String,
}
impl Auth {
    pub fn base_url(&self) -> &str {
        self.base_url.trim_end_matches('/')
    }
    pub fn required(value: Option<Self>) -> Result<Self, String> {
        let auth = value.ok_or("请登录平台账号后再管理套餐资源")?;
        let url = reqwest::Url::parse(&auth.base_url).map_err(|_| "平台地址无效")?;
        if !(url.scheme() == "https"
            || (url.scheme() == "http"
                && matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))))
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
            || auth.access_token.is_empty()
            || auth.access_token.len() > 200
            || auth.client_id.is_empty()
            || auth.client_id.len() > 64
            || !auth
                .client_id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        {
            return Err("平台授权信息无效，请重新登录".into());
        }
        Ok(auth)
    }
    pub fn key(&self, id: &str) -> String {
        format!("{}:{id}", self.client_id)
    }
    pub async fn request(
        &self,
        method: reqwest::Method,
        path: &str,
        body: Option<&Value>,
    ) -> Result<Value, String> {
        let client = reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| "无法连接平台")?;
        let mut request = client
            .request(
                method,
                format!("{}{path}", self.base_url.trim_end_matches('/')),
            )
            .bearer_auth(&self.access_token);
        if let Some(body) = body {
            request = request.json(body);
        }
        let response = request
            .send()
            .await
            .map_err(|_| "无法连接平台校验套餐权益，请检查网络后重试")?;
        let status = response.status();
        let value: Value = response
            .json()
            .await
            .map_err(|_| "平台服务暂未就绪，请稍后重试")?;
        if !status.is_success() {
            return Err(value["detail"]
                .as_str()
                .unwrap_or("套餐权益校验失败，请刷新订阅或重新登录")
                .to_string());
        }
        Ok(value)
    }
    pub async fn remove(&self, kind: &str, id: &str) -> Result<(), String> {
        self.request(reqwest::Method::DELETE, &format!("/{kind}/{id}"), None)
            .await
            .map(|_| ())
    }
}

pub fn prompt_key(profile: &str, path: &std::path::Path, id: &str) -> String {
    format!(
        "{profile}:{:x}",
        Sha256::digest(
            format!(
                "{}:{id}",
                path.file_name().unwrap_or_default().to_string_lossy()
            )
            .as_bytes()
        )
    )
}

pub fn inventory(
    store: &Store,
    overrides: &[(PathBuf, Value)],
    extra: Option<&Profile>,
) -> Result<Value, String> {
    let mut workspaces = vec![];
    let mut prompts = vec![];
    for value in store.data["profiles"]
        .as_array()
        .ok_or("工作环境数据无效")?
    {
        let profile: Profile =
            serde_json::from_value(value.clone()).map_err(|_| "工作环境数据无效")?;
        workspaces.push(json!({"id": profile.id, "name":profile.name, "kind":if profile.is_local() {"local"} else {"ssh"}}));
        let directory = store.directory.join("prompts").join(&profile.id);
        let mut paths: Vec<PathBuf> = if directory.is_dir() {
            fs::read_dir(directory)
                .map_err(|e| e.to_string())?
                .map(|e| e.map(|v| v.path()).map_err(|e| e.to_string()))
                .collect::<Result<_, _>>()?
        } else {
            vec![]
        };
        for (path, _) in overrides {
            if path.parent() == Some(store.directory.join("prompts").join(&profile.id).as_path())
                && !paths.contains(path)
            {
                paths.push(path.clone());
            }
        }
        for path in paths {
            if path.extension().and_then(|s| s.to_str()) != Some("json") {
                continue;
            }
            let library: Value =
                if let Some((_, value)) = overrides.iter().find(|(p, _)| p == &path) {
                    value.clone()
                } else {
                    serde_json::from_slice(&fs::read(&path).map_err(|e| e.to_string())?)
                        .map_err(|_| "提示词库损坏，无法核对套餐用量")?
                };
            for prompt in library["prompts"].as_array().ok_or("提示词库数据无效")? {
                let id = prompt["id"].as_str().ok_or("提示词 ID 缺失")?;
                prompts.push(json!({"id":prompt_key(&profile.id,&path,id),"name":prompt["name"]}));
            }
        }
    }
    if let Some(profile) = extra {
        workspaces.push(json!({"id":profile.id,"name":profile.name,"kind":if profile.is_local(){"local"}else{"ssh"}}));
    }
    Ok(json!({"workspaces":workspaces,"prompt_groups":prompts}))
}

pub struct Reservation {
    auth: Auth,
    created: Value,
}
impl Reservation {
    pub async fn rollback(self) -> Result<(), String> {
        for (key, endpoint) in [
            ("workspaces", "workspaces"),
            ("prompt_groups", "prompt-groups"),
        ] {
            for id in self.created[key].as_array().into_iter().flatten() {
                self.auth
                    .remove(endpoint, id.as_str().ok_or("平台资源 ID 无效")?)
                    .await?;
            }
        }
        Ok(())
    }
}
pub async fn reserve(
    auth: Option<Auth>,
    mut inventory: Value,
    kind: &str,
) -> Result<Reservation, String> {
    let auth = Auth::required(auth)?;
    let summary = auth
        .request(reqwest::Method::GET, "/subscription", None)
        .await?;
    if summary["billing_mode"] == "wallet" {
        return Ok(Reservation {
            auth,
            created: json!({"workspaces":[],"prompt_groups":[]}),
        });
    }
    let limit = summary["subscription"]["entitlements"][kind]
        .as_u64()
        .ok_or("请先开通有效套餐再新增工作环境或提示词组")?;
    let items = inventory[kind].as_array_mut().ok_or("资源清单无效")?;
    if items.len() as u64 > limit {
        return Err(format!(
            "已达到{}上限（{limit}），{}。已有数据保留，请删除不需要的项目后再新增",
            if kind == "workspaces" {
                "工作环境"
            } else {
                "提示词组"
            },
            if kind == "workspaces" {
                "默认 Windows 环境也计入数量"
            } else {
                "所有环境和工具的提示词组共同计数"
            }
        ));
    }
    for item in items {
        item["id"] = json!(auth.key(item["id"].as_str().ok_or("资源 ID 缺失")?));
    }
    let other = if kind == "workspaces" {
        "prompt_groups"
    } else {
        "workspaces"
    };
    inventory[other] = json!([]);
    let created = auth
        .request(
            reqwest::Method::POST,
            "/entitlements/reserve",
            Some(&inventory),
        )
        .await?;
    Ok(Reservation { auth, created })
}

#[tauri::command]
pub async fn local_resource_usage(state: tauri::State<'_, crate::State>) -> Result<Value, String> {
    let core = state.0.clone();
    tokio::task::spawn_blocking(move || {
        let store=core.store.lock().unwrap();
        let value=inventory(&store,&[],None)?;
        Ok(json!({"workspaces":value["workspaces"].as_array().unwrap().len(),"prompt_groups":value["prompt_groups"].as_array().unwrap().len()}))
    }).await.map_err(|e|e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpListener,
    };

    fn fixture(limit: usize, expect_reservation: bool) -> (Auth, std::thread::JoinHandle<Value>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let handle = std::thread::spawn(move || {
            let mut posted = Value::Null;
            for index in 0..if expect_reservation { 2 } else { 1 } {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                let mut bytes = vec![];
                let body_start;
                loop {
                    let mut chunk = [0; 4096];
                    let n = socket.read(&mut chunk).unwrap();
                    assert!(n > 0);
                    bytes.extend_from_slice(&chunk[..n]);
                    if let Some(i) = bytes.windows(4).position(|s| s == b"\r\n\r\n") {
                        body_start = i + 4;
                        break;
                    }
                }
                let header = String::from_utf8_lossy(&bytes[..body_start]);
                let length = header
                    .lines()
                    .find_map(|line| {
                        line.to_lowercase()
                            .strip_prefix("content-length:")
                            .map(|n| n.trim().parse::<usize>().unwrap())
                    })
                    .unwrap_or(0);
                assert!(header
                    .to_lowercase()
                    .contains("authorization: bearer test-token"));
                while bytes.len() < body_start + length {
                    let mut chunk = [0; 4096];
                    let n = socket.read(&mut chunk).unwrap();
                    assert!(n > 0);
                    bytes.extend_from_slice(&chunk[..n]);
                }
                let body=if index==0 {json!({"subscription":{"entitlements":{"workspaces":limit,"prompt_groups":limit}}})} else {
                    posted=serde_json::from_slice(&bytes[body_start..body_start+length]).unwrap();
                    json!({"workspaces":[],"prompt_groups":[]})
                }.to_string();
                write!(socket,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",body.len(),body).unwrap();
            }
            posted
        });
        (
            Auth {
                base_url: format!("http://{address}"),
                access_token: "test-token".into(),
                client_id: "install-a".into(),
            },
            handle,
        )
    }
    #[tokio::test]
    async fn rejects_missing_authorization_and_limits_before_creation() {
        assert!(reserve(
            None,
            json!({"workspaces":[],"prompt_groups":[]}),
            "workspaces"
        )
        .await
        .is_err());
        for kind in ["workspaces", "prompt_groups"] {
            let (auth, handle) = fixture(3, false);
            let mut resources = json!({"workspaces":[],"prompt_groups":[]});
            resources[kind] = json!((0..4)
                .map(|n| json!({"id":n.to_string(),"name":"Item","kind":"ssh"}))
                .collect::<Vec<_>>());
            let error = reserve(Some(auth), resources, kind).await.err().unwrap();
            assert!(error.contains("上限（3）"));
            handle.join().unwrap();
        }
    }
    #[tokio::test]
    async fn reserves_native_inventory_with_installation_namespaces() {
        let (auth, handle) = fixture(3, true);
        let resources = json!({"workspaces":[{"id":"windows","name":"Windows","kind":"local"},{"id":"ssh","name":"Board","kind":"ssh"}],"prompt_groups":[]});
        reserve(Some(auth), resources, "workspaces").await.unwrap();
        let posted = handle.join().unwrap();
        assert_eq!(posted["workspaces"][0]["id"], "install-a:windows");
        assert_eq!(posted["workspaces"][1]["id"], "install-a:ssh");
        assert!(posted.to_string().find("test-token").is_none());
    }
    #[test]
    fn inventories_default_environment_and_prompt_copies_across_tools() {
        let core = crate::tests::core();
        let store = core.store.lock().unwrap();
        let mut counts = inventory(&store, &[], None).unwrap();
        let local_id = store.data["profiles"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["kind"] == "local")
            .unwrap()["id"]
            .as_str()
            .unwrap();
        assert!(counts["workspaces"]
            .as_array()
            .unwrap()
            .iter()
            .any(|p| p["id"] == local_id));
        let directory = store.directory.join("prompts").join(local_id);
        fs::create_dir_all(&directory).unwrap();
        let path = directory.join("codex-example.json");
        fs::write(
            &path,
            json!({"prompts":[{"id":"one","name":"A"}]}).to_string(),
        )
        .unwrap();
        let copy = directory.join("claude-example.json");
        counts = inventory(
            &store,
            &[(copy, json!({"prompts":[{"id":"two","name":"B"}]}))],
            None,
        )
        .unwrap();
        assert_eq!(counts["prompt_groups"].as_array().unwrap().len(), 2);
        assert_ne!(
            counts["prompt_groups"][0]["id"],
            counts["prompt_groups"][1]["id"]
        );
    }
}
