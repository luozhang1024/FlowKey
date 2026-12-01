use super::*;
use std::collections::HashMap;
use tauri::ipc::Channel;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    id: String,
    #[serde(default)]
    conversation_id: Option<String>,
    thread_id: Option<String>,
    model: String,
    cwd: Option<String>,
    text: String,
    #[serde(default)]
    images: Vec<String>,
    #[serde(default)]
    files: Vec<String>,
    instructions: Option<String>,
    reasoning_effort: Option<ReasoningEffort>,
    #[serde(default)]
    permission_mode: PermissionMode,
}

#[derive(Clone, Copy, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "lowercase")]
enum ReasoningEffort {
    Minimal,
    Low,
    Medium,
    High,
    Xhigh,
}

#[derive(Clone, Copy, Default, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
enum PermissionMode {
    #[default]
    Ask,
    Auto,
    Full,
}

impl PermissionMode {
    fn policies(self, cwd: &std::path::Path) -> (&'static str, &'static str, Value) {
        match self {
            Self::Ask => (
                "untrusted",
                "read-only",
                json!({"type":"readOnly","networkAccess":false}),
            ),
            Self::Auto => (
                "on-request",
                "workspace-write",
                json!({"type":"workspaceWrite","writableRoots":[cwd],"networkAccess":false,"excludeSlashTmp":true,"excludeTmpdirEnvVar":true}),
            ),
            Self::Full => (
                "never",
                "danger-full-access",
                json!({"type":"dangerFullAccess"}),
            ),
        }
    }
}

pub(super) struct ActiveRun {
    conversation_id: Option<String>,
    thread_id: Option<String>,
    sender: mpsc::UnboundedSender<Value>,
}

#[tauri::command]
pub fn flow_control(
    state: tauri::State<'_, FlowState>,
    run_id: String,
    message: Value,
) -> Result<(), String> {
    control_sender(&state, &run_id)?
        .send(message)
        .map_err(|_| "任务已结束".into())
}

fn control_sender(state: &FlowState, run_id: &str) -> Result<mpsc::UnboundedSender<Value>, String> {
    state
        .active
        .lock()
        .unwrap()
        .get(run_id)
        .map(|task| task.sender.clone())
        .ok_or_else(|| "当前没有运行中的任务".into())
}

fn register(
    state: &FlowState,
    run: &Run,
    sender: mpsc::UnboundedSender<Value>,
) -> Result<(), String> {
    if run.conversation_id.as_ref().is_some_and(|id| !valid_id(id)) {
        return Err("对话标识无效".into());
    }
    let mut active = state.active.lock().unwrap();
    if active.contains_key(&run.id)
        || active.values().any(|task| {
            run.conversation_id.is_some() && task.conversation_id == run.conversation_id
                || run.thread_id.is_some() && task.thread_id == run.thread_id
        })
    {
        return Err("这条对话已有任务运行中，请等待完成或先停止它".into());
    }
    active.insert(
        run.id.clone(),
        ActiveRun {
            conversation_id: run.conversation_id.clone(),
            thread_id: run.thread_id.clone(),
            sender,
        },
    );
    Ok(())
}

fn scrub(text: &str, secret: &str) -> String {
    text.replace(secret, "[凭据已隐藏]")
        .chars()
        .take(6000)
        .collect()
}

fn rate_limited(error: &Value) -> bool {
    let text = error.to_string().to_ascii_lowercase();
    [
        "429",
        "too many requests",
        "rate_limit",
        "rate limit",
        "限流",
    ]
    .iter()
    .any(|marker| text.contains(marker))
}

fn service_error(error: &Value, fallback: &str, secret: &str) -> String {
    if rate_limited(error) {
        "服务暂时无法接受请求（429 限流或额度限制），本次未收到生成结果。请稍后重试；如果持续出现，请联系服务提供方检查卡密额度、并发限制及图片通道。".into()
    } else {
        scrub(error["message"].as_str().unwrap_or(fallback), secret)
    }
}

fn stalled_error(idle: std::time::Duration, generating: bool) -> Option<&'static str> {
    let limit = if generating { 600 } else { 180 };
    (idle.as_secs() >= limit).then_some(if generating {
        "图片生成服务已连续 10 分钟没有返回进展，已停止等待。请稍后重试；已生成的图片和文件会保留。"
    } else {
        "任务已连续 3 分钟没有返回进展，已停止等待。可能是文件读取或模型服务无响应，请重试；已发生的文件修改会保留。"
    })
}

