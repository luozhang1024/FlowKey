# FlowKey 架构与实现

2026-11-18 · 当前打包版本 1.0.1

FlowKey 是独立的 Windows 本机 AI 助手。React + TypeScript 实现聊天/设置，Tauri 2 + Rust 管理本机数据、凭据、文件与任务；通过内置 Codex 0.152.1 app-server 调用固定 Responses API。

```mermaid
flowchart LR
  UI[聊天与设置] --> IPC[Tauri IPC]
  IPC --> DB[本机 SQLite / 附件 / DPAPI]
  IPC --> RUN[Codex app-server]
  RUN --> API[固定模型 API]
  RUN --> FS[所选工作文件夹]
  IPC --> LIB[提示词与 Skills]
  IPC --> UPDATE[GitHub 更新检查与发布页]
```

## 初始化与凭据

运行组件从安装包离线部署到 `%LOCALAPPDATA%/FlowKey/runtime/0.152.1`，逐文件核对 SHA-256 后检测版本，不依赖客户安装 Node.js。卡密由 Rust 解码，经 `https://aicodelink.top/v1/models` 验证后以 DPAPI 密文保存。API Key 不进入前端或源码，仅作为受管子进程环境变量。应用私有 Codex 配置不写入用户全局配置。

## 聊天与权限

左侧管理历史、搜索和新建，顶部选择工作文件夹。输入框“+”只添加文件；支持 UTF-8 文本（256 KiB）和图片粘贴（最多 4 张、每张 10 MiB）。附件独立存储，消息仅持久化附件标识。模型与五档推理强度在输入区选择；图片能力受模型/服务支持情况限制。

任务通过 app-server 维持 thread，多轮恢复；支持停止、执行活动、文件差异和操作批准。权限模式为请求批准、工作目录内自动批准及完全访问；完全访问需用户确认且不跨应用运行保存。详情见 [输入控件](flowkey-composer-controls.md)。

## 设置与数据

设置包括不含金额的使用统计、卡密兑换、提示词管理、Skill 市场及通用与关于。提示词可设为新对话指令并导入/导出 JSON。Skills 支持 GitHub 发现、固定 SHA 安装、本机 ZIP、启停与卸载。软件更新查询固定仓库稳定版，私有仓库需在浏览器登录下载，不内置 GitHub 令牌或静默更新。

聊天和用量保存在 SQLite；图片、Skills 和配置位于同一应用数据目录。原子替换避免部分文件写入；Windows Job Object 约束任务子进程生命周期。

## 项目边界

客户端无独立服务端、账号钱包、板卡、SSH、远程修复或旧工作台依赖。这些源码、历史前端、Python GUI、测试、脚本和素材已在 1.0.1 清理。原先被 FlowKey 复用的文件写入与进程管理工具收敛到 `platform.rs`；Rust crate 为 `flowkey_lib`。

`storefront/` 为独立 FlowKey 卡密店铺测试项目，与客户端隔离，不是旧服务端，不捆绑到安装包。本机旧数据库仅备份保留，不打入源码或安装包。

## 构建与验证

详见 [实现与验收](flowkey-implementation-status.md) 与 [发布规范](flowkey-release.md)。WebView2 缺失时微软 bootstrapper 仍需要网络；离线准备 Codex 不等于整个安装与模型调用完全离线。真实 API 验收需要有效卡密，本地回环不能替代生产模型验证。
