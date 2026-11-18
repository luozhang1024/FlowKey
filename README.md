# FlowKey

FlowKey 是 Windows 本机 AI 工作助手：使用卡密连接固定 API，由安装包内置的原生 Codex 读取所选文件夹、修改文件和执行命令。客户无需安装 Node.js。

## 功能

- 聊天与历史记录、多模型和推理强度选择、操作权限控制。
- 输入框“+”添加文本或图片；支持粘贴图片、预览、移除及纯图片发送。
- 设置中管理提示词、Skills、主题和不含金额的用量统计。
- 设置提供正式版更新检查和 GitHub 发布页下载入口。

## 安装

当前打包版本 **1.0.1**。安装包位于 `dist/flowkey/v1.0.1/`，无需经过旧产品的许可协议页面。原有 1.0.0 发布保持不变；重新打包不会覆盖历史标签。

[GitHub Releases](https://github.com/luozhang1024/FlowKey/releases) 为私有发布页，需要相应访问权限。客户端不保存 GitHub 令牌；私有更新请在设置中打开发布页并登录。安装新版保留 `%LOCALAPPDATA%/FlowKey` 中的聊天、附件及 DPAPI 凭据。图片能力取决于所选模型与服务。

## 开发

```powershell
npm ci
python scripts/prepare-flowkey-runtime.py --source <official-native-vendor-directory>
npm run tauri dev
npm test
npm run test:ui
npm run test:flowkey
cargo test --manifest-path src-tauri/Cargo.toml --locked --lib
```

构建机需要 Node.js、Rust、Visual Studio C++ 工具及 Python 3；Python 测试仅使用标准库，无需运行后台服务。`npm run dev` 仅预览网页。提交并验证源码后运行 `npm run desktop:build`，再以 `npm run test:desktop` 验收原生程序。

## 目录

- `src/flowkey/`：聊天和设置界面。
- `src-tauri/src/flowkey/`：运行组件、会话、图片、Skills、更新。
- `src-tauri/src/platform.rs`、`secrets.rs`、`browser.rs`：文件原子写入、进程管理、DPAPI、浏览器工具。
- `scripts/`：FlowKey 构建和验收。
- `storefront/`：独立的 FlowKey 卡密店铺测试项目，不是客户端依赖，不随安装包提供。
- `docs/`：当前设计、构建规范和组件许可。

旧后台、钱包、账号网站、SSH、远程修复、旧界面、Python 工作台及旧打包入口已移除。本机历史数据库不随清理删除。

[架构](docs/flowkey-architecture-and-implementation.md) · [发布规范](docs/flowkey-release.md) · [第三方声明](THIRD_PARTY_NOTICES.md) · [版权](LICENSE) · [English](README.en.md)
