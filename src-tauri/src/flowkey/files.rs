use super::*;
use std::io::Read;
const LIMIT: u64 = 256 * 1024;

fn import(state: &FlowState, source: &std::path::Path) -> Result<Value, String> {
    let name = source
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or("文件名无效")?;
    let mut bytes = Vec::new();
    fs::File::open(source)
        .map_err(|_| "无法读取选择的文件")?
        .take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(err)?;
    if bytes.len() as u64 > LIMIT {
        return Err("附件超过 256 KiB，请选择较小的文本文件".into());
    }
    std::str::from_utf8(&bytes).map_err(|_| "目前仅支持 UTF-8 文本文件")?;
    let id = uuid::Uuid::new_v4().to_string();
    let directory = state.root.join("files").join(&id);
    fs::create_dir_all(&directory).map_err(err)?;
    atomic(&directory.join(name), &bytes)?;
    Ok(json!({"id":id,"name":name,"size":bytes.len()}))
}
pub(super) fn path(state: &FlowState, id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err("文件附件标识无效".into());
    }
    let directory = state.root.join("files").join(id);
    let mut entries = fs::read_dir(&directory).map_err(|_| "文件附件不存在，请重新添加")?;
    let path = entries
        .next()
        .ok_or("文件附件不存在，请重新添加")?
        .map_err(err)?
        .path();
    if entries.next().is_some() || !path.is_file() {
        return Err("文件附件无效".into());
    }
    fs::canonicalize(path).map_err(err)
}
#[tauri::command]
pub fn flow_file_import(state: tauri::State<'_, FlowState>, path: String) -> Result<Value, String> {
    import(&state, std::path::Path::new(&path))
}
pub(super) fn input(state: &FlowState, text: &str, files: &[String]) -> Result<String, String> {
    if files.is_empty() {
        return Ok(text.to_owned());
    }
    let paths = files
        .iter()
        .map(|id| path(state, id).map(|path| path.to_string_lossy().into_owned()))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(format!(
        "{}\n\n用户附加了以下本地文件，请按需使用文件读取工具查看：\n{}",
        text,
        serde_json::to_string(&paths).map_err(err)?
    ))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn imported_files_are_snapshots_and_only_paths_enter_the_prompt() {
        let state = super::super::tests::fixture();
        let source = state.root.join("示例.md");
        fs::write(&source, "unique-file-content").unwrap();
        let file = import(&state, &source).unwrap();
        let id = file["id"].as_str().unwrap();
        fs::write(&source, "changed").unwrap();
        assert_eq!(
            fs::read_to_string(path(&state, id).unwrap()).unwrap(),
            "unique-file-content"
        );
        assert_eq!(file["name"], "示例.md");
        let prompt = input(&state, "Review this", &[id.to_owned()]).unwrap();
        assert!(prompt.contains("示例.md") && !prompt.contains("unique-file-content"));
        assert!(path(&state, "../credential.json").is_err());
        assert!(path(&state, "missing").is_err());
        fs::write(&source, vec![b'a'; LIMIT as usize + 1]).unwrap();
        assert!(import(&state, &source).is_err());
        fs::write(&source, [0xff]).unwrap();
        assert!(import(&state, &source).is_err());
    }
}
