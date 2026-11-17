use super::*;
use std::io::Read;

fn library(state: &FlowState) -> PathBuf {
    state.root.join("skills")
}
fn target(state: &FlowState, id: &str) -> PathBuf {
    state.root.join("codex/skills").join(id)
}
fn skill_id(id: &str) -> bool {
    valid_id(id)
}
fn metadata(state: &FlowState) -> Result<Value, String> {
    let root = library(state);
    fs::create_dir_all(&root).map_err(err)?;
    let mut result = vec![];
    for entry in fs::read_dir(root).map_err(err)? {
        let entry = entry.map_err(err)?;
        if !entry.file_type().map_err(err)?.is_dir() {
            continue;
        }
        let id = entry.file_name().to_string_lossy().to_string();
        let content = fs::read_to_string(entry.path().join("SKILL.md")).unwrap_or_default();
        let source = fs::read_to_string(entry.path().join(".flowkey-source.json"))
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .unwrap_or(Value::Null);
        result.push(json!({"id":id,"description":content.chars().take(1800).collect::<String>(),"enabled":target(state,&id).is_dir(),"source":source}));
    }
    Ok(json!(result))
}
#[tauri::command]
pub fn flow_skills(state: tauri::State<'_, FlowState>) -> Result<Value, String> {
    metadata(&state)
}

fn unpack(
    state: &FlowState,
    bytes: Vec<u8>,
    prefix: Option<&str>,
    source: Value,
) -> Result<Value, String> {
    if bytes.len() > 32 * 1024 * 1024 {
        return Err("技能包超过 32 MiB".into());
    }
    let mut zip =
        zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|_| "无法读取 ZIP 技能包")?;
    if zip.len() > 5000 {
        return Err("技能包文件过多".into());
    }
    let mut all: Vec<(String, Vec<u8>)> = vec![];
    let mut total = 0u64;
    for index in 0..zip.len() {
        let file = zip.by_index(index).map_err(err)?;
        let name = file.name().replace('\\', "/");
        if file.enclosed_name().is_none()
            || name.split('/').any(|s| s == ".." || s.contains(':'))
            || file.unix_mode().is_some_and(|m| m & 0o170000 == 0o120000)
        {
            return Err("技能包包含不安全路径或符号链接".into());
        }
        if file.is_dir() {
            continue;
        }
        if let Some(prefix) = prefix {
            if !name.contains(&format!("/{prefix}/")) {
                continue;
            }
        }
        total = total.checked_add(file.size()).ok_or("技能包过大")?;
        if total > 32 * 1024 * 1024 {
            return Err("解压后的技能包超过 32 MiB".into());
        }
        let mut content = vec![];
        file.take(32 * 1024 * 1024 + 1)
            .read_to_end(&mut content)
            .map_err(err)?;
        all.push((name, content));
    }
    let roots: Vec<String> = all
        .iter()
        .filter(|(n, _)| n == "SKILL.md" || n.ends_with("/SKILL.md"))
        .map(|(n, _)| n.strip_suffix("SKILL.md").unwrap().into())
        .collect();
    if roots.is_empty() {
        return Err("技能包中未找到 SKILL.md".into());
    }
    let mut installed = vec![];
    for root in roots {
        let id = root
            .trim_end_matches('/')
            .rsplit('/')
            .next()
            .filter(|s| !s.is_empty())
            .unwrap_or("imported-skill");
        if !skill_id(id) {
            return Err("技能目录名称无效".into());
        }
        let dest = library(state).join(id);
        if dest.exists() {
            continue;
        }
        let staging = state
            .root
            .join("staging")
            .join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(&staging).map_err(err)?;
        for (name, bytes) in &all {
            if let Some(relative) = name.strip_prefix(&root) {
                if relative.is_empty() {
                    continue;
                }
                let path = staging.join(relative);
                fs::create_dir_all(path.parent().unwrap()).map_err(err)?;
                fs::write(path, bytes).map_err(err)?;
            }
        }
        fs::write(staging.join(".flowkey-source.json"), source.to_string()).map_err(err)?;
        fs::create_dir_all(library(state)).map_err(err)?;
        fs::rename(staging, dest).map_err(err)?;
        installed.push(id.to_string());
    }
    Ok(json!({"installed":installed,"skills":metadata(state)?}))
}

