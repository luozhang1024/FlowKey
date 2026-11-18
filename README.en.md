# FlowKey

FlowKey 1.0.0 is a Windows AI work assistant powered by a bundled native Codex runtime. End users do not need Node.js. Credentials are handled by Rust and protected with Windows DPAPI.

The composer adds text files and images, including pasted screenshots. Prompts and Skills live in Settings. Settings also provides usage statistics, themes, and stable-release update checks with a link to GitHub downloads.

Download the installer and SHA-256 checksums from [Releases](https://github.com/luozhang1024/FlowKey/releases). This repository is private: authorized GitHub access is required. The client stores no GitHub token; use the release-page button and sign in to view private updates.

Data remains in `%LOCALAPPDATA%/FlowKey` across upgrades. Image support depends on the selected model and API service.

See [中文说明](README.md), [release procedure](docs/flowkey-release.md), [license](LICENSE), and [third-party notices](THIRD_PARTY_NOTICES.md). Legacy modules and migration data remain available.
