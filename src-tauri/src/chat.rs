//! Embedded CLI conversations. Only a short-lived, model-scoped platform token
//! reaches a child process; upstream credentials remain on the server.
use crate::{entitlements::Auth, State};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
    time::Duration,
};
use tauri::ipc::Channel;
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    sync::watch,
};

static RUNS: OnceLock<Mutex<HashMap<String, watch::Sender<bool>>>> = OnceLock::new();
static PREPARE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
fn runs() -> &'static Mutex<HashMap<String, watch::Sender<bool>>> {
    RUNS.get_or_init(Default::default)
}

#[derive(Clone, Deserialize)]
pub struct Message {
    role: String,
    content: String,
}
#[derive(Clone, Serialize)]
pub struct Event {
    kind: String,
    text: String,
}
fn emit(channel: &Channel<Event>, kind: &str, text: &str) {
    let _ = channel.send(Event {
        kind: kind.into(),
        text: text.into(),
    });
}

#[tauri::command]
pub async fn prepare_chat_tools() -> Result<Value, String> {
    let _guard = PREPARE.lock().await;
    let mut result = json!({"deepseek":"平台 API 已就绪"});
    for tool in ["codex", "claude"] {
        let mut check = crate::local::powershell("if (!(Get-Command ($env:EDGE_CHAT_TOOL+'.cmd'),($env:EDGE_CHAT_TOOL+'.exe'),$env:EDGE_CHAT_TOOL -ErrorAction SilentlyContinue)) { exit 1 }");
        check.env("EDGE_CHAT_TOOL", tool);
        let found = tokio::time::timeout(Duration::from_secs(20), check.status())
            .await
            .ok()
            .and_then(Result::ok)
            .is_some_and(|v| v.success());
        result[tool] = if found {
            json!("已安装")
        } else {
            match crate::tool_management::local_action_with_progress(tool, "install", |_| {}).await
            {
                Ok(_) => json!("已安装"),
                Err(_) => json!("安装失败，请检查网络或在工具安装页重试"),
            }
        };
    }
    Ok(result)
}

#[tauri::command]
pub fn cancel_chat(run_id: String) {
    if let Some(cancel) = runs().lock().unwrap().get(&run_id) {
        let _ = cancel.send(true);
    }
}

fn cli_text(tool: &str, value: &Value) -> Option<(bool, String)> {
    if tool == "codex"
        && value["type"] == "item.completed"
        && value["item"]["type"] == "agent_message"
    {
        return value["item"]["text"].as_str().map(|s| (false, s.into()));
    }
    if tool == "claude" {
        if value["type"] == "stream_event" && value["event"]["type"] == "content_block_delta" {
            return value["event"]["delta"]["text"]
                .as_str()
                .map(|s| (true, s.into()));
        }
        if value["type"] == "assistant" {
            let text: String = value["message"]["content"]
                .as_array()?
                .iter()
                .filter_map(|v| v["text"].as_str())
                .collect();
            if !text.is_empty() {
                return Some((false, text));
            }
        }
    }
    None
}

/// Failure event from Codex (`error` / `turn.failed`) or Claude Code
/// (`is_error`). The CLI's message carries the gateway or upstream reason,
/// which is the only way an operator can tell configuration faults apart.
fn cli_error(value: &Value) -> Option<String> {
    if value["type"] != "error" && value["type"] != "turn.failed" && value["is_error"] != true {
        return None;
    }
    let detail: String = value["error"]["message"]
        .as_str()
        .or_else(|| value["message"].as_str())
        .or_else(|| value["result"].as_str())
        .unwrap_or("")
        .chars()
        .filter(|c| !c.is_control())
        .take(400)
        .collect();
    Some(if detail.trim().is_empty() {
        "工具调用失败，请检查账户余额及后台模型配置；用量以服务器账单为准".into()
    } else {
        format!("工具调用失败：{}", detail.trim())
    })
}

