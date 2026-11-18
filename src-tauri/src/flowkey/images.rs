use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use std::io::Read;

const LIMIT: usize = 10 * 1024 * 1024;
fn mime(bytes: &[u8]) -> Result<&'static str, String> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Ok("image/png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Ok("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Ok("image/gif")
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Ok("image/webp")
    } else {
        Err("请选择 PNG、JPEG、GIF 或 WebP 图片".into())
    }
}
fn store(state: &FlowState, bytes: &[u8]) -> Result<String, String> {
    if bytes.is_empty() || bytes.len() > LIMIT {
        return Err("单张图片不能超过 10 MiB".into());
    }
    mime(bytes)?;
    let id = uuid::Uuid::new_v4().to_string();
    fs::create_dir_all(state.root.join("images")).map_err(err)?;
    atomic(&state.root.join("images").join(&id), bytes)?;
    Ok(id)
}
pub(super) fn path(state: &FlowState, id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err("图片标识无效".into());
    }
    let path = state.root.join("images").join(id);
    if !path.is_file() {
        return Err("图片附件不存在，请重新添加".into());
    }
    Ok(path)
}
#[tauri::command]
pub fn flow_image_import(
    state: tauri::State<'_, FlowState>,
    path: String,
) -> Result<String, String> {
    let mut bytes = vec![];
    fs::File::open(path)
        .map_err(err)?
        .take((LIMIT + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(err)?;
    store(&state, &bytes)
}
#[tauri::command]
pub fn flow_image_paste(
    state: tauri::State<'_, FlowState>,
    data: String,
) -> Result<String, String> {
    if data.len() > (LIMIT * 4 / 3 + 1024) {
        return Err("图片过大".into());
    }
    let (header, encoded) = data.split_once(',').ok_or("图片数据无效")?;
    if !header.starts_with("data:image/") || !header.ends_with(";base64") {
        return Err("图片数据无效".into());
    }
    store(
        &state,
        &STANDARD.decode(encoded).map_err(|_| "图片编码无效")?,
    )
}
#[tauri::command]
pub fn flow_image_read(state: tauri::State<'_, FlowState>, id: String) -> Result<String, String> {
    let bytes = fs::read(path(&state, &id)?).map_err(err)?;
    Ok(format!(
        "data:{};base64,{}",
        mime(&bytes)?,
        STANDARD.encode(&bytes)
    ))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_unknown_types_oversize_and_traversal() {
        let state = super::super::tests::fixture();
        assert!(store(&state, b"not an image").is_err());
        assert!(store(&state, &vec![0; LIMIT + 1]).is_err());
        assert!(path(&state, "../credential.json").is_err());
        let id = store(&state, b"\x89PNG\r\n\x1a\nfixture").unwrap();
        assert!(path(&state, &id).unwrap().is_file());
    }
}
