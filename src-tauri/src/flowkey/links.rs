//! Open result links only after an explicit click; never interpret paths as commands.
use super::{err, FlowState};
use std::path::{Path, PathBuf};

fn without_location(target: &str) -> &str {
    let target = target.split_once("#L").map_or(target, |(path, line)| {
        if !line.is_empty() && line.chars().all(|c| c.is_ascii_digit() || c == '-') {
            path
        } else {
            target
        }
    });
    let mut path = target;
    for _ in 0..2 {
        if let Some((prefix, line)) = path.rsplit_once(':') {
            if !line.is_empty() && line.bytes().all(|c| c.is_ascii_digit()) {
                path = prefix;
            }
        }
    }
    path
}

pub(super) fn local_path(target: &str, cwd: &Path) -> Result<PathBuf, String> {
    if target.contains('\0') || target.trim().is_empty() {
        return Err("文件地址无效".into());
    }
    let path = if target.to_ascii_lowercase().starts_with("file:") {
        let url = url::Url::parse(target).map_err(err)?;
        if url.host_str().is_some_and(|host| host != "localhost") {
            return Err("不支持打开网络文件地址".into());
        }
        url.to_file_path().map_err(|_| "文件地址无效")?
    } else {
        let target = without_location(target);
        // Codex sometimes writes Windows Markdown destinations as /D:/folder/file.
        let target = if target.starts_with('/') && target.as_bytes().get(2) == Some(&b':') {
            &target[1..]
        } else {
            target
        };
        PathBuf::from(target)
    };
    let text = path.to_string_lossy();
    if text.starts_with("\\\\") || text.starts_with("//") {
        return Err("不支持打开网络文件地址".into());
    }
    if !cwd.is_absolute() && !path.is_absolute() {
        return Err("请选择有效的工作文件夹".into());
    }
    let path = if path.is_absolute() {
        path
    } else {
        cwd.join(path)
    };
    std::fs::canonicalize(path).map_err(|e| format!("文件不存在或无法访问：{e}"))
}

#[tauri::command]
pub(super) async fn flow_open_result(
    state: tauri::State<'_, FlowState>,
    target: String,
    cwd: Option<String>,
    action: Option<String>,
) -> Result<(), String> {
    if target.starts_with("https://") || target.starts_with("http://") {
        return crate::browser::open(&target);
    }
    let cwd = cwd
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| state.root.join("workspace"));
    let path = local_path(&target, &cwd)?;
    if action.as_deref() == Some("reveal") {
        return reveal_local(&path);
    }
    open_local(&path)
}

#[tauri::command]
pub(super) fn flow_result_path(
    state: tauri::State<'_, FlowState>,
    target: String,
    cwd: Option<String>,
) -> Result<String, String> {
    let cwd = cwd
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| state.root.join("workspace"));
    let path = local_path(&target, &cwd)?;
    let display = path.to_string_lossy();
    Ok(display
        .strip_prefix("\\\\?\\")
        .unwrap_or(&display)
        .to_owned())
}

fn reveal_local(path: &Path) -> Result<(), String> {
    #[cfg(windows)]
    {
        let display = path.to_string_lossy();
        let display = display.strip_prefix("\\\\?\\").unwrap_or(&display);
        std::process::Command::new("explorer.exe")
            .arg(if path.is_dir() {
                display.to_owned()
            } else {
                format!("/select,{display}")
            })
            .spawn()
            .map_err(err)?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Err("当前版本仅支持 Windows".into())
    }
}

fn open_local(path: &Path) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        // Shell associations expect ordinary DOS paths, not canonicalize's \\?\ prefix.
        let display = path.to_string_lossy();
        let shell_path = Path::new(display.strip_prefix("\\\\?\\").unwrap_or(&display));
        // Documents open in their associated app. Other files are selected in Explorer
        // so a generated script, executable or shortcut is never executed by a link.
        let extension = path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !path.is_dir()
            && ![
                "html", "htm", "pdf", "txt", "md", "json", "csv", "tsv", "xml", "log", "png",
                "jpg", "jpeg", "gif", "webp", "bmp", "svg", "ico", "docx", "xlsx", "pptx", "odt",
                "ods", "odp", "mp3", "mp4", "wav", "webm",
            ]
            .contains(&extension.as_str())
        {
            std::process::Command::new("explorer.exe")
                .arg(format!("/select,{}", shell_path.display()))
                .spawn()
                .map_err(err)?;
            return Ok(());
        }
        let verb: Vec<u16> = "open\0".encode_utf16().collect();
        let target: Vec<u16> = shell_path
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect();
        let result = unsafe {
            windows_sys::Win32::UI::Shell::ShellExecuteW(
                std::ptr::null_mut(),
                verb.as_ptr(),
                target.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1,
            )
        };
        if result as isize <= 32 {
            return Err("无法打开文件，请检查系统默认应用设置".into());
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Err("当前版本仅支持 Windows".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_codex_line_locations_without_removing_drive() {
        assert_eq!(
            without_location("D:\\Test\\index.html:1"),
            "D:\\Test\\index.html"
        );
        assert_eq!(without_location("D:/Test/main.rs:12:3"), "D:/Test/main.rs");
        assert_eq!(
            without_location("src/main.rs#L12-L20"),
            "src/main.rs#L12-L20"
        );
        assert_eq!(without_location("src/main.rs#L12"), "src/main.rs");
    }

    #[test]
    fn resolves_relative_files_and_rejects_invalid_targets() {
        let cwd = std::env::current_dir().unwrap();
        assert_eq!(
            local_path("Cargo.toml:1", &cwd).unwrap(),
            std::fs::canonicalize(cwd.join("Cargo.toml")).unwrap()
        );
        for target in [
            "",
            "bad\0path",
            "missing-file.html",
            "\\\\server\\share\\file.html",
            "file://server/share/file.html",
            "javascript:alert(1)",
        ] {
            assert!(local_path(target, &cwd).is_err(), "{target}");
        }
    }
}
