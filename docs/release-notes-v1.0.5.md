FlowKey v1.0.5

## 更新内容

- 移除设置侧边栏的“购买卡密”入口，整理导航；卡密兑换与管理功能保留。
- 清理不再使用的购买跳转命令。
- 发行文件仅提供 Windows 安装包与 SHA-256 校验文件，不包含应用源码。

## 安装与升级

适用于 Windows 10/11 x64，需要 Microsoft Edge WebView2 Runtime。原生 Codex 组件随安装包提供，无需自行安装 Node.js。AI 功能需要有效卡密和网络连接。

从托盘退出旧程序，再运行 `FlowKey_1.0.5_x64-setup.exe` 覆盖安装。聊天记录、卡密和设置保留，请勿删除本机数据目录。

## 文件校验

附件：`FlowKey_1.0.5_x64-setup.exe`、`SHA256SUMS.txt`。

在 PowerShell 执行 `Get-FileHash .\FlowKey_1.0.5_x64-setup.exe -Algorithm SHA256`，结果应与 `SHA256SUMS.txt` 一致。

发布仓库：https://gitee.com/luozhang52/flowkey-release
