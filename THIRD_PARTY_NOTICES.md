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

## FlowKey 原生运行组件

FlowKey 离线包随附官方 npm 原生分发 `@openai/codex@0.152.1-win32-x64` 中的 Codex 可执行程序、Code Mode Host、Windows 命令运行与沙箱辅助程序，以及分发内的 ripgrep。构建时原样复制，逐文件记录 SHA-256；不将这些二进制提交到 Git。Codex 采用 Apache-2.0，完整文本与上游 NOTICE 见 `docs/licenses/codex-Apache-2.0.txt`、`docs/licenses/codex-NOTICE.txt`，来源为 `openai/codex` 的 `rust-v0.152.1`；ripgrep MIT 声明见 `docs/licenses/ripgrep-MIT.txt`。这些声明随安装包保存。FlowKey 原创图标位于 `image/FlowKey.svg`，不使用 ChatGPT 或 Cherry Studio 的图形资产。

## 应用依赖

FlowKey 界面使用 React、React DOM（MIT）与 three.js（MIT）；桌面层使用 Tauri 2 和 dialog/single-instance 插件（MIT / Apache-2.0），以及 Cargo.lock 记录的 Rust 依赖。组件及传递依赖的许可证独立适用；锁文件记录实际版本。React、React DOM、Tauri 与插件的完整许可证随安装包保存于 licenses/。

Codex、ripgrep、WebView2 等上游工具、服务和商标属于各自权利人。程序使用权不等于第三方模型服务或商标授权。Windows 安装器可能调用微软 WebView2 bootstrapper；该组件遵循微软自己的条款。

当前安装包仅携带 FlowKey 界面、原生桌面层、Codex 运行组件和本文件列出的声明。已移除的历史项目来源记录可从 Git 历史查询，当前辅助代码来源说明见 docs/community-porting.md。