#[tauri::command]
pub async fn flow_skill_import(
    state: tauri::State<'_, FlowState>,
    path: String,
) -> Result<Value, String> {
    let _guard = state.mutation.lock().await;
    if active(&state) {
        return Err("请在任务结束后管理 Skills".into());
    }
    let file = fs::File::open(path).map_err(|_| "无法读取选择的 ZIP")?;
    let mut bytes = vec![];
    file.take(32 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(err)?;
    unpack(&state, bytes, None, json!({"type":"zip"}))
}

fn copy_tree(from: &std::path::Path, to: &std::path::Path) -> Result<(), String> {
    if fs::symlink_metadata(from)
        .map_err(err)?
        .file_type()
        .is_symlink()
        || fs::symlink_metadata(to).is_ok_and(|m| m.file_type().is_symlink())
    {
        return Err("技能目录包含链接，已保留原目录".into());
    }
    fs::create_dir_all(to).map_err(err)?;
    for entry in fs::read_dir(from).map_err(err)? {
        let entry = entry.map_err(err)?;
        let kind = entry.file_type().map_err(err)?;
        if kind.is_symlink() {
            return Err("技能目录包含符号链接，已停止部署".into());
        }
        if kind.is_dir() {
            copy_tree(&entry.path(), &to.join(entry.file_name()))?;
        } else {
            fs::copy(entry.path(), to.join(entry.file_name())).map_err(err)?;
        }
    }
    Ok(())
}

fn tree_digest(root: &std::path::Path) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    fn visit(
        path: &std::path::Path,
        root: &std::path::Path,
        hash: &mut Sha256,
    ) -> Result<(), String> {
        if fs::symlink_metadata(path)
            .map_err(err)?
            .file_type()
            .is_symlink()
        {
            return Err("技能目录包含链接，已保留".into());
        }
        let mut entries = fs::read_dir(path)
            .map_err(err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(err)?;
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            hash.update(
                entry
                    .path()
                    .strip_prefix(root)
                    .map_err(err)?
                    .to_string_lossy()
                    .as_bytes(),
            );
            if entry.file_type().map_err(err)?.is_dir() {
                visit(&entry.path(), root, hash)?;
            } else {
                hash.update(fs::read(entry.path()).map_err(err)?);
            }
        }
        Ok(())
    }
    let mut hash = Sha256::new();
    visit(root, root, &mut hash)?;
    Ok(format!("{:x}", hash.finalize()))
}

