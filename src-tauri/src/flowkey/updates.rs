use super::*;
const REPO: &str = "https://github.com/luozhang1024/FlowKey/releases/tag/";

#[tauri::command]
pub async fn flow_check_update() -> Result<Value, String> {
    let response = reqwest::Client::builder()
        .user_agent("FlowKey-update-check")
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(err)?
        .get("https://api.github.com/repos/luozhang1024/FlowKey/releases/latest")
        .send()
        .await
        .map_err(|_| "无法连接更新服务，请检查网络后重试")?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Err(
            "更新源尚不可访问或尚无正式版；私有仓库需要在浏览器登录 GitHub 后查看发布页".into(),
        );
    }
    if !response.status().is_success() {
        return Err("更新服务暂不可用或请求过于频繁，请稍后重试".into());
    }
    let value: Value = response.json().await.map_err(|_| "更新信息无效")?;
    let tag = value["tag_name"].as_str().ok_or("版本号无效")?;
    let latest = semver::Version::parse(tag.trim_start_matches('v')).map_err(|_| "版本号无效")?;
    let current = semver::Version::parse(env!("CARGO_PKG_VERSION")).map_err(err)?;
    if value["draft"] == true || value["prerelease"] == true || !latest.pre.is_empty() {
        return Err("更新源未返回正式版".into());
    }
    Ok(
        json!({"available":latest > current,"version":latest.to_string(),"notes":value["body"].as_str().unwrap_or("").chars().take(6000).collect::<String>()}),
    )
}
#[tauri::command]
pub fn flow_open_release(version: String) -> Result<(), String> {
    let version = semver::Version::parse(&version).map_err(|_| "版本号无效")?;
    crate::browser::open(&format!("{REPO}v{version}"))
}

#[tauri::command]
pub fn flow_open_latest_release() -> Result<(), String> {
    crate::browser::open("https://github.com/luozhang1024/FlowKey/releases/latest")
}
