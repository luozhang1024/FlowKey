# 第三方组件与许可

## FlowKey 3D 工作伙伴（2026-11-18）

欢迎页和激活页采用 three.js 0.160.0 及其 RoundedBoxGeometry、RoomEnvironment addons，来源为 npm `three@0.160.0`（https://github.com/mrdoob/three.js/tree/r160）。完整 MIT 声明如下，随本文件一同分发。机器人几何、界面及动画由本项目实现；用户提供的 Nova Agent 提示词仅作为视觉方向参考，未引入该网站的源码、品牌、评价、字体或图像。未移植社区版贡献。

```text
The MIT License

Copyright © 2010-2023 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## FlowKey 3.0 原生运行组件

FlowKey 离线包随附官方 npm 原生分发 `@openai/codex@0.152.1-win32-x64` 中的 Codex 可执行程序、Code Mode Host、Windows 命令运行与沙箱辅助程序，以及分发内的 ripgrep。构建时原样复制，逐文件记录 SHA-256；不将这些二进制提交到 Git。Codex 采用 Apache-2.0，完整文本与上游 NOTICE 见 `docs/licenses/codex-Apache-2.0.txt`、`docs/licenses/codex-NOTICE.txt`，来源为 `openai/codex` 的 `rust-v0.152.1`；ripgrep MIT 声明见 `docs/licenses/ripgrep-MIT.txt`。这些声明随安装包保存。FlowKey 原创图标位于 `image/FlowKey.svg`，不使用 ChatGPT 或 Cherry Studio 的图形资产。

企业版商业许可仅覆盖许可方有权商业授权的代码，不替代第三方许可证。

- 阶段 A 独立后端新增 FastAPI、Uvicorn、HTTPX、PyJWT（MIT）及 PyJWT 的 cryptography 依赖（Apache-2.0 / BSD-3-Clause 双许可）等，版本约束见 `backend/requirements.txt`。服务端独立部署，不随桌面安装包捆绑；实际服务端交付仍需保留已安装组件的许可证与声明。账号、支付及权益服务为本仓库新增实现，未移植 New API 或社区版后续贡献。

- 供应商图标来自 LobeHub Icons，采用 MIT License；完整文本见 [image/providers/LICENSE](image/providers/LICENSE)，安装包及便携包保留 `LobeHub-Icons-LICENSE.txt`。
- React、Tauri、Rust/JavaScript/Python 依赖及其传递依赖遵循各自许可证。锁文件记录版本，不代表完整的分发许可清单；正式交付前须对实际捆绑组件生成并复核许可证清单，补齐所需文本和声明。
- Codex CLI、Claude Code、Gemini CLI、OpenCode、VS Code、WebView2 等上游工具、服务和商标属于各自权利人，其许可和服务条款独立适用。本软件的商业授权不代表上游工具的转售、商标或模型 API 授权。
- [社区版 AGPL 文本存档](docs/licenses/AGPL-3.0-community.txt) 用于记录来源版本的许可，不是许可方自有企业代码的分发许可。已经按 AGPL 发布的社区版本及第三方在 AGPL 下享有的权利不受影响。

社区版目前不要求贡献者签署 CLA。移植外部贡献时，须另行核查明确书面商业授权和第三方材料来源；仅按 AGPL 提供或已在社区版合并，不等于允许闭源再许可。未经足够授权，不得将第三方 AGPL 代码纳入闭源商业代码。记录流程见 [社区代码移植记录](docs/community-porting.md)。

## 2026-11-15 新增材料

- 账号协议/配置格式与参考单价数据涉及 CC Switch 参考资料。已核对上游 `farion1231/cc-switch` 提交 `27e2cffa91c091469d8106e679cae2772d47c8dd` 的 MIT License，Copyright (c) 2025 Jason Young；完整文本见 `docs/licenses/cc-switch-MIT.txt`，随安装包和便携包保留。协议接口的参考不表示获得上游平台的服务授权。
- Git 与 VS Code 图标从 `vscode-icons/vscode-icons` 提交 `814aab8318900f47efeae6f1c4691494ae764199` 的 `icons/file_type_git.svg`、`icons/file_type_vscode.svg` 获取，以建立明确的素材来源。采用 MIT，Copyright The vscode-icons Contributors；完整文本见 `image/tools/LICENSE-vscode-icons.txt`，随安装包和便携包保留。
- Node.js SVG 为用户提供的 gilbarbara/logos 素材，其源码版本与 CC0 1.0 文本保存在 SVG 元数据中，原样保留。商标权不随 CC0 或 MIT 许可转移。
- 新增 Rust 直接依赖及其声明许可记录在 `docs/community-sync-2026-11-15.json`；具体版本继续以锁文件为准。

- 新增 zstd 0.13.4 使用 BSD-3-Clause（Copyright (c) 2026 Alexandre Bury）；完整文本保存在 `docs/licenses/zstd-BSD-3-Clause.txt`，随安装包和便携包保留。
