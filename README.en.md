# FlowKey

FlowKey is a Windows AI work assistant with a bundled native Codex runtime. End users do not need Node.js. Rust handles credentials protected by Windows DPAPI.

Version 1.0.1 removes the obsolete server, wallet, SSH tools, remote repair scripts, old desktop UI and installer agreement. The installer no longer displays the previous product license page. Actual third-party notices remain included. Existing user data is preserved.

Use `npm ci`, prepare the pinned runtime with `scripts/prepare-flowkey-runtime.py`, then run `npm run tauri dev`. Test with `npm test`, `npm run test:ui`, `npm run test:flowkey` and Cargo tests. Python fixtures require only the standard library. Build committed source with `npm run desktop:build`; installers and checksums go to `dist/flowkey/v1.0.1/`.

The independent `storefront/` is a FlowKey card-store test project and is not bundled with the desktop app.

[Releases](https://github.com/luozhang1024/FlowKey/releases) require authorized GitHub access while the repository is private. Updates use the release-page download followed by manual installation. Data lives in `%LOCALAPPDATA%/FlowKey`.

[中文说明](README.md) · [Copyright](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
