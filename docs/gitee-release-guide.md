# Gitee 手动发布指南

本次发布标题：`FlowKey v1.0.2`，标签：`v1.0.2`。

## 上传文件

构建完成后的 `dist/flowkey/v1.0.2/gitee-release/` 中：

- `FlowKey_1.0.2_x64-setup.exe`：上传为 Release 附件。
- `SHA256SUMS.txt`：上传为 Release 附件。
- `RELEASE-NOTES.md`：内容粘贴到发布描述。
- `PUBLISH-GUIDE.md`：发布操作参考，无需上传为附件。

父目录中的 `FlowKey-1.0.2-source.zip` 是私有源码归档，不上传公开 Gitee 仓库。公开仓库只保存发行说明及可公开的发行文件；仓库公开不代表 FlowKey 源码开放授权。

## 操作步骤

1. 登录 https://gitee.com/luozhang52/flowkey-release 。如果仓库尚无提交，先在网页创建 README，说明此仓库仅用于 FlowKey 程序下载和版本说明，不包含应用源码。
2. 进入“发行版 / Releases”：https://gitee.com/luozhang52/flowkey-release/releases ，点击创建发行版。
3. 在该发行仓库的默认分支上新建标签 `v1.0.2`，标题填写 `FlowKey v1.0.2`。发行仓库标签对应公开发行资料，不需要推送私有项目源码或历史。
4. 将 `RELEASE-NOTES.md` 全部内容粘贴到描述，上传安装包和 `SHA256SUMS.txt`，等待上传完成。若当前 Gitee 账户限制附件大小，先确认账户支持该安装包体积再发布，不能发布没有可下载安装包的更新。
5. 选择正式发布，不设为预发布；确认附件和描述后发布。不要覆盖已有版本标签或附件。
6. 在未登录浏览器中打开发布页和附件链接，确认客户能公开下载。下载后按 SHA-256 校验。
7. 安装本版，在“设置 → 软件升级”点击“检查更新”，应提示当前已是最新版本；“打开发布页”应进入 Gitee。后续用更高的 `v<SemVer>` 标签发布正式版，旧版客户端才会提示可升级。

后续发布需同步应用各处版本号、对应版本说明与本指南的版本信息。客户端按 SemVer 选择最高正式版本，而不是按发布时间选择；预发布请使用如 `v1.1.0-rc.1` 的标签。

## 更新源核验

公开 API：https://gitee.com/api/v5/repos/luozhang52/flowkey-release/releases?page=1&per_page=100

发布后应能看到 `tag_name` 为 `v1.0.2` 的记录，以及 `body` 中的发布说明。空数组表示尚无公开发行版，此时客户端提示“尚无可用的正式版本”，不会误报“已是最新”。
