//! Older native runtimes retain image results in rollout history without emitting UI items.
use super::*;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};

pub(super) struct ImageTail {
    path: PathBuf,
    offset: u64,
    pending: Vec<u8>,
}

impl ImageTail {
    pub fn new(path: PathBuf) -> Self {
        let offset = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        Self {
            path,
            offset,
            pending: vec![],
        }
    }

    pub fn poll(&mut self, state: &FlowState, cwd: &std::path::Path) -> Vec<Value> {
        let Ok(mut file) = fs::File::open(&self.path) else {
            return vec![];
        };
        if file.seek(SeekFrom::Start(self.offset)).is_err() {
            return vec![];
        }
        let mut bytes = vec![];
        if file.take(32 * 1024 * 1024).read_to_end(&mut bytes).is_err() {
            return vec![];
        }
        self.offset += bytes.len() as u64;
        self.pending.extend(bytes);
        let mut events = vec![];
        let mut consumed = 0;
        for (index, byte) in self.pending.iter().enumerate() {
            if *byte != b'\n' {
                continue;
            }
            if let Ok(event) = serde_json::from_slice::<Value>(&self.pending[consumed..index]) {
                if event["type"] == "response_item"
                    && event["payload"]["type"] == "image_generation_call"
                {
                    events.push(image_event(state, &event["payload"], cwd));
                }
            }
            consumed = index + 1;
        }
        self.pending.drain(..consumed);
        if self.pending.len() > 16 * 1024 * 1024 {
            self.pending.clear();
        }
        events
    }
}

pub(super) fn image_event(state: &FlowState, item: &Value, cwd: &std::path::Path) -> Value {
    if matches!(
        item["status"].as_str(),
        Some("in_progress" | "generating" | "running")
    ) {
        return json!({"kind":"image","image":{"id":item["id"],"status":"running"}});
    }
    let mut image = json!({"id":item["id"],"status":"completed"});
    match images::generated(state, item, cwd) {
        Ok(id) => image["imageId"] = json!(id),
        Err(error) => {
            image["status"] = json!("failed");
            image["error"] = json!(error);
        }
    }
    json!({"kind":"image","image":image})
}

fn find_rollout(directory: &std::path::Path, thread: &str, depth: usize) -> Option<PathBuf> {
    if depth == 0 {
        return None;
    }
    for entry in fs::read_dir(directory).ok()?.flatten() {
        let path = entry.path();
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_dir() {
            if let Some(path) = find_rollout(&path, thread, depth - 1) {
                return Some(path);
            }
        } else if kind.is_file()
            && path
                .file_name()?
                .to_str()?
                .ends_with(&format!("-{thread}.jsonl"))
        {
            return Some(path);
        }
    }
    None
}