fn owned_path(root: &std::path::Path, id: &str) -> Result<PathBuf, String> {
    if !skill_id(id) {
        return Err("技能名称无效".into());
    }
    let path = root.join(id);
    if fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err("技能路径为链接，已保留".into());
    }
    let base = fs::canonicalize(root).map_err(err)?;
    let resolved = fs::canonicalize(&path).map_err(err)?;
    if !resolved.starts_with(base) {
        return Err("技能路径超出应用目录，已保留".into());
    }
    Ok(path)
}
#[tauri::command]
pub async fn flow_skill_toggle(
    state: tauri::State<'_, FlowState>,
    id: String,
    enabled: bool,
) -> Result<Value, String> {
    let _guard = state.mutation.lock().await;
    if !skill_id(&id) || active(&state) {
        return Err("技能无效或仍有任务正在执行".into());
    }
    let to = target(&state, &id);
    if enabled {
        if !library(&state).join(&id).join("SKILL.md").is_file() {
            return Err("技能不存在".into());
        }
        if !to.exists() {
            copy_tree(&library(&state).join(&id), &to)?;
        }
    } else if to.exists() {
        if !to.join(".flowkey-source.json").exists() {
            return Err("此目录不是 FlowKey 管理的技能，已保留".into());
        }
        if tree_digest(&to)? != tree_digest(&library(&state).join(&id))? {
            return Err("技能副本已被外部修改，已保留，请先备份并手动处理".into());
        }
        let checked = owned_path(&state.root.join("codex/skills"), &id)?;
        fs::remove_dir_all(checked).map_err(err)?;
    }
    metadata(&state)
}
#[tauri::command]
pub async fn flow_skill_remove(
    state: tauri::State<'_, FlowState>,
    id: String,
) -> Result<Value, String> {
    let _guard = state.mutation.lock().await;
    if !skill_id(&id) || active(&state) {
        return Err("技能无效或仍有任务正在执行".into());
    }
    if target(&state, &id).exists() {
        return Err("请先停用技能后再卸载".into());
    }
    let path = library(&state).join(&id);
    if path.is_dir() {
        let checked = owned_path(&library(&state), &id)?;
        fs::remove_dir_all(checked).map_err(err)?;
    }
    metadata(&state)
}
fn repository(repo: &str) -> Result<(), String> {
    let parts: Vec<_> = repo.split('/').collect();
    if parts.len() != 2
        || parts.iter().any(|p| {
            p.is_empty()
                || p.len() > 100
                || !p
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
        })
    {
        return Err("请填写 owner/repo 格式的公开仓库".into());
    }
    Ok(())
}
fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .no_proxy()
        .user_agent("FlowKey/1.0")
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(err)
}
#[tauri::command]
pub async fn flow_skill_discover(repo: String) -> Result<Value, String> {
    repository(&repo)?;
    let client = client()?;
    let info: Value = client
        .get(format!("https://api.github.com/repos/{repo}"))
        .send()
        .await
        .map_err(|_| "无法连接 GitHub，可使用 ZIP 导入")?
        .error_for_status()
        .map_err(|_| "仓库不可用或 GitHub 限流")?
        .json()
        .await
        .map_err(err)?;
    let branch = info["default_branch"].as_str().ok_or("仓库没有默认分支")?;
    let commit: Value = client
        .get(format!(
            "https://api.github.com/repos/{repo}/commits/{branch}"
        ))
        .send()
        .await
        .map_err(|_| "无法锁定技能版本")?
        .error_for_status()
        .map_err(|_| "无法读取技能版本")?
        .json()
        .await
        .map_err(err)?;
    let sha = commit["sha"].as_str().ok_or("仓库提交标识无效")?;
    let tree: Value = client
        .get(format!(
            "https://api.github.com/repos/{repo}/git/trees/{sha}?recursive=1"
        ))
        .send()
        .await
        .map_err(|_| "无法读取仓库")?
        .error_for_status()
        .map_err(|_| "读取仓库失败")?
        .json()
        .await
        .map_err(err)?;
    if tree["truncated"] == true {
        return Err("仓库目录过大，请下载具体技能 ZIP 后导入".into());
    }
    let paths: Vec<_> = tree["tree"]
        .as_array()
        .ok_or("仓库目录无效")?
        .iter()
        .filter_map(|v| v["path"].as_str())
        .filter(|p| p.ends_with("/SKILL.md"))
        .map(|p| p.trim_end_matches("/SKILL.md"))
        .collect();
    Ok(json!({"repo":repo,"sha":sha,"paths":paths}))
}
#[tauri::command]
pub async fn flow_skill_install(
    state: tauri::State<'_, FlowState>,
    repo: String,
    sha: String,
    path: String,
) -> Result<Value, String> {
    repository(&repo)?;
    if sha.len() != 40
        || !sha.bytes().all(|c| c.is_ascii_hexdigit())
        || path.is_empty()
        || path.contains("..")
        || path.contains('\\')
        || path.starts_with('/')
        || path.contains(':')
    {
        return Err("技能来源无效".into());
    }
    let _guard = state.mutation.lock().await;
    if active(&state) {
        return Err("请在任务结束后安装技能".into());
    }
    let mut response = client()?
        .get(format!("https://codeload.github.com/{repo}/zip/{sha}"))
        .send()
        .await
        .map_err(|_| "无法下载技能，可使用 ZIP 导入")?
        .error_for_status()
        .map_err(|_| "技能下载失败")?;
    let mut bytes = vec![];
    while let Some(chunk) = response.chunk().await.map_err(|_| "技能下载中断")? {
        bytes.extend_from_slice(&chunk);
        if bytes.len() > 32 * 1024 * 1024 {
            return Err("技能包超过 32 MiB，请导入单独技能 ZIP".into());
        }
    }
    unpack(
        &state,
        bytes,
        Some(&path),
        json!({"type":"github","repo":repo,"sha":sha,"path":path}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    fn archive(files: &[(&str, &str)]) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        for (name, content) in files {
            zip.start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(content.as_bytes()).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }
    #[test]
    fn skill_zip_import_preserves_files_and_skips_name_conflicts() {
        let state = super::super::tests::fixture();
        let bytes = archive(&[
            ("sample/SKILL.md", "# Sample"),
            ("sample/scripts/helper.py", "print('fixture')"),
        ]);
        let result = unpack(&state, bytes.clone(), None, json!({"type":"zip"})).unwrap();
        assert_eq!(result["installed"], json!(["sample"]));
        assert!(library(&state).join("sample/scripts/helper.py").is_file());
        let again = unpack(&state, bytes, None, json!({"type":"zip"})).unwrap();
        assert_eq!(again["installed"], json!([]));
    }
    #[test]
    fn skill_zip_rejects_parent_paths_and_missing_instructions() {
        let state = super::super::tests::fixture();
        assert!(unpack(
            &state,
            archive(&[("../escape/SKILL.md", "bad")]),
            None,
            Value::Null
        )
        .is_err());
        assert!(unpack(
            &state,
            archive(&[("sample/readme.txt", "no skill")]),
            None,
            Value::Null
        )
        .is_err());
    }
    #[test]
    fn external_skill_changes_are_detected_before_removal() {
        let state = super::super::tests::fixture();
        unpack(
            &state,
            archive(&[("sample/SKILL.md", "original")]),
            None,
            json!({"type":"zip"}),
        )
        .unwrap();
        copy_tree(&library(&state).join("sample"), &target(&state, "sample")).unwrap();
        assert_eq!(
            tree_digest(&library(&state).join("sample")).unwrap(),
            tree_digest(&target(&state, "sample")).unwrap()
        );
        fs::write(target(&state, "sample").join("SKILL.md"), "user changes").unwrap();
        assert_ne!(
            tree_digest(&library(&state).join("sample")).unwrap(),
            tree_digest(&target(&state, "sample")).unwrap()
        );
        assert!(owned_path(&library(&state), "../sample").is_err());
    }
}
