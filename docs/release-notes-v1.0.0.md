FlowKey 首个正式版：面向 Windows 的本机 AI 工作助手，内置原生 Codex，使用卡密开始工作，无需客户安装 Node.js。

## 新增与改进

- 输入框“+”只负责添加文件；提示词与 Skills 统一在设置中管理。
- 支持 Ctrl+V 粘贴截图/图片，预览、移除、纯图片发送和历史附件恢复；最多 4 张，每张 10 MiB，支持 PNG/JPEG/GIF/WebP。
- 多模型、推理强度、权限模式、聊天历史、不含金额的使用统计与深浅主题。
- 设置增加正式版更新检查和 GitHub 发布页下载入口。
- 清理过期验收快照，保留旧模块与数据；恢复安装包必需的第三方许可。

## 安装与升级

Windows 10/11 x64，需 Microsoft Edge WebView2（安装器可引导安装）。下载安装包并运行，升级保留 `%LOCALAPPDATA%/FlowKey` 中的数据。首次初始化从安装包离线准备运行组件。访问 AI 服务和下载更新仍需要网络。

## 限制

仓库为私有，下载需有 GitHub 仓库访问权限。客户端不内置 GitHub 令牌，私有仓库无法通过匿名 API 自动检查；请使用设置中的“打开 GitHub 发布页”登录查看。更新采用下载后手动安装。图片理解和生产 API 兼容性取决于模型及服务；本地回环验收不代表真实卡密服务验收。安装包没有商业代码签名证书，Windows 可能提示未知发布者。

## 附件与校验

- `FlowKey_1.0.0_x64-setup.exe`：Windows 安装包（包含离线运行组件与许可）。
- `FlowKey-1.0.0-source.zip`：对应发布提交的源码。
- `SHA256SUMS.txt`：附件 SHA-256。

使用 PowerShell `Get-FileHash .\FlowKey_1.0.0_x64-setup.exe -Algorithm SHA256` 与校验文件比对。第三方许可与项目商业许可见安装包和源码内相应文件。