fn work_event(item: &Value, completed: bool, secret: &str) -> Option<Value> {
    let clean = |value: &Value| value.as_str().map(|s| scrub(s, secret));
    let status = match (completed, item["status"].as_str()) {
        (false, _) => "running",
        (_, Some("declined")) => "declined",
        (_, Some("failed")) => "failed",
        _ if item["exitCode"].as_i64().is_some_and(|code| code != 0) => "failed",
        _ => "completed",
    };
    let mut step = json!({"id":item["id"].as_str()?, "status":status});
    match item["type"].as_str()? {
        "commandExecution" => {
            let actions = item["commandActions"].as_array();
            let classify = |kind| {
                actions.is_some_and(|actions| {
                    !actions.is_empty() && actions.iter().all(|action| action["type"] == kind)
                })
            };
            let (kind, subject) = if classify("search") {
                ("search", clean(&item["commandActions"][0]["query"]))
            } else if classify("read") {
                ("read", clean(&item["commandActions"][0]["path"]))
            } else if classify("listFiles") {
                ("list", clean(&item["commandActions"][0]["path"]))
            } else {
                ("command", None)
            };
            step["type"] = json!(kind);
            step["subject"] = json!(subject);
            step["command"] = json!(clean(&item["command"]));
            step["output"] = json!(clean(&item["aggregatedOutput"]));
            step["exitCode"] = item["exitCode"].clone();
        }
        "fileChange" => {
            let files: Vec<_> = item["changes"]
                .as_array()?
                .iter()
                .filter_map(|change| {
                    Some(json!({
                        "path": clean(&change["path"])?,
                        "type": change["kind"]["type"],
                        "movePath": clean(&change["kind"]["move_path"]),
                    "added": change["diff"].as_str().unwrap_or("").lines().filter(|line| line.starts_with('+') && !line.starts_with("+++")).count(),
                    "removed": change["diff"].as_str().unwrap_or("").lines().filter(|line| line.starts_with('-') && !line.starts_with("---")).count(),
                    }))
                })
                .collect();
            step["type"] = json!("files");
            step["files"] = json!(files);
        }
        "webSearch" => {
            step["type"] = json!("search");
            step["subject"] = json!(clean(&item["query"]));
        }
        "mcpToolCall" | "dynamicToolCall" => {
            step["type"] = json!("tool");
            step["subject"] = json!(clean(&item["tool"]));
        }
        _ => return None,
    }
    Some(json!({"kind":"work","step":step}))
}

async fn write(input: &mut tokio::process::ChildStdin, value: Value) -> Result<(), String> {
    let mut bytes = serde_json::to_vec(&value).map_err(err)?;
    bytes.push(b'\n');
    input
        .write_all(&bytes)
        .await
        .map_err(|_| "无法向任务引擎发送指令".into())
}

#[tauri::command]
pub async fn flow_run(
    state: tauri::State<'_, FlowState>,
    run: Run,
    on_event: Channel<Value>,
) -> Result<Value, String> {
    let (sender, mut receiver) = mpsc::unbounded_channel();
    let secret;
    {
        let _guard = state.mutation.lock().await;
        if !valid_id(&run.id)
            || (run.text.trim().is_empty() && run.images.is_empty() && run.files.is_empty())
            || run.images.len() > 4
            || run.files.len() > 8
            || run.text.len() > 200000
            || run.model.len() > 200
            || run.instructions.as_ref().is_some_and(|s| s.len() > 100000)
        {
            return Err("任务参数无效或内容过长".into());
        }
        if run.thread_id.as_ref().is_some_and(|id| !valid_id(id)) {
            return Err("会话标识无效".into());
        }
        secret = key(&state)?;
        register(&state, &run, sender)?;
    }
    let result = execute(&state, &run, &secret, &on_event, &mut receiver).await;
    state.active.lock().unwrap().remove(&run.id);
    result
}

