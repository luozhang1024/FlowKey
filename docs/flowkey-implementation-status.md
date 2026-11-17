# FlowKey 首版实现与验证

2026-11-17 · `3.0.0-alpha.1`

## 已实现

- FlowKey 独立名称、应用标识 `com.flowkey.desktop`、原创图标和全新聊天布局；主入口不再加载旧工作环境、账号、钱包或后台。
- 安装包提供固定版本 `0.152.1` 原生 Codex 及辅助程序。初始化在本地校验 SHA-256、部署组件并检查版本，不运行全局 npm，不需要 Node.js 或客户访问 GitHub。
- `augenstern-` + Atbash 卡密解码，固定连接 `https://aicodelink.top/v1`，读取可用模型后保存 DPAPI 密文。Codex provider 配置引用环境变量，明文 API Key 仅注入其子进程。
- 聊天流式回复、Markdown 基础渲染、会话 SQLite 持久化、搜索、重命名、删除、多轮原生 thread 恢复、模型选择、工作文件夹、UTF-8 文本附件和停止任务。
- 双向 app-server 适配，命令和文件修改授权、执行活动、改动差异。不支持的交互显式拒绝，不自动开放全部权限。
- 无金额本机统计，记录任务、输入、输出、缓存读取 Token 和不完整用量；提示词管理与 JSON 导入导出；GitHub Skills 发现、锁定提交安装、ZIP 导入、启停和卸载。
- 浅色/深色设置、组件检查与修复。数据位于 `%LOCALAPPDATA%/FlowKey`，不写入原有用户 Codex 配置。

## 验证方式

```text
npm run build
npm test
node scripts/verify-flowkey.mjs
python scripts/verify-flowkey-engine.py
cargo test --manifest-path src-tauri/Cargo.toml flowkey:: --lib
```

浏览器验收使用模拟 IPC，验证实际页面和状态；真实运行层测试使用本机原生 Codex 和回环模型服务，无真实上游消费。真实测试覆盖双向握手、多轮回复、用量、权限接受/拒绝、指定目录写文件、适配层 thread 恢复和任务取消。两类验证不能替代实际站点兼容验收。

已通过 47 项现有前端测试、8 项 FlowKey 原生测试及专用页面验收。`scripts/smoke-flowkey.mjs` 还通过真实发布版 EXE + WebView2 验证离线初始化、卡密格式拒绝、私有配置、真实 Codex 流式回复和用量设置页。所有凭据与模型服务均为隔离测试数据。用量按原生 thread 累计值的任务增量计算，覆盖同一任务多次工具调用和恢复后续轮次，避免漏记或重复累计。

`aicodelink.top/v1/models` 当前直连可达，无凭据返回 HTTP 401。本次尚未取得该站点的有效测试卡密，未宣称真实站点的全部模型可用；列表里的模型能否支持 Codex Responses 和工具调用，以实际测试为准。

## 打包

构建机先从官方 npm 原生分发准备固定版本（不使用客户的 Node.js）：

```text
python scripts/prepare-flowkey-runtime.py --source <官方 native vendor/x86_64-pc-windows-msvc 目录>
npm run desktop:build
```

资源约 393 MB 未压缩，安装器会压缩。安装包大于原版是因为携带 Codex 和辅助组件，避免首次启动下载失败。WebView2 仍沿用微软安装检测；现代 Windows 通常自带，缺失时微软 bootstrapper 需要网络，不能宣称安装器完全脱离网络。正式离线分发可另外捆绑已核验签名的 WebView2 离线安装器。

Codex 的 Apache-2.0、NOTICE、ripgrep MIT 声明随包保存；二进制资源、构建产物和个人卡密不入库。

## 保留与后续

旧后台及未提交的旧页面、代理节点改动均保留，不部署到板卡，不擅自合并到本次提交。当前 Git 仓库的旧后台源码仍可用于迁移参考，但 FlowKey 不调用它。

首版限制：Windows x64；同一时间一个任务；文本附件最大 256 KiB；ZIP 解压总量 32 MiB；本机统计不代表站点完整账单；暂不提供多模态、自动升级、在线账户、支付和剩余额度查询。技能市场访问 GitHub 仍可能受网络限制，可用 ZIP 导入；Codex 初始化不依赖此市场。
