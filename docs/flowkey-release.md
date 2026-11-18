# FlowKey 发布规范

1. 使用一致的 SemVer：package.json、package-lock.json、Cargo.toml、Cargo.lock 和 tauri.conf.json。正式版标签为 `v<version>`，不得覆盖既有标签或强推。
2. 完成前端单测、网页构建、FlowKey UI 验收、Rust 格式/Clippy/单测，以及原生引擎验收。准备官方固定版本离线资源并保留第三方许可。
3. 提交经过验证的源码后执行 `npm run desktop:build`。脚本检查版本/标签及工作区，生成 Windows x64 NSIS 安装包、与提交匹配的源码 ZIP 和 SHA256SUMS.txt。
4. 运行 `node scripts/smoke-flowkey.mjs` 验证真实打包程序。仅在检查全部通过后，在相同提交上创建 annotated tag 并推送。
5. GitHub Release 使用对应标签，标题为 `FlowKey v<version>`，填写中文变更、系统要求、安装/升级步骤、限制和校验方法。先建草稿上传安装包、源码 ZIP 和 SHA256SUMS.txt，核对附件完整性后发布为正式版和 Latest；不要把二进制提交到源码仓库。
6. GitHub 自动生成的 Source code 归档对应标签；额外源码 ZIP 对应同一 Git 提交。不发布卡密、令牌、用户配置、缓存、日志或私有运行数据。

## 更新渠道

设置 → 通用与关于 → 检查更新，访问固定仓库 GitHub Releases latest API，比较正式版 SemVer，跳过草稿和预发布。网络、限流和私有仓库不可访问均明确报错，不误报“已是最新”。“下载更新”打开固定仓库的对应发布页；用户下载并运行安装包，聊天数据保留。无需自动执行下载内容，不内置 GitHub 凭据。

当前仓库私有：未认证 GitHub API 返回 404，客户端不能直接自动查询；用户可通过“打开 GitHub 发布页”登录 GitHub 查看。面向无仓库访问权限客户的全自动更新，需要另行配置公开发行仓库或独立更新服务；本版本未提供该服务，也未实现静默安装。

## 1.0.1 清理包

1.0.0 已发布，保持原标签和附件不变。本次清理按 1.0.1 重新打包；生成 `dist/flowkey/v1.0.1/FlowKey_1.0.1_x64-setup.exe`、对应提交源码 ZIP 与 SHA256SUMS.txt。

安装器配置移除 licenseFile，生成的 NSIS 脚本中不应存在许可页面。LICENSE 仅保留 FlowKey 原创代码版权，不再携带旧产品合同。实际随包第三方许可证继续存放于 licenses/。旧服务端、钱包、SSH、远程修复、旧界面、工作台、旧工作流和打包入口已删除；原子文件写入与任务进程工具独立为 platform.rs。

重新打包不会自动覆盖或发布 GitHub Release；需要发布时使用新的版本标签，按上述草稿/核验/正式发布流程执行。