async fn execute(
    state: &FlowState,
    run: &Run,
    secret: &str,
    channel: &Channel<Value>,
    controls: &mut mpsc::UnboundedReceiver<Value>,
) -> Result<Value, String> {
    let cwd = run
        .cwd
        .as_ref()
        .map(PathBuf::from)
        .unwrap_or_else(|| state.root.join("workspace"));
    if !cwd.is_absolute() || !cwd.is_dir() {
        return Err("请选择有效的工作文件夹".into());
    }
    let cwd = fs::canonicalize(cwd).map_err(err)?;
    let (approval_policy, sandbox, sandbox_policy) = run.permission_mode.policies(&cwd);
    let mut input = vec![
        json!({"type":"text","text":files::input(state, &run.text, &run.files)?,"text_elements":[]}),
    ];
    for id in &run.images {
        input.push(json!({"type":"localImage","path":images::path(state, id)?}));
    }
    let db = database(state)?;
    let previous: Value = run
        .thread_id
        .as_ref()
        .and_then(|id| {
            db.query_row(
                "SELECT value FROM documents WHERE kind='usage_cursor' AND id=?",
                [id],
                |r| r.get::<_, String>(0),
            )
            .ok()
        })
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(Value::Null);
    db.execute("INSERT INTO usage(id,model,input,output,cached,complete,created) VALUES (?1,?2,0,0,0,0,?3)", params![run.id,run.model,chrono::Utc::now().timestamp()]).map_err(err)?;
    drop(db);
    let mut command = runtime::command(state);
    command
        // Avoid stacking HTTP retries and stream retries, especially for image
        // requests rejected with 429. Applies to existing installations too.
        .args([
            "-c",
            "model_providers.flowkey.request_max_retries=0",
            "-c",
            "model_providers.flowkey.stream_max_retries=0",
        ])
        .args(["app-server", "--stdio"])
        .current_dir(&cwd)
        .env("FLOWKEY_API_KEY", secret)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|_| "无法启动运行组件，请在设置中修复")?;
    let _ = channel.send(json!({"kind":"status","text":"正在准备会话…"}));
    #[cfg(windows)]
    let _job = crate::platform::ProcessJob::attach(&child)?;
    let mut stdin = child.stdin.take().ok_or("无法连接任务引擎")?;
    let mut stdout = BufReader::new(child.stdout.take().ok_or("无法读取任务输出")?).lines();
    let stderr = child.stderr.take().ok_or("无法读取任务状态")?;
    let drain = tokio::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        while matches!(lines.next_line().await, Ok(Some(_))) {}
    });
    write(&mut stdin,json!({"id":1,"method":"initialize","params":{"clientInfo":{"name":"FlowKey","version":env!("CARGO_PKG_VERSION")},"capabilities":{"experimentalApi":true}}})).await?;
    let mut thread = run.thread_id.clone().unwrap_or_default();
    let mut pending: HashMap<String, Value> = HashMap::new();
    let mut answer = String::new();
    let mut streamed = HashMap::<String, String>::new();
    let mut received_bytes = 0;
    let mut usage: Option<Value> = None;
    let mut image_tail: Option<super::image_history::ImageTail> = None;
    let mut image_ids = std::collections::HashSet::new();
    let mut generating_images = std::collections::HashSet::new();
    let mut active_work = std::collections::HashSet::new();
    let mut last_progress = tokio::time::Instant::now();
    let mut image_tick = tokio::time::interval(std::time::Duration::from_millis(300));
    let timeout = tokio::time::sleep(std::time::Duration::from_secs(1800));
    tokio::pin!(timeout);
    let result = loop {
        tokio::select! {
            _ = image_tick.tick() => {
                // Waiting for a user's decision is not an engine stall.
                if !pending.is_empty() { last_progress = tokio::time::Instant::now(); }
                else if let Some(error) = stalled_error(last_progress.elapsed(),
                    !generating_images.is_empty() || (run.model.starts_with("gpt-image-") && active_work.is_empty())) {
                    break Err(error.into());
                }
                if let Some(tail) = &mut image_tail {
                    for event in tail.poll(state, &cwd) {
                        let image = &event["image"];
                        let id = image["id"].as_str().unwrap_or("").to_owned();
                        if image_ids.contains(&id) { continue; }
                        last_progress = tokio::time::Instant::now();
                        if image["status"] == "running" { generating_images.insert(id); }
                        else { generating_images.remove(&id); image_ids.insert(id); }
                        let _ = channel.send(event);
                    }
                }
            },
            _ = &mut timeout => break Err("任务超时，已停止；已发生的文件修改不会自动撤销".into()),
            control = controls.recv() => {
                let Some(control) = control else { break Err("任务控制已关闭".into()); };
                if control["type"] == "cancel" { break Err("任务已停止；已发生的操作和用量仍然保留".into()); }
                let approval = control["id"].as_str().unwrap_or("");
                if let Some(id) = pending.remove(approval) {
                    last_progress = tokio::time::Instant::now();
                    let decision = if control["allow"] == true {"accept"} else {"decline"};
                    if let Err(e) = write(&mut stdin,json!({"id":id,"result":{"decision":decision}})).await { break Err(e); }
                    let _ = channel.send(json!({"kind":"approval_done","id":approval}));
                }
            },
            line = stdout.next_line() => {
                let line = match line { Ok(Some(v)) => v, _ => break Err("任务引擎提前退出，请检查模型兼容性或修复组件".into()) };
                // A 10 MiB image expands to about 14 MiB in a base64 result item.
                if line.len() > 16*1024*1024 { break Err("任务输出超过限制".into()); }
                let Ok(event) = serde_json::from_str::<Value>(&line) else { continue; };
                // Raw mirrored events and transport notifications do not prove progress.
                if event.get("result").is_some() || matches!(event["method"].as_str(),
                    Some("item/started" | "item/completed" | "item/agentMessage/delta" |
                         "item/reasoning/summaryTextDelta" | "item/reasoning/textDelta" |
                         "item/commandExecution/outputDelta" | "turn/started")) {
                    last_progress = tokio::time::Instant::now();
                }
                if event.get("error").is_some() && event.get("id").is_some() {
                    break Err(service_error(&event["error"], "任务请求被拒绝", secret));
                }
                if event["id"] == 1 && event.get("result").is_some() {
                    let _ = channel.send(json!({"kind":"status","text":"正在准备会话…"}));
                    if let Err(e) = write(&mut stdin,json!({"method":"initialized","params":{}})).await {break Err(e);}
                    let mut params = json!({"model":run.model,"modelProvider":"flowkey","cwd":cwd,"approvalPolicy":approval_policy,"sandbox":sandbox,"experimentalRawEvents":true});
                    if let Some(instructions) = &run.instructions { params["developerInstructions"] = json!(instructions); }
                    let method = if thread.is_empty() { "thread/start" } else { params["threadId"]=json!(thread); "thread/resume" };
                    if let Err(e) = write(&mut stdin,json!({"id":2,"method":method,"params":params})).await {break Err(e);}
                } else if event["id"] == 2 && event.get("result").is_some() {
                    thread = event["result"]["thread"]["id"].as_str().unwrap_or("").into();
                    if let Some(path) = event["result"]["thread"]["path"].as_str() {
                        image_tail = Some(super::image_history::ImageTail::new(PathBuf::from(path)));
                    }
                    if thread.is_empty() { break Err("任务引擎未返回会话标识".into()); }
                    if let Some(task) = state.active.lock().unwrap().get_mut(&run.id) { task.thread_id = Some(thread.clone()); }
                    let _ = channel.send(json!({"kind":"thread","id":thread}));
                    let _ = channel.send(json!({"kind":"status","text":"正在思考…"}));
                    let mut params = json!({"threadId":thread,"input":input,"model":run.model,"approvalPolicy":approval_policy,"sandboxPolicy":sandbox_policy});
                    if let Some(effort) = run.reasoning_effort { params["effort"] = json!(effort); }
                    if let Err(e) = write(&mut stdin,json!({"id":3,"method":"turn/start","params":params})).await {break Err(e);}
                }
                let method = event["method"].as_str().unwrap_or("");
                let p = &event["params"];
                if p["item"]["type"] == "image_generation_call" {
                    let id = p["item"]["id"].as_str().unwrap_or("").to_owned();
                    if !image_ids.contains(&id) {
                        let event = super::image_history::image_event(state, &p["item"], &cwd);
                        last_progress = tokio::time::Instant::now();
                        if event["image"]["status"] == "running" { generating_images.insert(id); }
                        else { generating_images.remove(&id); image_ids.insert(id); }
                        let _ = channel.send(event);
                    }
                }
                if event.get("id").is_some() && !method.is_empty() {
                    if ["item/commandExecution/requestApproval","item/fileChange/requestApproval"].contains(&method) {
                        let id = event["id"].to_string();
                        pending.insert(id.clone(),event["id"].clone());
                        let _ = channel.send(json!({"kind":"approval","id":id,"detail":scrub(&p.to_string(),secret),"operation":if method.contains("fileChange") {"修改文件"} else {"执行命令"}}));
                    } else {
                        // Unsupported interactive capabilities are explicitly declined, never auto-approved.
                        let _ = write(&mut stdin,json!({"id":event["id"],"error":{"code":-32601,"message":"FlowKey does not support this interactive capability"}})).await;
                        let _ = channel.send(json!({"kind":"status","text":"当前任务请求了暂不支持的交互，已拒绝该操作"}));
                    }
                }
                match method {
                    "turn/started" | "item/reasoning/summaryTextDelta" | "item/reasoning/textDelta" => {
                        let _ = channel.send(json!({"kind":"status","text":"正在思考…"}));
                    },
                    "item/agentMessage/delta" => {
                        let text = p["delta"].as_str().unwrap_or("");
                        let id = p["itemId"].as_str().unwrap_or("");
                        streamed.entry(id.to_owned()).or_default().push_str(text);
                        received_bytes += text.len();
                        let _ = channel.send(json!({"kind":"delta","id":id,"text":text.replace(secret,"[凭据已隐藏]")}));
                    },
                    "item/started" | "item/completed" => {
                        let item=&p["item"];
                        let completed = method == "item/completed";
                        if item["type"] == "imageGeneration" {
                            let id = item["id"].as_str().unwrap_or("").to_owned();
                            if image_ids.contains(&id) { continue; }
                            if completed { generating_images.remove(&id); }
                            else { generating_images.insert(id); }
                            let mut image = json!({"id":item["id"],"status":if completed {"completed"} else {"running"}});
                            if completed {
                                image_ids.insert(item["id"].as_str().unwrap_or("").to_owned());
                                match images::generated(state, item, &cwd) {
                                    Ok(id) => image["imageId"] = json!(id),
                                    Err(error) => { image["status"] = json!("failed"); image["error"] = json!(scrub(&error, secret)); }
                                }
                            }
                            let _ = channel.send(json!({"kind":"image","image":image}));
                        } else if completed && item["type"]=="agentMessage" {
                            let id = item["id"].as_str().unwrap_or("");
                            let partial = streamed.remove(id).unwrap_or_default();
                            let text = item["text"].as_str().filter(|text| !text.is_empty()).unwrap_or(&partial);
                            if !text.is_empty() {
                                if !answer.is_empty() { answer.push_str("\n\n"); }
                                answer.push_str(text);
                                let _ = channel.send(json!({"kind":"message","id":id,"text":text.replace(secret,"[凭据已隐藏]")}));
                            }
                        } else if let Some(event) = work_event(item, completed, secret) {
                            let id = item["id"].as_str().unwrap_or("").to_owned();
                            if completed { active_work.remove(&id); }
                            else { active_work.insert(id); }
                            let _ = channel.send(event);
                        }
                    },
                    "turn/diff/updated" => { let _ = channel.send(json!({"kind":"diff","text":scrub(p["diff"].as_str().unwrap_or(""),secret)})); },
                    "thread/tokenUsage/updated" => { usage=Some(p["tokenUsage"]["total"].clone()); },
                    "error" => {
                        let error = service_error(&p["error"], "模型暂未返回有效结果",secret);
                        if rate_limited(&p["error"]) || p["willRetry"] == false { break Err(error); }
                        let _ = channel.send(json!({"kind":"status","text":error}));
                    },
                    "turn/completed" => {
                        if p["turn"]["status"] != "completed" { break Err(service_error(&p["turn"]["error"],"任务未完成，请检查模型权限、额度或稍后重试",secret)); }
                        break Ok(json!({"threadId":thread,"text":answer.replace(secret,"[凭据已隐藏]")}));
                    },
                    _ => {}
                }
                if received_bytes > 4*1024*1024 || answer.len() > 4*1024*1024 {break Err("回复超过大小限制".into());}
            }
        }
    };
    let _ = child.kill().await;
    let _ = child.wait().await;
    if let Some(tail) = &mut image_tail {
        for event in tail.poll(state, &cwd) {
            if image_ids.insert(event["image"]["id"].as_str().unwrap_or("").to_owned()) {
                let _ = channel.send(event);
            }
        }
    }
    drain.abort();
    let usage_value = usage.unwrap_or(Value::Null);
    let count = |name: &str| {
        (usage_value[name].as_i64().unwrap_or(0) - previous[name].as_i64().unwrap_or(0)).max(0)
    };
    let has_usage = usage_value.is_object();
    let mut db = database(state)?;
    let transaction = db.transaction().map_err(err)?;
    transaction
        .execute(
            "UPDATE usage SET input=?1,output=?2,cached=?3,complete=?4 WHERE id=?5",
            params![
                count("inputTokens"),
                count("outputTokens"),
                count("cachedInputTokens"),
                i32::from(has_usage && result.is_ok()),
                run.id
            ],
        )
        .map_err(err)?;
    if has_usage && !thread.is_empty() {
        transaction.execute("INSERT INTO documents(kind,id,value) VALUES ('usage_cursor',?1,?2) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value",params![thread,usage_value.to_string()]).map_err(err)?;
    }
    transaction.commit().map_err(err)?;
    result
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::io::BufRead;
    #[test]
    fn rate_limit_errors_are_actionable_and_other_errors_hide_credentials() {
        for error in [
            json!({"message":"exceeded retry limit, last status: 429 Too Many Requests"}),
            json!({"message":"request rejected","codexErrorInfo":{"httpConnectionFailed":{"httpStatusCode":429}}}),
            json!({"message":"rate_limit_exceeded"}),
        ] {
            let message = service_error(&error, "failed", "fixture-secret");
            assert!(message.contains("429"));
            assert!(message.contains("额度"));
            assert!(!message.contains("exceeded retry limit"));
        }
        assert_eq!(
            service_error(
                &json!({"message":"bad fixture-secret"}),
                "failed",
                "fixture-secret"
            ),
            "bad [凭据已隐藏]"
        );
        assert!(!rate_limited(&json!({"message":"connection reset"})));
    }
    #[test]
    fn stalled_preparation_and_generation_have_bounded_waits() {
        use std::time::Duration;
        assert!(stalled_error(Duration::from_secs(179), false).is_none());
        assert!(stalled_error(Duration::from_secs(180), false)
            .unwrap()
            .contains("3 分钟"));
        assert!(stalled_error(Duration::from_secs(180), true).is_none());
        assert!(stalled_error(Duration::from_secs(600), true)
            .unwrap()
            .contains("10 分钟"));
    }
    #[test]
    fn parallel_conversations_route_controls_to_their_own_tasks() {
        let state = super::super::tests::fixture();
        let run = |id: &str, conversation: &str, thread: &str| {
            serde_json::from_value::<Run>(json!({"id":id,"conversationId":conversation,"threadId":thread,"model":"fixture","text":"hello","cwd":null,"instructions":null,"reasoningEffort":null})).unwrap()
        };
        let (sender_a, mut receiver_a) = mpsc::unbounded_channel();
        let (sender_b, mut receiver_b) = mpsc::unbounded_channel();
        register(
            &state,
            &run("run-a", "conversation-a", "thread-a"),
            sender_a.clone(),
        )
        .unwrap();
        register(
            &state,
            &run("run-b", "conversation-b", "thread-b"),
            sender_b,
        )
        .unwrap();
        assert!(register(
            &state,
            &run("duplicate", "conversation-a", "other-thread"),
            sender_a.clone()
        )
        .is_err());
        assert!(register(
            &state,
            &run("duplicate", "other-conversation", "thread-a"),
            sender_a
        )
        .is_err());
        control_sender(&state, "run-b")
            .unwrap()
            .send(json!({"type":"cancel"}))
            .unwrap();
        assert_eq!(receiver_b.try_recv().unwrap()["type"], "cancel");
        assert!(receiver_a.try_recv().is_err());
        state.active.lock().unwrap().remove("run-b");
        assert!(control_sender(&state, "run-b").is_err());
        control_sender(&state, "run-a")
            .unwrap()
            .send(json!({"id":"approval","allow":true}))
            .unwrap();
        assert_eq!(receiver_a.try_recv().unwrap()["allow"], true);
    }
    #[test]
    fn work_event_preserves_chinese_and_hides_credentials_without_cutting_json() {
        let item = json!({
            "id":"command-1", "type":"commandExecution", "command":"rg 项目入口",
            "commandActions":[{"type":"search","query":"项目入口"}],
            "status":"completed", "exitCode":0,
            "aggregatedOutput": format!("输出 token-value {}", "长".repeat(7000))
        });
        let running = work_event(&item, false, "token-value").unwrap();
        let completed = work_event(&item, true, "token-value").unwrap();
        assert_eq!(running["step"]["status"], "running");
        assert_eq!(running["step"]["id"], completed["step"]["id"]);
        assert_eq!(completed["step"]["status"], "completed");
        assert_eq!(completed["step"]["type"], "search");
        assert_eq!(completed["step"]["subject"], "项目入口");
        assert!(completed["step"]["output"]
            .as_str()
            .unwrap()
            .starts_with("输出 [凭据已隐藏]"));
        assert!(!completed.to_string().contains("token-value"));
    }
    #[test]
    fn permission_modes_map_to_actual_policies_and_old_requests_stay_restricted() {
        let cwd = std::path::Path::new("C:/FlowKey/workspace");
        let (approval, sandbox, policy) = PermissionMode::Ask.policies(cwd);
        assert_eq!((approval, sandbox), ("untrusted", "read-only"));
        assert_eq!(policy["networkAccess"], false);
        let (approval, sandbox, policy) = PermissionMode::Auto.policies(cwd);
        assert_eq!((approval, sandbox), ("on-request", "workspace-write"));
        assert_eq!(policy["writableRoots"], json!([cwd]));
        assert_eq!(policy["networkAccess"], false);
        let (approval, sandbox, policy) = PermissionMode::Full.policies(cwd);
        assert_eq!((approval, sandbox), ("never", "danger-full-access"));
        assert_eq!(policy["type"], "dangerFullAccess");
        let run: Run =
            serde_json::from_value(json!({"id":"test","model":"test","text":"test"})).unwrap();
        assert!(matches!(run.permission_mode, PermissionMode::Ask));
        assert!(serde_json::from_value::<Run>(
            json!({"id":"test","model":"test","text":"test","permissionMode":"invalid"})
        )
        .is_err());
    }
    #[tokio::test]
    async fn native_adapter_forwards_approval_streams_and_persists_usage() {
        let state = super::super::tests::fixture();
        let manifest: Value =
            serde_json::from_slice(&fs::read(state.runtime_source.join("manifest.json")).unwrap())
                .unwrap();
        for file in manifest["files"].as_array().unwrap() {
            let name = file["path"].as_str().unwrap();
            let to = state.root.join("runtime").join(runtime::VERSION).join(name);
            fs::create_dir_all(to.parent().unwrap()).unwrap();
            fs::hard_link(state.runtime_source.join(name), to).unwrap();
        }
        let repo = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .to_owned();
        let mut server = std::process::Command::new("python")
            .arg("scripts/verify_chat_fixture.py")
            .arg("--tool")
            .arg("--expect-high-effort")
            .arg("--expect-image")
            .arg("--generate-image")
            .arg("--expect-model-switch")
            .current_dir(&repo)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::inherit())
            .spawn()
            .unwrap();
        let mut stdout = std::io::BufReader::new(server.stdout.take().unwrap());
        let mut port = String::new();
        stdout.read_line(&mut port).unwrap();
        runtime::configure(&state).unwrap();
        let config = state.root.join("codex/config.toml");
        fs::write(
            &config,
            fs::read_to_string(&config)
                .unwrap()
                .replace(API, &format!("http://127.0.0.1:{}/v1", port.trim())),
        )
        .unwrap();
        let (sender, mut controls) = mpsc::unbounded_channel();
        let events = std::sync::Arc::new(Mutex::new(vec![]));
        let captured = events.clone();
        let channel = Channel::new(move |body| {
            if let tauri::ipc::InvokeResponseBody::Json(text) = body {
                let event: Value = serde_json::from_str(&text).unwrap();
                if event["kind"] == "approval" {
                    sender.send(json!({"id":event["id"],"allow":true})).unwrap();
                }
                captured.lock().unwrap().push(event);
            }
            Ok(())
        });
        fs::create_dir_all(state.root.join("images")).unwrap();
        use base64::Engine;
        let png = base64::engine::general_purpose::STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAeklEQVR4nO3PUQkAIBTAwBfFKEYzuiH8OITBAtzm7PV1wwUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAUNaEEDWtCAFjSgBQ1oQQNa0IAWPHYB+/cA00BishIAAAAASUVORK5CYII=").unwrap();
        fs::write(state.root.join("images/fixture-image"), png).unwrap();
        let run = Run {
            id: uuid::Uuid::new_v4().to_string(),
            conversation_id: None,
            thread_id: None,
            model: "fixture-model".into(),
            cwd: Some(state.root.join("workspace").to_string_lossy().into()),
            text: "Write the test file using exec_command".into(),
            images: vec!["fixture-image".into()],
            files: vec![],
            instructions: None,
            reasoning_effort: Some(ReasoningEffort::High),
            permission_mode: PermissionMode::Ask,
        };
        let result = execute(
            &state,
            &run,
            "loopback-fixture-token",
            &channel,
            &mut controls,
        )
        .await;
        let result = result.unwrap();
        assert_eq!(
            database(&state)
                .unwrap()
                .query_row("SELECT input FROM usage WHERE id=?", [&run.id], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            200
        );
        assert!(!result["threadId"].as_str().unwrap().is_empty());
        assert!(state.root.join("workspace/flowkey-proof.txt").exists());
        {
            let captured = events.lock().unwrap();
            let image = captured
                .iter()
                .find(|event| event["kind"] == "image" && event["image"]["status"] == "completed")
                .expect("The real native runtime must deliver generated image bytes to the UI");
            assert!(
                images::path(&state, image["image"]["imageId"].as_str().unwrap())
                    .unwrap()
                    .is_file()
            );
        }
        assert!(events
            .lock()
            .unwrap()
            .iter()
            .any(|e| e["kind"] == "approval"));
        {
            let events = events.lock().unwrap();
            let start = events
                .iter()
                .find(|e| {
                    e["kind"] == "work"
                        && e["step"]["type"] == "command"
                        && e["step"]["status"] == "running"
                })
                .unwrap();
            assert!(events.iter().any(|e| e["kind"] == "work"
                && e["step"]["id"] == start["step"]["id"]
                && e["step"]["status"] == "completed"));
        }
        assert!(database(&state)
            .unwrap()
            .query_row(
                "SELECT input>0 AND output>0 AND complete=1 FROM usage",
                [],
                |r| r.get::<_, bool>(0)
            )
            .unwrap());
        let (sender, mut controls) = mpsc::unbounded_channel();
        let resumed = Run {
            id: uuid::Uuid::new_v4().to_string(),
            conversation_id: None,
            thread_id: result["threadId"].as_str().map(str::to_owned),
            model: "gpt-image-fixture".into(),
            cwd: run.cwd.clone(),
            text: "Continue the previous task".into(),
            images: vec![],
            files: vec![],
            instructions: None,
            reasoning_effort: Some(ReasoningEffort::High),
            permission_mode: PermissionMode::Ask,
        };
        let continuation = execute(
            &state,
            &resumed,
            "loopback-fixture-token",
            &channel,
            &mut controls,
        )
        .await
        .unwrap();
        assert_eq!(continuation["threadId"], result["threadId"]);
        assert!(!continuation["text"].as_str().unwrap().is_empty());
        assert_eq!(
            events
                .lock()
                .unwrap()
                .iter()
                .filter(|event| event["kind"] == "image" && event["image"]["status"] == "completed")
                .count(),
            2,
            "Resumed conversations must also deliver generated images"
        );
        assert_eq!(
            database(&state)
                .unwrap()
                .query_row("SELECT input FROM usage WHERE id=?", [&resumed.id], |r| r
                    .get::<_, i64>(
                    0
                ))
                .unwrap(),
            100
        );
        for permission_mode in [
            PermissionMode::Auto,
            PermissionMode::Full,
            PermissionMode::Ask,
        ] {
            let switched = Run {
                id: uuid::Uuid::new_v4().to_string(),
                conversation_id: None,
                thread_id: result["threadId"].as_str().map(str::to_owned),
                model: "fixture-model".into(),
                cwd: run.cwd.clone(),
                text: "Reply after changing permission mode".into(),
                images: vec![],
                files: vec![],
                instructions: None,
                reasoning_effort: Some(ReasoningEffort::High),
                permission_mode,
            };
            let reply = execute(
                &state,
                &switched,
                "loopback-fixture-token",
                &channel,
                &mut controls,
            )
            .await
            .unwrap();
            assert_eq!(reply["threadId"], result["threadId"]);
            assert!(!reply["text"].as_str().unwrap().is_empty());
        }
        sender.send(json!({"type":"cancel"})).unwrap();
        // Two native app-server processes share the private home but keep separate turns and controls.
        let parallel = |name: &str| {
            serde_json::from_value::<Run>(json!({
            "id":uuid::Uuid::new_v4().to_string(), "conversationId":name,
            "threadId":null, "model":"fixture-model", "cwd":run.cwd,
            "text":"Generate a small fixture image", "instructions":null, "reasoningEffort":"high", "permissionMode":"auto"
        })).unwrap()
        };
        let first = parallel("parallel-a");
        let second = parallel("parallel-b");
        let (sender_a, mut receiver_a) = mpsc::unbounded_channel();
        let (sender_b, mut receiver_b) = mpsc::unbounded_channel();
        register(&state, &first, sender_a).unwrap();
        register(&state, &second, sender_b).unwrap();
        let (first_result, second_result) = tokio::join!(
            execute(
                &state,
                &first,
                "loopback-fixture-token",
                &channel,
                &mut receiver_a
            ),
            execute(
                &state,
                &second,
                "loopback-fixture-token",
                &channel,
                &mut receiver_b
            )
        );
        assert_ne!(
            first_result.unwrap()["threadId"],
            second_result.unwrap()["threadId"]
        );
        state.active.lock().unwrap().clear();

        let cancelled = Run {
            id: uuid::Uuid::new_v4().to_string(),
            conversation_id: None,
            thread_id: None,
            model: "fixture-model".into(),
            cwd: run.cwd.clone(),
            text: "Cancel before generation".into(),
            images: vec![],
            files: vec![],
            instructions: None,
            reasoning_effort: Some(ReasoningEffort::High),
            permission_mode: PermissionMode::Ask,
        };
        assert!(execute(
            &state,
            &cancelled,
            "loopback-fixture-token",
            &channel,
            &mut controls
        )
        .await
        .is_err());
        assert_eq!(
            database(&state)
                .unwrap()
                .query_row("SELECT COUNT(*) FROM usage WHERE complete=0", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            1
        );
        // The real pinned engine must not retry a 429, even with Retry-After: 60.
        let limited: Run = serde_json::from_value(json!({
            "id":uuid::Uuid::new_v4().to_string(),"model":"rate-limit-fixture",
            "text":"Generate an image","cwd":run.cwd,"permissionMode":"auto"
        }))
        .unwrap();
        let (_limit_sender, mut limit_controls) = mpsc::unbounded_channel();
        let started = std::time::Instant::now();
        let failure = tokio::time::timeout(
            std::time::Duration::from_secs(15),
            execute(
                &state,
                &limited,
                "loopback-fixture-token",
                &channel,
                &mut limit_controls,
            ),
        )
        .await
        .expect("429 must not enter a long engine retry loop")
        .unwrap_err();
        assert!(
            failure.contains("429") && failure.contains("卡密额度"),
            "{failure}"
        );
        assert!(started.elapsed().as_secs() < 15);
        let count: Value = reqwest::Client::builder()
            .no_proxy()
            .build()
            .unwrap()
            .get(format!("http://127.0.0.1:{}/rate-limit-count", port.trim()))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(
            count["requests"], 1,
            "A rejected image request must not be resubmitted silently"
        );
        let _ = server.kill();
        let _ = server.wait();
    }
}
