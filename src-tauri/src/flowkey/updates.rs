use super::*;

const RELEASES: &str = "https://gitee.com/luozhang52/flowkey-release/releases";
const API: &str = "https://gitee.com/api/v5/repos/luozhang52/flowkey-release/releases";

fn newest_release(values: &[Value]) -> Option<(semver::Version, &Value)> {
    values
        .iter()
        .filter(|value| value["draft"] != true && value["prerelease"] != true)
        .filter_map(|value| {
            let tag = value["tag_name"].as_str()?;
            let version = semver::Version::parse(tag.strip_prefix('v')?).ok()?;
            (version.pre.is_empty() && version.build.is_empty()).then_some((version, value))
        })
        .max_by(|a, b| a.0.cmp(&b.0))
}

#[tauri::command]
pub async fn flow_check_update() -> Result<Value, String> {
    let client = reqwest::Client::builder()
        .user_agent("FlowKey-update-check")
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(err)?;
    let mut releases = Vec::new();
    // Publishing an older maintenance release must not hide a newer version.
    for page in 1..=20 {
        let response = client
            .get(API)
            .query(&[("page", page), ("per_page", 100)])
            .send()
            .await
            .map_err(|_| "无法连接更新服务，请检查网络后重试")?;
        if response.status() == reqwest::StatusCode::NOT_FOUND {
            return Err("Gitee 更新仓库不可访问，请通过发布页查看或稍后重试".into());
        }
        if !response.status().is_success() {
            return Err("更新服务暂不可用或请求过于频繁，请稍后重试".into());
        }
        let values: Vec<Value> = response.json().await.map_err(|_| "更新信息无效")?;
        let done = values.len() < 100;
        releases.extend(values);
        if done {
            let (latest, value) = newest_release(&releases)
                .ok_or("尚无可用的正式版本，请稍后重试或打开发布页查看")?;
            let current = semver::Version::parse(env!("CARGO_PKG_VERSION")).map_err(err)?;
            return Ok(json!({
                "available": latest > current,
                "version": latest.to_string(),
                "notes": value["body"].as_str().unwrap_or("").chars().take(6000).collect::<String>()
            }));
        }
    }
    Err("发布记录过多，暂时无法确认最新版本，请打开发布页查看".into())
}

#[tauri::command]
pub fn flow_open_release(version: String) -> Result<(), String> {
    let version = semver::Version::parse(&version).map_err(|_| "版本号无效")?;
    crate::browser::open(&format!("{RELEASES}/tag/v{version}"))
}

#[tauri::command]
pub fn flow_open_latest_release() -> Result<(), String> {
    crate::browser::open(RELEASES)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selects_highest_stable_version_independent_of_publish_order() {
        let values = vec![
            json!({"tag_name":"v1.0.2"}),
            json!({"tag_name":"v2.0.0-rc.1"}),
            json!({"tag_name":"v9.0.0","draft":true}),
            json!({"tag_name":"v8.0.0","prerelease":true}),
            json!({"tag_name":"v1.10.0","body":"更新说明"}),
            json!({"tag_name":"v1.9.0"}),
            json!({"tag_name":"invalid"}),
        ];
        let (version, value) = newest_release(&values).unwrap();
        assert_eq!(version.to_string(), "1.10.0");
        assert_eq!(value["body"], "更新说明");
    }

    #[test]
    fn empty_or_invalid_releases_are_not_reported_as_up_to_date() {
        assert!(newest_release(&[]).is_none());
        assert!(newest_release(&[
            json!({"tag_name":"v2.0.0-beta.1"}),
            json!({"name":"missing tag"}),
            json!({"tag_name":"v1.0.0+build.1"}),
        ])
        .is_none());
    }
}
