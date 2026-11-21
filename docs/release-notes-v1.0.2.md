FlowKey v1.0.2

## 更新内容

- 首页聊天侧栏移除“购买卡密”，购买入口保留在设置中。
- 设置新增独立“软件升级”页面，显示当前版本，支持检查更新、查看更新说明和打开发布页。
- 更新源切换到公开的 Gitee 发布仓库，用户无需 GitHub 账号即可检查版本、下载程序。
- 正确比较正式版本号，跳过预发布和草稿；网络异常或尚未发布正式版时显示明确提示。
- 包含近期的卡密卡面显示优化、开机自启和关闭窗口后最小化到系统托盘设置。

## 安装与升级

适用系统：Windows 10/11 x64，需要 Microsoft Edge WebView2 Runtime；安装器在缺少该组件时可能需要联网下载安装。

下载 `FlowKey_1.0.2_x64-setup.exe`。已有用户请先完成当前任务，从托盘菜单退出 FlowKey，再运行安装包覆盖安装。本机聊天记录、卡密和设置保留；请勿主动删除 `%LOCALAPPDATA%/FlowKey` 数据目录。程序内检查更新后会打开下载页，由用户运行安装包完成升级。

原生 Codex 运行组件随安装包离线提供，无需自行安装 Node.js。AI 功能需有效卡密及网络连接。使用旧版的用户需先手动安装本版，之后即可使用新的 Gitee 更新入口。

## 文件校验

附件：`FlowKey_1.0.2_x64-setup.exe`、`SHA256SUMS.txt`。

在 PowerShell 执行 `Get-FileHash .\FlowKey_1.0.2_x64-setup.exe -Algorithm SHA256`，结果应与 `SHA256SUMS.txt` 完全一致。

发布仓库：https://gitee.com/luozhang52/flowkey-release