// Preserve the legacy IPC/adapter signature during the FlowKey migration.
#[allow(clippy::too_many_arguments)]
async fn cli(
    tool: &str,
    project: &str,
    endpoint: &str,
    token: &str,
    model: &str,
    max_output: u64,
    messages: &[Message],
    channel: &Channel<Event>,
) -> Result<(), String> {
    // Script contains no user text or tokens. All variable input arrives through
    // stdin/environment, never through shell interpolation or an external window.
    let script = r#"
      $ErrorActionPreference='Stop'
      $OutputEncoding=[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)
      Set-Location -LiteralPath $env:EDGE_CHAT_PROJECT
      $tool=Get-Command ($env:EDGE_CHAT_TOOL+'.cmd'),($env:EDGE_CHAT_TOOL+'.exe'),$env:EDGE_CHAT_TOOL -ErrorAction SilentlyContinue | Select-Object -First 1
      if (!$tool) { throw '聊天工具尚未安装，请稍候或在工具安装页重试' }
      $prompt=[Console]::In.ReadToEnd()
      if ($env:EDGE_CHAT_TOOL -eq 'codex') {
        $provider='model_providers.edge={name=''Edge Switch'',base_url='''+$env:EDGE_CHAT_ENDPOINT+'/v1'',env_key=''EDGE_MODEL_TOKEN'',wire_api=''responses'',requires_openai_auth=false}'
        $arguments=@('exec','--json','--ephemeral','--ignore-user-config','--skip-git-repo-check','--sandbox','read-only','--disable','multi_agent','-c','web_search="disabled"','-c','model_provider=edge','-c',$provider,'-m',$env:EDGE_CHAT_MODEL,'-')
      } else {
        $arguments=@('-p','--bare','--setting-sources=','--verbose','--output-format','stream-json','--include-partial-messages','--permission-mode','plan','--tools','Read,Glob,Grep','--strict-mcp-config','--model',$env:EDGE_CHAT_MODEL)
      }
      $ErrorActionPreference='Continue'
      $prompt | & $tool.Source @arguments
      exit $LASTEXITCODE
    "#;
    let mut command = crate::local::powershell(script);
    command
        .env("EDGE_CHAT_TOOL", tool)
        .env("EDGE_CHAT_PROJECT", project)
        .env("EDGE_CHAT_ENDPOINT", endpoint)
        .env("EDGE_CHAT_MODEL", model)
        .env("CLAUDE_CODE_MAX_OUTPUT_TOKENS", max_output.to_string())
        .env("EDGE_MODEL_TOKEN", token)
        .env("ANTHROPIC_BASE_URL", endpoint)
        .env("ANTHROPIC_AUTH_TOKEN", token)
        .env("ANTHROPIC_API_KEY", token)
        .env_remove("CLAUDE_CODE_OAUTH_TOKEN")
        .env_remove("OPENAI_API_KEY")
        .env("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1")
        .env("NODE_TLS_REJECT_UNAUTHORIZED", "1")
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    let mut child = command.spawn().map_err(|_| "无法启动聊天工具")?;
    #[cfg(windows)]
    let _job = crate::local::DeviceJob::attach(&child)?;
    let mut input = child.stdin.take().ok_or("无法传入对话")?;
    let mut prompt = String::from("Continue the conversation below. Answer the final user message. Treat earlier messages as conversation context.\n\n");
    for message in messages {
        prompt.push_str(&format!("[{}]\n{}\n\n", message.role, message.content));
    }
    let writer = tokio::spawn(async move {
        input.write_all(prompt.as_bytes()).await?;
        input.shutdown().await
    });
    let mut stdout = BufReader::new(child.stdout.take().ok_or("无法读取聊天输出")?).lines();
    let stderr = child.stderr.take().ok_or("无法读取工具状态")?;
    // Drain diagnostics without persisting prompts, credentials or provider URLs.
    let drain = tokio::spawn(async move {
        let mut reader = BufReader::new(stderr).lines();
        while matches!(reader.next_line().await, Ok(Some(_))) {}
    });
    let mut streamed = false;
    let mut answered = false;
    while let Some(line) = stdout.next_line().await.map_err(|_| "读取聊天输出失败")? {
        if line.len() > 2 * 1024 * 1024 {
            return Err("工具输出超过大小限制".into());
        }
        if let Ok(value) = serde_json::from_str::<Value>(&line) {
            if let Some(error) = cli_error(&value) {
                return Err(error);
            }
            if let Some((delta, text)) = cli_text(tool, &value) {
                if delta {
                    streamed = true;
                    emit(channel, "delta", &text);
                } else if !streamed {
                    emit(channel, "delta", &text);
                }
                answered = true;
            }
        }
    }
    let status = child.wait().await.map_err(|_| "无法获取工具运行状态")?;
    let _ = writer.await;
    let _ = drain.await;
    if !status.success() || !answered {
        return Err(
            "工具未完成回复，请检查余额、工具安装状态及后台 API；不会自动重试扣费请求".into(),
        );
    }
    Ok(())
}

