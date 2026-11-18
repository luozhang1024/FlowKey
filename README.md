# FlowKey

私有项目仓库：https://github.com/luozhang1024/FlowKey 。本机开发目录统一为 `D:\Tools\FlowKey`；旧仓库名称及历史产品说明仅用于来源追溯。

FlowKey 是 Windows 本机 AI 工作助手：ChatGPT 风格聊天界面，使用卡密配置服务，由内置 Codex 读取文件、修改文件和执行经用户确认的命令。运行组件随安装包离线提供，客户无需安装 Node.js 或配置 API。

当前开发版 `3.0.0-alpha.1` 支持历史会话、多模型选择、本机文件夹、使用统计（无金额）、提示词管理、Skill 市场及浅色/深色主题。主程序不再依赖旧平台账号、钱包、SSH 或板卡后台。卡密和 Codex 配置位于独立的 `%LOCALAPPDATA%/FlowKey` 数据目录，凭据由 Windows DPAPI 保护。

开发：`npm install`、准备离线运行资源后 `npm run tauri dev`。构建：`npm run desktop:build`。详见 [架构与实施方案](docs/flowkey-architecture-and-implementation.md)、[实现与验证记录](docs/flowkey-implementation-status.md)。真实 API 模型兼容性需使用有效卡密验收，不能把本机回环测试等同于生产服务验证。

本机开发请统一从新目录启动，避免在旧目录安装依赖、在新目录解析源码：

```powershell
Set-Location D:\Tools\FlowKey
npm ci
npm run dev
```

浏览器访问 `http://127.0.0.1:1420/` 预览界面；完整桌面功能使用 `npm run tauri dev`，需事先安装 Rust 和 Visual Studio C++ 构建工具并准备离线运行资源。项目没有 `setup:local` 脚本。

本仓库商业许可和第三方声明继续适用。旧代码与旧数据保留供迁移参考。以下为此前 Edge Switch 阶段的历史说明，不代表当前 FlowKey 主流程。

---

# Edge Switch Enterprise（历史）

Edge Switch 的私有企业版开发仓库，基于 Tauri 2、Rust、React 和 TypeScript。当前继承社区版的 SSH 设备连接、远程 AI CLI 安装与启动、代理网络配置以及模型 API 供应商管理能力；团队权限、批量部署等企业功能尚未实现。

## 当前开发基线

已同步至社区版 `2.0.0-alpha.11`（`9039b18`）：本机 Windows 工具、浏览器/设备码授权、会话中心、用量热力图和成本估算、提示词组、Skills、Kimi/Grok/Qwen/Copilot 编程工具、全局网络、模型路由故障转移和实时安装进度。具体移植来源见 [同步记录](docs/community-porting.md)。

## 商业许可

Copyright © 2026 luozhang（GitHub：luozhang1024）。项目原创企业代码按 [商业软件许可协议](LICENSE) 授权，未经明确书面授权不授予生产使用或分发权。设备数、用户数、期限、价格、支持与升级范围以书面订单或合同为准。

企业版商业许可不改变 [社区版](https://github.com/luozhang1024/Edge-switch) 已发布版本的 AGPL 权利。第三方依赖、素材和上游工具保留各自许可，参见 [第三方声明](THIRD_PARTY_NOTICES.md)。

## 开发与验证

阶段 A 已新增独立账号/订单/权益 Backend 和「我的订阅」页面，启动与 LPB3568 部署见 [平台服务说明](docs/platform-stage-a.md)。初期采用收款码人工核对，并提供自动支付回调沙箱；真实自动收款渠道与阶段 B 模型 Gateway 尚未完成。独立网页入口为 `/account.html`。

alpha.12 启动时先注册、再登录进入工作台；首页可直接进入「我的订阅」。后台首次启动默认发布 Plus（¥29 / 30 天）、Pro（¥99 / 30 天）、Max（¥299 / 30 天），价格和权益可在管理界面调整。

```powershell
npm ci
npm test
npm run build
npm run tauri dev
cargo test --manifest-path src-tauri/Cargo.toml --locked --lib
```

Windows 桌面打包：`npm run desktop:build`。产物按版本存放于 `dist/tauri/v<版本>/`，不提交入库。安装包名称为 `Edge Switch Enterprise_<版本>_x64-setup.exe`，便携包为 `EdgeSwitchEnterprise-<版本>-Windows-x64.zip`，便携入口为 `Launch-EdgeSwitchEnterprise.cmd`。

## 与社区版隔离

- 应用名称：`Edge Switch Enterprise`。
- Tauri 标识：`com.edgeswitch.enterprise`。
- 可执行文件：构建目录 `edge-switch-enterprise.exe`，便携包 `EdgeSwitchEnterprise.exe`。
- 本机配置、凭据和日志：`%LOCALAPPDATA%\EdgeSwitchEnterprise`，不自动导入社区版数据。
- Windows 开机启动项：`EdgeSwitchEnterprise`；旧 Python 安装器也使用独立 AppId 和安装目录。
- 不查询社区版更新源，不在客户端保存 GitHub 令牌。企业更新目前通过书面授权的交付渠道安排；私有发布页仅供有仓库权限的账号访问，尚未实现客户更新服务。

本机数据隔离不代表远端板卡的工具安装和配置相互隔离；两个版本连接同一设备时仍可能操作同一套远端工具。

来源提交与维护约定见 [ENTERPRISE.md](ENTERPRISE.md)。[English](README.en.md)
