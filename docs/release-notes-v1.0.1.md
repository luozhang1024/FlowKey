FlowKey 1.0.1 清理与重新打包。

- 移除安装器旧产品许可页面，LICENSE 改为 FlowKey 版权声明。
- 删除旧后台、账号/钱包、SSH、远程修复、Python 工作台、旧前端、旧构建入口和无依赖素材/文档。
- 原子文件写入与任务进程管理独立到 FlowKey 平台工具；crate 更名 flowkey_lib，移除不再使用的 Rust 依赖。
- 测试模型服务和 DPAPI 测试凭据不再依赖服务端或工作台，全部使用 Python 标准库。
- 保留实际使用组件的第三方许可证；保留聊天/卡密数据和独立卡密店铺项目。

Windows 10/11 x64。安装新版本保留 `%LOCALAPPDATA%/FlowKey` 数据，旧 1.0.0 发布标签不覆盖。附件为 `FlowKey_1.0.1_x64-setup.exe`、`FlowKey-1.0.1-source.zip` 和 `SHA256SUMS.txt`。私有仓库访问及手动更新限制继续适用。