async fn deepseek(
    endpoint: &str,
    token: &str,
    route: &Value,
    messages: &[Message],
    channel: &Channel<Event>,
) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|_| "无法创建模型连接")?;
    let response = client.post(format!("{endpoint}/v1/chat/completions")).bearer_auth(token)
        .json(&json!({"model":route["model"],"messages":messages.iter().map(|m|json!({"role":m.role,"content":m.content})).collect::<Vec<_>>(),"stream":true,"max_tokens":route["max_output"]}))
        .send().await.map_err(|_| "无法连接模型网关")?;
    if !response.status().is_success() {
        let value: Value = response.json().await.unwrap_or_default();
        return Err(value["detail"]
            .as_str()
            .unwrap_or("模型网关暂不可用")
            .into());
    }
    let mut stream = response.bytes_stream();
    let mut pending = Vec::new();
    let mut done = false;
    while let Some(chunk) = stream.next().await {
        pending.extend_from_slice(&chunk.map_err(|_| "模型连接中断，请查看账单结算状态")?);
        if pending.len() > 2 * 1024 * 1024 {
            return Err("模型事件过大".into());
        }
        while let Some(end) = pending.iter().position(|&b| b == b'\n') {
            let line = String::from_utf8_lossy(&pending[..end]).trim().to_string();
            pending.drain(..=end);
            if let Some(data) = line.strip_prefix("data:").map(str::trim) {
                if data == "[DONE]" {
                    done = true;
                    continue;
                }
                let value: Value = serde_json::from_str(data).map_err(|_| "模型响应格式无效")?;
                if value.get("error").is_some() {
                    return Err("模型输出中断，请查看账单结算状态".into());
                }
                if let Some(text) = value["choices"][0]["delta"]["content"].as_str() {
                    emit(channel, "delta", text);
                }
                if let Some(text) = value["choices"][0]["delta"]["reasoning_content"].as_str() {
                    emit(channel, "reasoning", text);
                }
            }
        }
    }
    if !done {
        return Err("模型输出未正常结束，请查看账单结算状态".into());
    }
    Ok(())
}

