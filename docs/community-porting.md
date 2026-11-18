# 当前辅助代码来源记录

2026-11-18 清理基线：Git 提交 `b62379b3747c0995e647b24dcf139876681e38ef`。

FlowKey 自有界面和运行模块保留。平台工具从本仓库现有实现抽取：`platform.rs::atomic_write` 来源为基线 `src-tauri/src/store.rs::atomic_write`，`platform.rs::ProcessJob` 来源为基线 `src-tauri/src/local.rs::DeviceJob`；仅调整依赖引用和任务错误文案。DPAPI、浏览器打开工具也来自同一仓库基线。原始提交与作者可沿 Git 文件历史核查，未同步外部社区后续贡献。

被移除模块的来源记录、作者及授权依据仍保存在该基线及更早 Git 历史（原 `docs/community-sync-2026-11-15.json` 与本文件历史版本），不作为当前运行依赖或安装器资源。第三方现存组件的版权文本继续单独保留，见 THIRD_PARTY_NOTICES.md。

后续外部贡献须逐项记录来源提交、作者、共同作者、雇主权利、第三方来源和前置依赖。仅按 AGPL 提供的贡献，未经明确书面商业授权不得用于闭源交付；本记录不构成额外授权。