pub(super) fn hydrate(state: &FlowState, conversation: &mut Value) -> Result<(), String> {
    let thread = conversation["threadId"]
        .as_str()
        .filter(|id| valid_id(id))
        .ok_or("无会话记录")?;
    let path = find_rollout(&state.root.join("codex/sessions"), thread, 5).ok_or("无会话文件")?;
    let cwd = conversation["cwd"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| state.root.join("workspace"));
    let messages = conversation["messages"].as_array_mut().ok_or("无消息")?;
    let mut timestamp = None;
    for line in BufReader::new(fs::File::open(path).map_err(err)?).lines() {
        let line = line.map_err(err)?;
        let Ok(event) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if event["type"] == "turn_context" {
            timestamp = event["timestamp"]
                .as_str()
                .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
                .map(|t| t.timestamp_millis());
        }
        if event["type"] != "response_item" || event["payload"]["type"] != "image_generation_call" {
            continue;
        }
        let Some(time) = timestamp else {
            continue;
        };
        let Some(message) = messages.iter_mut().find(|message| {
            message["role"] == "assistant"
                && message["startedAt"]
                    .as_i64()
                    .is_some_and(|start| start <= time + 5000)
                && message["finishedAt"]
                    .as_i64()
                    .is_some_and(|end| time <= end)
                && message["startedAt"]
                    .as_i64()
                    .is_some_and(|start| time >= start - 5000)
        }) else {
            continue;
        };
        if !message["generatedImages"].is_array() {
            message["generatedImages"] = json!([]);
        }
        let images = message["generatedImages"].as_array_mut().unwrap();
        let existing = images
            .iter()
            .position(|image| image["id"] == event["payload"]["id"]);
        if existing.is_some_and(|index| images[index]["imageId"].is_string()) {
            continue;
        }
        let recovered = image_event(state, &event["payload"], &cwd)["image"].clone();
        if let Some(index) = existing {
            images[index] = recovered;
        } else {
            images.push(recovered);
        }
    }
    conversation["imageHistoryRecovered"] = json!(true);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;
    fn image(id: &str) -> Value {
        json!({"type":"response_item","payload":{"type":"image_generation_call","id":id,"status":"completed","result":base64::engine::general_purpose::STANDARD.encode(b"\x89PNG\r\n\x1a\nfixture")}})
    }

    #[test]
    fn in_progress_images_are_not_reported_as_failures() {
        let state = super::super::tests::fixture();
        let event = image_event(
            &state,
            &json!({"id":"pending","status":"in_progress","result":""}),
            &state.root,
        );
        assert_eq!(event["image"]["status"], "running");
        assert!(event["image"]["error"].is_null());
        let event = image_event(&state, &image("pending")["payload"], &state.root);
        assert_eq!(event["image"]["status"], "completed");
        assert!(event["image"]["imageId"].is_string());
    }

    #[test]
    fn tail_handles_partial_lines_and_ignores_earlier_turns() {
        let state = super::super::tests::fixture();
        let path = state.root.join("rollout.jsonl");
        fs::write(&path, format!("{}\n", image("old"))).unwrap();
        let mut tail = ImageTail::new(path.clone());
        let encoded = format!("{}\n", image("new"));
        use std::io::Write;
        let mut file = fs::OpenOptions::new().append(true).open(&path).unwrap();
        file.write_all(&encoded.as_bytes()[..20]).unwrap();
        assert!(tail.poll(&state, &state.root).is_empty());
        file.write_all(&encoded.as_bytes()[20..]).unwrap();
        let events = tail.poll(&state, &state.root);
        assert_eq!(events.len(), 1);
        assert_eq!(events[0]["image"]["id"], "new");
        assert_eq!(events[0]["image"]["status"], "completed");
        assert!(tail.poll(&state, &state.root).is_empty());
    }

    #[test]
    fn restores_image_only_results_to_their_original_messages_without_duplicates() {
        let state = super::super::tests::fixture();
        let directory = state.root.join("codex/sessions/2026/11/23");
        fs::create_dir_all(&directory).unwrap();
        let first = chrono::DateTime::parse_from_rfc3339("2026-11-23T09:00:00Z")
            .unwrap()
            .timestamp_millis();
        let second = first + 120_000;
        fs::write(
            directory.join("rollout-2026-11-23-fixture-thread.jsonl"),
            format!(
                "{}\n{}\n{}\n{}\n",
                json!({"type":"turn_context","timestamp":"2026-11-23T09:00:00Z"}),
                image("first-image"),
                json!({"type":"turn_context","timestamp":"2026-11-23T09:02:00Z"}),
                image("second-image")
            ),
        )
        .unwrap();
        let mut conversation = json!({"threadId":"fixture-thread","messages":[
            {"role":"assistant","content":"已生成。","startedAt":first-100,"finishedAt":first+60_000,
             "generatedImages":[{"id":"first-image","status":"failed","error":"interrupted"}]},
            {"role":"assistant","content":"已生成。","startedAt":second-100,"finishedAt":second+60_000}
        ]});
        hydrate(&state, &mut conversation).unwrap();
        assert_eq!(
            conversation["messages"][0]["generatedImages"][0]["id"],
            "first-image"
        );
        assert_eq!(
            conversation["messages"][1]["generatedImages"][0]["id"],
            "second-image"
        );
        let before = conversation.clone();
        hydrate(&state, &mut conversation).unwrap();
        assert_eq!(conversation, before);
    }
}