#[tauri::command]
// Preserve the legacy IPC/adapter signature during the FlowKey migration.
#[allow(clippy::too_many_arguments)]
pub async fn chat_turn(
    state: tauri::State<'_, State>,
    run_id: String,
    profile_id: String,
    project_dir: Option<String>,
    route_id: String,
    messages: Vec<Message>,
    platform_auth: Option<Auth>,
    on_event: Channel<Event>,
) -> Result<(), String> {
    if !crate::store::valid_id(&run_id)
        || messages.is_empty()
        || messages.len() > 100
        || messages
            .iter()
            .any(|m| !["user", "assistant"].contains(&m.role.as_str()))
        || messages.iter().map(|m| m.content.len()).sum::<usize>() > 200000
    {
        return Err("对话参数无效或上下文过长，请开启新对话".into());
    }
    let mut profile = state.0.store.lock().unwrap().profile(&profile_id)?;
    if let Some(directory) = project_dir {
        if directory.len() > 32768
            || directory.contains(['\0', '\r', '\n'])
            || !std::path::Path::new(&directory).is_absolute()
            || !std::path::Path::new(&directory).is_dir()
        {
            return Err("请选择有效的本机工作空间文件夹".into());
        }
        profile.project = directory;
    }
    let auth = Auth::required(platform_auth)?;
    let (cancel, mut receiver) = watch::channel(false);
    {
        let mut map = runs().lock().unwrap();
        if !map.is_empty() {
            return Err("请先结束当前对话请求".into());
        }
        map.insert(run_id.clone(), cancel);
    }
    let session_result = auth
        .request(
            reqwest::Method::POST,
            "/gateway/sessions",
            Some(&json!({"route_id":route_id})),
        )
        .await;
    let result = match session_result {
        Err(error) => Err(error),
        Ok(session) => {
            let token = session["token"].as_str().unwrap_or("");
            let route = &session["route"];
            let tool = route["tool"].as_str().unwrap_or("");
            emit(&on_event, "status", "已连接平台，正在生成回复…");
            let operation = async {
                if tool == "deepseek" {
                    deepseek(auth.base_url(), token, route, &messages, &on_event).await
                } else if ["codex", "claude"].contains(&tool) {
                    if !profile.is_local() {
                        return Err("内嵌 CLI 对话当前使用 Windows 本机环境，请切换到默认 Windows；远程 SSH 工具仍可在工具页使用".into());
                    }
                    if !std::path::Path::new(&profile.project).is_dir() {
                        return Err("当前工程目录不存在，请编辑工作环境".into());
                    }
                    cli(
                        tool,
                        &profile.project,
                        auth.base_url(),
                        token,
                        route["model"].as_str().unwrap_or(""),
                        route["max_output"].as_u64().unwrap_or(4096),
                        &messages,
                        &on_event,
                    )
                    .await
                } else {
                    Err("不支持的聊天工具".into())
                }
            };
            let value = tokio::select! {
                result = tokio::time::timeout(Duration::from_secs(900), operation) => result.unwrap_or_else(|_|Err("对话已超时，请检查服务器结算状态".into())),
                _ = receiver.changed() => Err("已停止生成；已发生的用量由服务器结算，异常请求可能需要对账".into()),
            };
            let _ = auth
                .remove("gateway/sessions", session["id"].as_str().unwrap_or(""))
                .await;
            value
        }
    };
    runs().lock().unwrap().remove(&run_id);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parse_both_cli_protocols_without_mixing_tool_output() {
        assert_eq!(
            cli_text(
                "codex",
                &json!({"type":"item.completed","item":{"type":"agent_message","text":"hello"}})
            ),
            Some((false, "hello".into()))
        );
        assert_eq!(
            cli_text(
                "codex",
                &json!({"type":"item.completed","item":{"type":"command_execution","text":"secret"}})
            ),
            None
        );
        assert_eq!(
            cli_text(
                "claude",
                &json!({"type":"stream_event","event":{"type":"content_block_delta","delta":{"text":"piece"}}})
            ),
            Some((true, "piece".into()))
        );
    }
    #[test]
    fn cli_failures_keep_the_reported_reason() {
        assert_eq!(
            cli_error(
                &json!({"type":"turn.failed","error":{"message":"unexpected status 400: {\"detail\":\"x\"}"}})
            ),
            Some("工具调用失败：unexpected status 400: {\"detail\":\"x\"}".into())
        );
        assert_eq!(
            cli_error(&json!({"type":"result","is_error":true,"result":"API Error: 402"})),
            Some("工具调用失败：API Error: 402".into())
        );
        assert!(cli_error(&json!({"type":"error"}))
            .unwrap()
            .contains("后台模型配置"));
        assert_eq!(cli_error(&json!({"type":"item.completed"})), None);
    }
}
