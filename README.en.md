# FlowKey

FlowKey is a Windows AI desktop assistant with a chat interface and a bundled native Codex runtime. It supports activation cards, local task execution with approvals, conversation history, model selection, token statistics without prices, prompt templates, and Skills. Customers do not need Node.js or a separate Codex installation. Credentials are protected with Windows DPAPI in an isolated FlowKey data directory.

See [implementation and validation](docs/flowkey-implementation-status.md). The following content describes the previous Edge Switch product and is retained as migration history.

---

# Edge Switch Enterprise (historical)

Private enterprise development repository for Edge Switch, using Tauri 2, Rust, React and TypeScript. It currently inherits SSH device connections, remote AI CLI installation and launch, proxy networking and model API provider management. Team permissions and fleet deployment are not implemented yet.

## Current development baseline

Updated to community `2.0.0-alpha.11` (`9039b18`): local Windows tools, browser/device authorization, sessions, usage and pricing estimates, prompt groups, Skills, additional coding tools, global network settings, model routing and live installation progress. Provenance: [sync records](docs/community-porting.md).

## Licensing

Copyright © 2026 luozhang (GitHub: luozhang1024). Original enterprise code is provided under the [commercial software license](LICENSE), whose controlling text is Chinese. Production use and distribution require explicit written authorization. Device limits, seats, term, price, support and upgrades are defined in a written order or contract.

Existing [community releases](https://github.com/luozhang1024/Edge-switch) retain their AGPL rights. Third-party components and upstream tools retain their own terms; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Development

Run `npm ci`, `npm test`, `npm run build`, and `npm run tauri dev`. Rust tests: `cargo test --manifest-path src-tauri/Cargo.toml --locked --lib`. Windows packaging: `npm run desktop:build`; outputs stay in ignored `dist/tauri/v<version>/`.

Application: `Edge Switch Enterprise`; identifier: `com.edgeswitch.enterprise`; local state: `%LOCALAPPDATA%\EdgeSwitchEnterprise`; startup entry: `EdgeSwitchEnterprise`. No automatic community data import. Portable executable: `EdgeSwitchEnterprise.exe`; launcher: `Launch-EdgeSwitchEnterprise.cmd`.

Enterprise builds do not query community updates or embed GitHub credentials. Updates currently use authorized delivery channels; the private release page requires repository access. A customer update service is not implemented. Local isolation does not isolate tools and configuration on a shared remote board.

See [ENTERPRISE.md](ENTERPRISE.md) for provenance. [简体中文](README.md)
