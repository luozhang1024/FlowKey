# FlowKey 实现与验收

当前打包版本 1.0.1，2026-11-18。

运行层仅编译 FlowKey、原生平台工具、DPAPI 和浏览器打开模块；前端仅构建聊天/设置。旧服务端和 Python 工作台均已删除，测试模型服务及测试 DPAPI 凭据均只需 Python 标准库。

## 验证命令

```text
npm test
npm run build
npm run format:check
npm run test:ui
npm run test:flowkey
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --lib -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --locked --lib
```

浏览器验收使用模拟 IPC，覆盖激活、聊天、图片、历史、统计、提示词、Skills、主题和更新异常。原生引擎验收使用真实 Codex 与回环模型服务，覆盖会话恢复、图片进入 Responses 请求、操作批准和取消、任务增量用量。单测只覆盖当前产品，不再运行已删除模块的历史用例。

打包后运行 `npm run test:desktop`，用真实 EXE 和 WebView2 在隔离目录验收离线初始化、无效卡密拒绝、DPAPI 测试凭据、图片预览/移除、聊天与统计。安装器验证须确认生成的 NSIS 配置不含许可页面/旧品牌，并确认安装包资源不含旧模块。

所有测试数据写到忽略的 build/，不读取或覆盖客户卡密。生产 API 兼容性与实际卡密仍需单独验收；更新仅下载后手动安装。
