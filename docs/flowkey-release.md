# FlowKey 发布规范

1. 使用一致的 SemVer：package.json、package-lock.json、Cargo.toml、Cargo.lock 和 tauri.conf.json。正式版标签为 `v<version>`，不得覆盖既有标签或强推。
2. 完成前端单测、网页构建、FlowKey UI 验收、Rust 格式/Clippy/单测，以及原生引擎验收。准备官方固定版本离线资源并保留第三方许可。
3. 提交经过验证的源码后执行 `npm run desktop:build`。脚本检查版本/标签及工作区，生成 Windows x64 NSIS 安装包、与提交匹配的源码 ZIP 和 SHA256SUMS.txt。
4. 运行 `node scripts/smoke-flowkey.mjs` 验证真实打包程序。仅在检查全部通过后，在相同提交上创建 annotated tag 并推送。
5. 客户端发行使用公开 Gitee 仓库 https://gitee.com/luozhang52/flowkey-release ，标题为 `FlowKey v<version>`，标签为 `v<version>`。只上传安装包及其 SHA256SUMS.txt，描述使用对应版本说明。具体操作见 [Gitee 发布指南](gitee-release-guide.md)。公开发行仓库不包含私有应用源码或历史。
6. 构建脚本保留私有源码 ZIP 供内部归档，并单独生成 `gitee-release/` 公开上传目录（安装包、仅包含安装包的校验文件、说明及发布指南）。不发布卡密、令牌、用户配置、缓存、日志或私有运行数据。`dist/` 不提交到源码仓库。

## 更新渠道

设置 → 软件升级 → 检查更新，访问固定 Gitee 仓库 Releases API，分页读取并选择最高正式 SemVer，跳过草稿和预发布。发布标签严格使用 `v<version>`，例如 `v1.0.2`。网络、限流、无正式版及不可访问均明确报错，不误报“已是最新”。“下载更新”打开对应发布页，“打开发布页”始终可进入发行列表；用户结束任务、退出程序后运行安装包，聊天记录、卡密和设置保留。当前支持检查更新及手动下载安装，不提供后台下载或静默安装，也不内置 Gitee 凭据。

旧版本仍指向旧 GitHub 更新源，需手动安装 1.0.2 后才能使用新渠道。Gitee 公开发行仓库仅用于发行，不改变本应用的源码授权。

## 1.0.2 Gitee 更新包

本次安装包及发布材料位于 `dist/flowkey/v1.0.2/`，公开上传文件位于其 `gitee-release/` 子目录。发布说明见 [v1.0.2](release-notes-v1.0.2.md)。构建和材料整理不会自动创建或发布 Gitee Release。

## 1.0.1 清理包

1.0.0 已发布，保持原标签和附件不变。本次清理按 1.0.1 重新打包；生成 `dist/flowkey/v1.0.1/FlowKey_1.0.1_x64-setup.exe`、对应提交源码 ZIP 与 SHA256SUMS.txt。

安装器配置移除 licenseFile，生成的 NSIS 脚本中不应存在许可页面。LICENSE 仅保留 FlowKey 原创代码版权，不再携带旧产品合同。实际随包第三方许可证继续存放于 licenses/。旧服务端、钱包、SSH、远程修复、旧界面、工作台、旧工作流和打包入口已删除；原子文件写入与任务进程工具独立为 platform.rs。

重新打包不会自动覆盖或发布 GitHub Release；需要发布时使用新的版本标签，按上述草稿/核验/正式发布流程执行。
