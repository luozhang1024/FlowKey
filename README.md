# FlowKey

FlowKey 是 Windows 本机 AI 工作助手：使用卡密连接固定 API，由安装包内置的原生 Codex 读取所选文件夹、修改文件和执行命令。客户无需安装 Node.js。

## v1.0.0

- 聊天、历史记录、多模型和推理强度选择、操作权限控制。
- 输入框“+”只添加文件；支持粘贴图片、预览、移除和纯图片发送（最多 4 张，每张 10 MiB）。
- 在设置中管理并应用提示词、安装和启用 Skills、查看不含金额的用量统计。
- 设置 → 通用与关于：检查正式版更新，打开 GitHub 发布页下载新版安装包。

安装包与校验文件见 [Releases](https://github.com/luozhang1024/FlowKey/releases)。当前仓库私有，下载需具备仓库访问权限；客户端不保存 GitHub 令牌，私有仓库更新请使用“打开 GitHub 发布页”并登录查看。安装新版后保留本机数据。

卡密由 Rust 处理并由 Windows DPAPI 保护；聊天、附件与配置独立保存在 `%LOCALAPPDATA%/FlowKey`，不自动迁移旧产品数据。图片理解能力取决于所选模型和 API 服务。

## 开发与验证

```powershell
npm ci
# 构建机先准备官方原生 Codex 0.152.1 离线资源
python scripts/prepare-flowkey-runtime.py --source <official-native-vendor-directory>
npm run tauri dev
npm test
npm run test:flowkey:ui
cargo test --manifest-path src-tauri/Cargo.toml --locked --lib
```

构建机需要 Rust、Visual Studio C++ 工具和 Node.js。`npm run dev` 仅预览网页；完整功能需启动 Tauri。源码验证并提交后运行 `npm run desktop:build`，产物位于 `dist/flowkey/v1.0.0/`，不提交二进制到 Git。发布步骤见 [发布规范](docs/flowkey-release.md)。

[架构与实施](docs/flowkey-architecture-and-implementation.md) · [第三方声明](THIRD_PARTY_NOTICES.md) · [商业许可](LICENSE) · [旧版历史说明](docs/legacy-enterprise-readme.md) · [English](README.en.md)

旧模块和迁移资料保留；过期版本自动生成的验收 JSON 报告已清理，历史仍可从 Git 查询。
