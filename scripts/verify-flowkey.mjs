// Browser acceptance with a mocked IPC boundary; native engine has separate real-process checks.
import { chromium, expect as baseExpect } from "@playwright/test";
import { createServer } from "vite";
import { mkdir } from "node:fs/promises";
const output = `build/flowkey-verification/${Date.now()}`;
await mkdir(output, { recursive: true });
const server = await createServer({
  server: { port: 1435, strictPort: true, host: "127.0.0.1" },
});
await server.listen();
const browser = await chromium.launch({
  channel: "msedge",
  args: process.env.CI
    ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
    : [],
});
const expect = baseExpect.configure({ timeout: process.env.CI ? 30000 : 5000 });
const context = await browser.newContext({
  viewport: { width: 1320, height: 900 },
});
await context.addInitScript(() => {
  const callbacks = new Map();
  let count = 0;
  const channelIndex = new Map();
  const snapshot = JSON.parse(
    sessionStorage.getItem("flowkey-fixture") || "null",
  ) || {
    activated: false,
    models: [],
    cards: [],
    conversations: [],
    prompts: [],
    version: "1.0.1",
    runtimeVersion: "0.152.1",
  };
  const channel = (c, event) => {
    const id = typeof c === "string" ? Number(c.split(":").at(-1)) : c.id;
    const index = channelIndex.get(id) || 0;
    channelIndex.set(id, index + 1);
    callbacks.get(id)?.({ message: event, index });
  };
  window.__TAURI_INTERNALS__ = {
    transformCallback(callback) {
      const id = ++count;
      callbacks.set(id, callback);
      return id;
    },
    unregisterCallback(id) {
      callbacks.delete(id);
    },
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main" },
    },
    async invoke(command, args = {}) {
      if (command === "flow_initialize") {
        channel(args.onEvent, { progress: 90, text: "离线组件已就绪" });
        return { ready: true };
      }
      if (command === "flow_window_preferences")
        return JSON.parse(
          sessionStorage.getItem("window-preferences") ||
            '{"autostart":false,"closeToTray":true}',
        );
      if (command === "flow_window_preference_set") {
        if (sessionStorage.getItem("preference-failure"))
          throw "无法更新窗口设置";
        const preferences = JSON.parse(
          sessionStorage.getItem("window-preferences") ||
            '{"autostart":false,"closeToTray":true}',
        );
        preferences[args.name] = args.enabled;
        sessionStorage.setItem(
          "window-preferences",
          JSON.stringify(preferences),
        );
        return preferences;
      }
      if (command === "flow_snapshot") return structuredClone(snapshot);
      if (command === "flow_activate") {
        if (args.card === "bad") throw "卡密格式不正确，请检查后重试";
        snapshot.activated = true;
        snapshot.models = [
          "gpt-5.4",
          "gpt-6.1-sol",
          "gpt-image-2",
          "gpt-image-2.5-sunburst",
        ];
        snapshot.cards ??= [];
        if (!args.id) snapshot.cards.forEach((card) => (card.selected = false));
        const parts = args.card.split("_");
        const existing = snapshot.cards.find(
          (card) => card.id === args.id || card.value === args.card,
        );
        const entry = {
          id: existing?.id || args.card,
          value: args.card,
          label: parts.length >= 4 ? `${parts[0]}_${parts[1]}` : "卡密 1",
          quota: parts.length >= 4 ? parts[2] : null,
          image: args.image || 1,
          selected: args.id ? existing.selected : true,
        };
        if (existing) Object.assign(existing, entry);
        else snapshot.cards.push(entry);
        sessionStorage.setItem("flowkey-fixture", JSON.stringify(snapshot));
        return { models: snapshot.models, cards: snapshot.cards };
      }
      if (command === "flow_card_select") {
        snapshot.cards.forEach((card) => (card.selected = card.id === args.id));
        sessionStorage.setItem("flowkey-fixture", JSON.stringify(snapshot));
        return { models: snapshot.models, cards: snapshot.cards };
      }
      if (command === "flow_card_read")
        return snapshot.cards.find((card) => card.id === args.id).value;
      if (command === "flow_card_delete") {
        const wasSelected = snapshot.cards.find(
          (card) => card.id === args.id,
        )?.selected;
        snapshot.cards = snapshot.cards.filter((card) => card.id !== args.id);
        if (wasSelected && snapshot.cards.length)
          snapshot.cards[0].selected = true;
        snapshot.activated = !!snapshot.cards.length;
        sessionStorage.setItem("flowkey-fixture", JSON.stringify(snapshot));
        return {
          models: snapshot.activated ? snapshot.models : [],
          cards: snapshot.cards,
        };
      }
      if (command === "flow_save") {
        const list =
          args.kind === "prompt" ? snapshot.prompts : snapshot.conversations;
        const index = list.findIndex((x) => x.id === args.value.id);
        if (index >= 0) list[index] = structuredClone(args.value);
        else list.push(structuredClone(args.value));
        sessionStorage.setItem("flowkey-fixture", JSON.stringify(snapshot));
        return;
      }
      if (command === "flow_delete") {
        snapshot[args.kind === "prompt" ? "prompts" : "conversations"] =
          snapshot[args.kind === "prompt" ? "prompts" : "conversations"].filter(
            (x) => x.id !== args.id,
          );
        return;
      }
      if (command === "flow_run") {
        window.__flowkeyLastRun = structuredClone(args.run);
        channel(args.onEvent, { kind: "thread", id: "fixture-thread" });
        if (args.run.text === "生成图片测试限流") {
          if (args.run.model !== "gpt-image-2")
            throw "服务暂时无法接受请求（429 限流或额度限制）";
          channel(args.onEvent, {
            kind: "image",
            image: {
              id: "fallback-image",
              status: "completed",
              imageId: "fixture-image",
            },
          });
          return { threadId: "fixture-thread", text: "备用模型出图成功" };
        }
        if (args.run.text === "附件重发失败测试") {
          window.__retryAttempts = (window.__retryAttempts || 0) + 1;
          if (window.__retryAttempts === 1)
            throw new Error("模拟服务暂时不可用");
          return { threadId: "fixture-thread", text: "附件重试成功" };
        }
        if (args.run.text === "生成小猫的了，简笔画") {
          // Deliberately emit no image or status event until the UI has shown
          // the user's exact request as an animated placeholder.
          await new Promise((resolve) => {
            window.__finishCatImage = resolve;
          });
          channel(args.onEvent, {
            kind: "image",
            image: {
              id: "cat-result",
              status: "completed",
              imageId: "fixture-image",
            },
          });
          return { threadId: "cat-thread", text: "已生成简笔画。" };
        }
        if (args.run.text.startsWith("并行任务")) {
          window.__parallelRuns ??= {};
          const task = { run: args.run, onEvent: args.onEvent };
          window.__parallelRuns[args.run.text] = task;
          channel(args.onEvent, {
            kind: "delta",
            id: "same-message-id",
            text: `${args.run.text}的独立回复`,
          });
          channel(args.onEvent, {
            kind: "approval",
            id: "same-approval-id",
            operation: args.run.text,
            detail: "读取测试文件",
          });
          await new Promise((resolve, reject) => {
            task.finish = resolve;
            task.cancel = reject;
          });
          channel(args.onEvent, {
            kind: "message",
            id: "same-message-id",
            text: `${args.run.text}已完成`,
          });
          return {
            threadId: `thread-${args.run.conversationId}`,
            text: `${args.run.text}已完成`,
          };
        }
        if (args.run.text === "帮我梳理项目结构") {
          await new Promise((resolve) => {
            window.__finishFlowkeyThinking = resolve;
          });
          channel(args.onEvent, {
            kind: "message",
            id: "intro",
            text: "我先检查目录。",
          });
          const work = (step) => channel(args.onEvent, { kind: "work", step });
          work({
            id: "search",
            type: "search",
            status: "running",
            subject: "项目入口",
          });
          await new Promise((resolve) => {
            window.__finishFlowkeySearch = resolve;
          });
          work({
            id: "search",
            type: "search",
            status: "completed",
            subject: "项目入口",
          });
          const command = {
            id: "command",
            type: "command",
            command: "npm run build",
          };
          work({ ...command, status: "running" });
          work({
            ...command,
            status: "completed",
            output: "\x1b[32m构建完成\x1b[0m",
            exitCode: 0,
          });
          work({
            id: "files",
            type: "files",
            status: "completed",
            files: [{ path: "docs/项目概览.md", type: "add" }],
          });
          channel(args.onEvent, {
            kind: "image",
            image: { id: "generated-dog", status: "running" },
          });
          await new Promise((resolve) => {
            window.__finishFlowkeyImage = resolve;
          });
          channel(args.onEvent, {
            kind: "image",
            image: {
              id: "generated-dog",
              status: "completed",
              imageId: "fixture-image",
            },
          });
          channel(args.onEvent, {
            kind: "diff",
            text: "diff --git a/docs/项目概览.md b/docs/项目概览.md\n+项目说明",
          });
        }
        channel(args.onEvent, { kind: "status", text: "正在读取项目…" });
        channel(args.onEvent, {
          kind: "delta",
          text: "已经梳理了项目结构。\n\n### 项目概览\n前端采用 React，桌面运行层采用 Rust。\n\n**建议下一步**\n- 先确认入口与模块边界\n- 再运行必要的验证\n\n```typescript\nconst workspace = 'FlowKey';\n```\n\n[打开小游戏](<D:/Test/My Game/index.html>)，或点击 `D:\\Test\\index.html:1`。",
        });
        return {
          threadId: "fixture-thread",
          text: "已经梳理了项目结构。\n\n### 项目概览\n前端采用 React，桌面运行层采用 Rust。\n\n**建议下一步**\n- 先确认入口与模块边界\n- 再运行必要的验证\n\n```typescript\nconst workspace = 'FlowKey';\n```\n\n[打开小游戏](<D:/Test/My Game/index.html>)，或点击 `D:\\Test\\index.html:1`。",
        };
      }
      if (command === "flow_open_result") {
        window.__flowkeyLastOpened = structuredClone(args);
        return;
      }
      if (command === "flow_control") {
        window.__lastFlowControl = structuredClone(args);
        const task = Object.values(window.__parallelRuns || {}).find(
          (task) => task.run.id === args.runId,
        );
        if (!task) throw "任务不存在";
        if (args.message.type === "cancel") task.cancel("任务已停止");
        else
          channel(task.onEvent, { kind: "approval_done", id: args.message.id });
        return;
      }
      if (command === "flow_usage")
        return [
          {
            model: "gpt-6.1-sol",
            tasks: 3,
            input: 2840,
            output: 1275,
            cached: 1200,
            incomplete: 0,
          },
        ];
      if (command === "flow_skills") return [];
      if (command === "flow_image_paste") return "fixture-image";
      if (command === "flow_image_read")
        return (
          "data:image/svg+xml," +
          encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1600" viewBox="0 0 900 1600"><rect width="900" height="1600" fill="#d9e5c9"/><circle cx="450" cy="530" r="240" fill="#9fbd85"/><path d="M0 1600V1150L450 760L900 1150V1600Z" fill="#64865c"/><text x="450" y="1400" text-anchor="middle" font-size="68" fill="white">FlowKey</text></svg>',
          )
        );
      if (command === "flow_check_update") {
        if (sessionStorage.getItem("update-offline"))
          throw "无法连接更新服务，请检查网络后重试";
        return { available: true, version: "1.1.0", notes: "测试更新说明" };
      }
      if (
        command === "flow_open_release" ||
        command === "flow_open_latest_release"
      ) {
        window.__flowkeyUpdateOpened = command;
        return;
      }
      if (command === "flow_file_import")
        return {
          id: args.path.endsWith(".js") ? "file-js" : "file-md",
          name: args.path.split(/[\\/]/).at(-1),
          size: 120,
        };
      if (command === "plugin:dialog|open") {
        const path = sessionStorage.getItem("next-file");
        sessionStorage.removeItem("next-file");
        return path;
      }
      if (command === "plugin:dialog|message")
        return sessionStorage.getItem("decline-permission") ? "Cancel" : "Ok";
      return null;
    },
  };
});
const page = await context.newPage();
const externalRequests = [];
page.on("request", (request) => {
  if (
    /^https?:/.test(request.url()) &&
    !request.url().startsWith("http://127.0.0.1:1435/")
  )
    externalRequests.push(request.url());
});
try {
  await page.goto("http://127.0.0.1:1435");
  await expect(
    page.getByRole("heading", { name: "今天，我们一起完成什么？" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "兑换卡密", exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: `${output}/home-without-card.png` });
  await page.getByRole("button", { name: "兑换卡密", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "添加卡密", exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: `${output}/card-dialog.png` });
  await page.getByLabel("卡密", { exact: true }).fill("bad");
  await page.getByRole("button", { name: "验证并开始使用" }).click();
  await expect(page.getByRole("alert")).toContainText("卡密格式不正确");
  await page
    .getByLabel("卡密", { exact: true })
    .fill("augenstern-fixture-only-not-real");
  await page.getByRole("button", { name: "验证并开始使用" }).click();
  await expect(
    page.getByRole("heading", { name: "今天，我们一起完成什么？" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "关闭提示" }).click();
  await page.getByRole("button", { name: "关闭设置", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "模型与推理强度" }),
  ).toContainText("gpt-6.1-sol");
  await expect(page.locator(".fk-robot-scene.is-ready canvas")).toBeVisible();
  await expect(page.locator(".fk-robot-scene canvas")).toHaveCSS(
    "opacity",
    "1",
  );
  await expect(page.locator(".fk-welcome-copy")).toHaveCSS("opacity", "1");
  await expect(page.locator(".fk-suggestions")).toHaveCSS("opacity", "1");
  await page.screenshot({ path: `${output}/home.png` });
  await page.getByLabel("输入消息").fill("保持我的草稿");
  for (const name of ["example.js", "说明.md"]) {
    await page.evaluate(
      (name) => sessionStorage.setItem("next-file", `D:/Test/${name}`),
      name,
    );
    await page.getByRole("button", { name: "添加文件", exact: true }).click();
    await expect(page.getByRole("group", { name: "待发送文件" })).toContainText(
      name,
    );
    await expect(page.getByLabel("输入消息")).toHaveValue("保持我的草稿");
  }
  await page
    .getByRole("button", { name: "移除文件 example.js", exact: true })
    .click();
  await expect(
    page.getByRole("group", { name: "待发送文件" }),
  ).not.toContainText("example.js");
  await page.screenshot({ path: `${output}/file-attachments.png` });
  await page.getByLabel("输入消息").fill("");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.getByRole("heading", { name: "项目概览" })).toBeVisible();
  expect(await page.evaluate(() => window.__flowkeyLastRun.files)).toEqual([
    "file-md",
  ]);
  expect(await page.evaluate(() => window.__flowkeyLastRun.text)).toBe(
    "请查看这些文件。",
  );
  await expect(page.locator(".fk-message .fk-file-chip")).toContainText(
    "说明.md",
  );
  await page.reload();
  await page
    .getByRole("button", { name: "请查看这些文件。", exact: true })
    .click();
  await expect(page.locator(".fk-message .fk-file-chip")).toContainText(
    "说明.md",
  );
  // Edits and retries reuse the original attachments without touching a new draft.
  await page.getByLabel("输入消息").fill("保留未发送的草稿");
  await page.getByLabel("输入消息").evaluate((input) => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(
      new File([new Uint8Array([137, 80, 78, 71])], "draft.png", {
        type: "image/png",
      }),
    );
    input.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await expect(page.getByRole("group", { name: "待发送图片" })).toBeVisible();
  await page.getByRole("button", { name: "编辑后重发", exact: true }).click();
  await expect(page.getByLabel("编辑已发送消息")).toHaveValue(
    "请查看这些文件。",
  );
  await page.screenshot({ path: `${output}/message-editor.png` });
  await page.getByLabel("编辑已发送消息").fill("附件重发失败测试");
  await page.getByRole("button", { name: "发送修改", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "重试这条消息" }),
  ).toBeEnabled();
  expect(await page.evaluate(() => window.__flowkeyLastRun.text)).toBe(
    "附件重发失败测试",
  );
  expect(await page.evaluate(() => window.__flowkeyLastRun.files)).toEqual([
    "file-md",
  ]);
  expect(await page.evaluate(() => window.__flowkeyLastRun.images)).toEqual([]);
  await expect(page.getByRole("group", { name: "待发送图片" })).toBeVisible();
  await expect(page.getByLabel("输入消息")).toHaveValue("保留未发送的草稿");
  await page
    .getByRole("button", { name: "重试这条消息" })
    .scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${output}/failed-message-edit-retry.png` });
  await page.getByRole("button", { name: "重试这条消息" }).click();
  await expect(page.getByText("附件重试成功", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__flowkeyLastRun.files)).toEqual([
    "file-md",
  ]);
  await expect(page.getByLabel("输入消息")).toHaveValue("保留未发送的草稿");
  await expect(page.locator(".fk-message.user")).toHaveCount(3);
  await page.getByRole("button", { name: /新建对话/ }).click();
  await page.getByRole("button", { name: "添加文件", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "选择提示词", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "管理 Skills", exact: true }),
  ).toHaveCount(0);
  await page.getByLabel("输入消息").evaluate((input) => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(
      new File([new Uint8Array([137, 80, 78, 71])], "paste.png", {
        type: "image/png",
      }),
    );
    input.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await expect(page.getByRole("img", { name: "图片附件" })).toBeVisible();
  const preview = await page
    .getByRole("group", { name: "待发送图片" })
    .boundingBox();
  const editor = await page.getByLabel("输入消息").boundingBox();
  expect(preview.y + preview.height).toBeLessThanOrEqual(editor.y);
  await page.getByRole("button", { name: "移除图片" }).click();
  await expect(page.getByRole("img", { name: "图片附件" })).toHaveCount(0);
  await page.evaluate(() =>
    sessionStorage.setItem("next-file", "D:/Test/说明.md"),
  );
  await page.getByRole("button", { name: "添加文件", exact: true }).click();
  await expect(page.getByRole("group", { name: "待发送文件" })).toBeVisible();
  await page.getByLabel("输入消息").evaluate((input) => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(
      new File([new Uint8Array([137, 80, 78, 71])], "paste.png", {
        type: "image/png",
      }),
    );
    input.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await expect(
    page.getByRole("button", { name: "发送消息", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.getByRole("heading", { name: "项目概览" })).toBeVisible();
  const sentMessage = page.locator(".fk-message.user").last();
  await expect(
    sentMessage.locator(
      ".fk-message-body .fk-attached-image, .fk-message-body .fk-file-chip",
    ),
  ).toHaveCount(0);
  await expect(
    sentMessage.locator(".fk-message-attachments > :first-child"),
  ).toHaveClass("fk-file-chip");
  await expect(
    sentMessage.locator(".fk-message-attachments > :nth-child(2)"),
  ).toHaveClass("fk-attached-image");
  await expect(
    sentMessage.getByRole("button", { name: "编辑后重发" }),
  ).toHaveText("");
  await sentMessage.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: `${output}/ordered-attachments-outside-bubble.png`,
  });
  const codeBlock = page.locator(".fk-message.assistant .fk-code").first();
  const codeGap = await codeBlock.evaluate((node) => {
    const previous = node.previousElementSibling;
    return previous
      ? node.getBoundingClientRect().top -
          previous.getBoundingClientRect().bottom
      : 0;
  });
  expect(codeGap).toBeLessThanOrEqual(14);
  await expect(page.locator(".fk-prose br")).toHaveCount(0);
  expect(await page.evaluate(() => window.__flowkeyLastRun.images)).toEqual([
    "fixture-image",
  ]);
  await page.reload();
  await page
    .getByRole("button", { name: "请查看这些文件。", exact: true })
    .nth(1)
    .click();
  await expect(page.getByRole("img", { name: "图片附件" })).toBeVisible();
  await page.getByRole("button", { name: /新建对话/ }).click();
  await page.keyboard.press("Control+Shift+M");
  await page.getByRole("button", { name: "选择模型", exact: true }).click();
  await page.getByRole("button", { name: "gpt-5.4", exact: true }).click();
  await page.getByRole("slider", { name: "推理强度" }).fill("3");
  await expect(page.getByRole("slider", { name: "推理强度" })).toHaveAttribute(
    "aria-valuetext",
    "高",
  );
  await page.screenshot({ path: `${output}/reasoning-slider.png` });
  await page.getByRole("button", { name: "重置推理强度" }).click();
  await expect(page.getByRole("slider", { name: "推理强度" })).toHaveValue("2");
  await page.getByRole("slider", { name: "推理强度" }).press("ArrowRight");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "模型与推理强度" }),
  ).toContainText("gpt-5.4");
  await page.getByRole("button", { name: "请求批准", exact: true }).click();
  await expect(
    page.getByText("应如何批准 FlowKey 操作？", { exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: `${output}/permission-modes.png` });
  await page.evaluate(() => sessionStorage.setItem("decline-permission", "1"));
  await page.getByRole("button", { name: /^完全访问权限/ }).click();
  await expect(
    page.getByRole("button", { name: "请求批准", exact: true }),
  ).toBeVisible();
  await page.evaluate(() => sessionStorage.removeItem("decline-permission"));
  await page.getByRole("button", { name: "请求批准", exact: true }).click();
  await page.getByRole("button", { name: /^完全访问权限/ }).click();
  await expect(
    page.getByRole("button", { name: "完全访问权限", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "完全访问权限", exact: true }).click();
  await page.getByRole("button", { name: /^帮我批准/ }).click();
  const initialHeight = await page
    .getByLabel("输入消息")
    .evaluate((el) => el.clientHeight);
  await page.getByLabel("输入消息").fill("第一行");
  await page.getByLabel("输入消息").press("Shift+Enter");
  await expect(page.getByLabel("输入消息")).toHaveValue("第一行\n");
  await page.getByLabel("输入消息").fill("多行内容\n".repeat(7));
  expect(
    await page.getByLabel("输入消息").evaluate((el) => el.clientHeight),
  ).toBeGreaterThan(initialHeight);
  await page.getByLabel("输入消息").fill("帮我梳理项目结构");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("正在思考");
  await expect(page.getByRole("status")).not.toContainText("正在连接");
  await expect(page.locator(".fk-work-pending .fk-shimmer")).toBeVisible();
  await page.evaluate(() => window.__finishFlowkeyThinking());
  await expect(page.getByText("正在搜索", { exact: true })).toBeVisible();
  await expect(page.locator(".fk-work-title.fk-shimmer")).toBeVisible();
  await page.evaluate(() => window.__finishFlowkeySearch());
  await expect(
    page.getByRole("status", { name: "正在生成图片" }),
  ).toBeVisible();
  await expect(page.locator(".fk-image-placeholder")).toHaveCSS(
    "animation-name",
    "fk-image-pulse",
  );
  await page.screenshot({ path: `${output}/image-generating.png` });
  await page.evaluate(() => window.__finishFlowkeyImage());
  await expect(
    page.getByRole("img", { name: "生成的图片", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("status", { name: "正在生成图片" })).toHaveCount(
    0,
  );
  await expect(page.getByRole("heading", { name: "项目概览" })).toBeVisible();
  await page.getByText("运行了 2 项操作", { exact: true }).click();
  await expect(page.getByText("正在搜索", { exact: true })).toHaveCount(0);
  await expect(page.getByText("已搜索", { exact: true })).toHaveCount(1);
  await expect(
    page.getByText("docs/项目概览.md", { exact: true }),
  ).toBeVisible();
  const reply = page.locator(".fk-message.assistant");
  await expect(reply).toContainText(
    /我先检查目录。.*已搜索.*已运行命令.*已编辑 1 个文件.*已经梳理了项目结构。/s,
  );
  await page.getByText("已运行命令", { exact: true }).click();
  await expect(page.getByText("构建完成", { exact: true })).toBeVisible();
  await page.getByText("查看文件改动", { exact: true }).click();
  await expect(page.getByText("+项目说明", { exact: false })).toBeVisible();
  await expect(page.locator(".fk-robot-scene")).toHaveCount(0);
  expect(
    await page.evaluate(() => window.__flowkeyLastRun.reasoningEffort),
  ).toBe("high");
  expect(await page.evaluate(() => window.__flowkeyLastRun.model)).toBe(
    "gpt-5.4",
  );
  expect(
    await page.evaluate(() => window.__flowkeyLastRun.permissionMode),
  ).toBe("auto");
  const resultLink = page.getByRole("link", { name: "打开小游戏" });
  await expect(page.locator(".fk-main")).toHaveCSS("background-image", "none");
  await expect(resultLink).toHaveCSS("color", "rgb(9, 105, 218)");
  await resultLink.evaluate((node) =>
    node.scrollIntoView({ block: "center", behavior: "instant" }),
  );
  await resultLink.click({ button: "right" });
  await expect(page.getByRole("menu", { name: "文件操作" })).toBeVisible();
  await page.screenshot({ path: `${output}/file-context-menu.png` });
  await page.getByRole("menuitem", { name: "在资源管理器中打开" }).click();
  expect(await page.evaluate(() => window.__flowkeyLastOpened.action)).toBe(
    "reveal",
  );
  await resultLink.click();
  expect(await page.evaluate(() => window.__flowkeyLastOpened.target)).toBe(
    "D:/Test/My Game/index.html",
  );
  await page.getByRole("link", { name: "D:\\Test\\index.html:1" }).click();
  expect(await page.evaluate(() => window.__flowkeyLastOpened.target)).toBe(
    "D:\\Test\\index.html:1",
  );
  await page.screenshot({ path: `${output}/conversation.png` });
  await page.reload();
  await page
    .getByRole("button", { name: "帮我梳理项目结构", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "项目概览" })).toBeVisible();
  await expect(
    page.getByRole("img", { name: "生成的图片", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("已运行命令", { exact: true })).toHaveCount(1);
  await expect(page.getByRole("link", { name: "打开小游戏" })).toBeVisible();
  await expect(
    page.getByText("docs/项目概览.md", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "新建对话" }).click();
  await page.getByLabel("输入消息").fill("生成小猫的了，简笔画");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(
    page.getByRole("status", { name: "正在准备图片素材…" }),
  ).toBeVisible();
  await expect(page.locator(".fk-image-placeholder")).toHaveCSS(
    "animation-name",
    "fk-image-pulse",
  );
  const firstOpacity = await page
    .locator(".fk-image-placeholder")
    .evaluate((element) => getComputedStyle(element).opacity);
  await expect
    .poll(() =>
      page
        .locator(".fk-image-placeholder")
        .evaluate((element) => getComputedStyle(element).opacity),
    )
    .not.toBe(firstOpacity);
  await page.screenshot({ path: `${output}/cat-request-placeholder.png` });
  await page.evaluate(() => window.__finishCatImage());
  await expect(page.locator(".fk-image-frame.is-loaded img")).toBeVisible();
  const completedFrame = await page.locator(".fk-image-frame").boundingBox();
  const completedImage = await page
    .locator(".fk-image-frame img")
    .boundingBox();
  expect(completedImage.width).toBeCloseTo(completedFrame.width, 0);
  expect(completedImage.height).toBeCloseTo(completedFrame.height, 0);
  await expect(page.locator(".fk-image-generation-label")).toHaveCount(0);
  expect(completedFrame.height / completedFrame.width).toBeCloseTo(
    1600 / 900,
    1,
  );
  await page.screenshot({ path: `${output}/portrait-image-fitted-frame.png` });
  await expect(page.locator(".fk-image-placeholder")).toHaveCount(0);
  await page.getByRole("button", { name: "新建对话" }).click();
  await page.getByLabel("输入消息").evaluate((input) => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(
      new File([new Uint8Array([137, 80, 78, 71])], "reference.png", {
        type: "image/png",
      }),
    );
    input.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await expect(page.getByRole("group", { name: "待发送图片" })).toBeVisible();
  await page.getByLabel("输入消息").fill("生成图片测试限流");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "换用 gpt-image-2 重试" }),
  ).toBeEnabled();
  const failedImage = await page.locator(".fk-image-failure").boundingBox();
  expect(failedImage.height).toBeLessThan(100);
  await page.getByRole("button", { name: "换用 gpt-image-2 重试" }).click();
  await expect(
    page.getByText("备用模型出图成功", { exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => window.__flowkeyLastRun.model)).toBe(
    "gpt-image-2",
  );
  expect(await page.evaluate(() => window.__flowkeyLastRun.images)).toEqual([
    "fixture-image",
  ]);
  await expect(
    page.getByRole("button", { name: "模型与推理强度" }),
  ).toContainText("gpt-5.4");
  await page.screenshot({ path: `${output}/rate-limit-alternative.png` });
  // Two real UI conversations with overlapping output and approval IDs must stay isolated.
  await page.getByRole("button", { name: "新建对话" }).click();
  await page.getByLabel("输入消息").fill("并行任务A");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toContainText("并行任务A");
  await page
    .getByRole("button", { name: "帮我梳理项目结构", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "项目概览" })).toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await page.getByLabel("输入消息").fill("保留在历史对话中的草稿");
  await page.getByRole("button", { name: "新建对话" }).click();
  await page.getByLabel("输入消息").fill("并行任务B");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toContainText("并行任务B");
  await expect(page.locator(".fk-message.assistant")).toContainText(
    "并行任务B的独立回复",
  );
  await expect(page.locator(".fk-message.assistant")).not.toContainText(
    "并行任务A的独立回复",
  );
  await page.getByRole("button", { name: "仅允许这一次", exact: true }).click();
  expect(await page.evaluate(() => window.__lastFlowControl.runId)).toBe(
    await page.evaluate(() => window.__parallelRuns["并行任务B"].run.id),
  );
  await page.getByRole("button", { name: "停止任务", exact: true }).click();
  await expect(page.getByText("任务已中断", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "并行任务A", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toContainText("并行任务A");
  await expect(page.locator(".fk-message.assistant")).toContainText(
    "并行任务A的独立回复",
  );
  await page.screenshot({ path: `${output}/parallel-conversations.png` });
  await page.evaluate(() => window.__parallelRuns["并行任务A"].finish());
  await expect(page.locator(".fk-message.assistant")).toContainText(
    "并行任务A已完成",
  );
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await page
    .getByRole("button", { name: "帮我梳理项目结构", exact: true })
    .click();
  await expect(page.getByLabel("输入消息")).toHaveValue(
    "保留在历史对话中的草稿",
  );
  await page.getByRole("button", { name: "FlowKey 设置" }).click();
  await expect(page.getByText("2,840", { exact: true })).toBeVisible();
  await page.screenshot({ path: `${output}/statistics.png` });
  await expect(page.getByRole("dialog")).not.toContainText("成本");
  await page.getByRole("button", { name: "提示词管理", exact: true }).click();
  await page.getByRole("button", { name: "新建提示词" }).click();
  await page.getByLabel("提示词名称").fill("代码审查");
  await page
    .getByLabel("提示词内容")
    .fill("请检查代码中的实际问题，并说明验证方法。");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("代码审查", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Skill 市场", exact: true }).click();
  await expect(page.getByRole("button", { name: "导入 ZIP" })).toBeVisible();
  await page.getByRole("button", { name: "卡密兑换", exact: true }).click();
  const cards = page.getByLabel("已兑换卡密").locator(".fk-credit-card");
  await expect(cards).toHaveCount(1);
  const singleCardWidth = (await cards.first().boundingBox()).width;
  const cardBounds = await cards.first().boundingBox();
  const artBounds = await cards.first().locator(".fk-card-art").boundingBox();
  expect(Math.abs(cardBounds.width - artBounds.width)).toBeLessThanOrEqual(2);
  expect(Math.abs(cardBounds.height - artBounds.height)).toBeLessThanOrEqual(2);
  await expect(cards.first().locator(".fk-card-art")).toHaveCSS(
    "object-fit",
    "cover",
  );
  await page.screenshot({ path: `${output}/single-card.png` });
  await page.getByRole("button", { name: "添加卡密", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "添加卡密", exact: true }),
  ).toBeVisible();
  await page
    .getByLabel("卡密", { exact: true })
    .fill("FlowKey_专业组_100_hp-second-fixture");
  await page.getByRole("button", { name: "卡面 6", exact: true }).click();
  await page.getByRole("button", { name: "验证并开始使用" }).click();
  await expect(cards).toHaveCount(2);
  expect((await cards.first().boundingBox()).width).toBe(singleCardWidth);
  await expect(cards.last()).toContainText("FlowKey_专业组");
  await expect(cards.last()).toContainText("额度 100");
  await expect(
    cards.last().getByRole("button", { name: "使用 FlowKey_专业组" }),
  ).toHaveAttribute("aria-pressed", "true");
  await cards
    .first()
    .getByRole("button", { name: /^使用 / })
    .click();
  await expect(cards.first()).toContainText("当前使用");
  await cards.last().getByRole("button", { name: "编辑", exact: true }).click();
  await expect(page.getByLabel("卡密", { exact: true })).toHaveAttribute(
    "type",
    "password",
  );
  await page.getByRole("button", { name: "查看卡密", exact: true }).click();
  await expect(page.getByLabel("卡密", { exact: true })).toHaveValue(
    "FlowKey_专业组_100_hp-second-fixture",
  );
  await expect(
    page.getByRole("button", { name: "卡面 6", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("卡密", { exact: true }).fill("bad");
  await page.getByRole("button", { name: "保存更新", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    "卡密格式不正确",
  );
  await expect(page.locator(".fk-credit-card").last()).toContainText(
    "额度 100",
  );
  await page
    .getByLabel("卡密", { exact: true })
    .fill("FlowKey_专业组_200_hp-updated-fixture");
  await page.getByRole("button", { name: "卡面 3", exact: true }).click();
  await page.getByRole("button", { name: "保存更新", exact: true }).click();
  await expect(cards).toHaveCount(2);
  await expect(cards.last()).toContainText("额度 200");
  await page.screenshot({ path: `${output}/cards.png` });
  await page.reload();
  await page.getByRole("button", { name: "FlowKey 设置", exact: true }).click();
  await page.getByRole("button", { name: "卡密兑换", exact: true }).click();
  await expect(cards.last()).toContainText("额度 200");
  await cards.last().getByRole("button", { name: "编辑", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "卡面 3", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await cards.last().getByRole("button", { name: "删除", exact: true }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("当前使用");
  await page.getByRole("button", { name: "关闭设置", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "购买卡密", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "FlowKey 设置", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "购买卡密", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(
    "qmb3568-shop.cpolar.cn",
  );
  await page.getByRole("button", { name: "通用与关于", exact: true }).click();
  const startup = page.getByRole("switch", { name: "开机自启", exact: true });
  const tray = page.getByRole("switch", {
    name: "关闭时最小化到托盘",
    exact: true,
  });
  await expect(startup).toHaveAttribute("aria-checked", "false");
  await expect(tray).toHaveAttribute("aria-checked", "true");
  await startup.click();
  await expect(startup).toHaveAttribute("aria-checked", "true");
  await tray.click();
  await expect(tray).toHaveAttribute("aria-checked", "false");
  await page.getByRole("button", { name: "使用统计", exact: true }).click();
  await page.getByRole("button", { name: "通用与关于", exact: true }).click();
  await expect(startup).toHaveAttribute("aria-checked", "true");
  await expect(tray).toHaveAttribute("aria-checked", "false");
  await page.evaluate(() => sessionStorage.setItem("preference-failure", "1"));
  await startup.click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    "无法更新窗口设置",
  );
  await expect(startup).toHaveAttribute("aria-checked", "true");
  await page.evaluate(() => sessionStorage.removeItem("preference-failure"));
  await page.getByRole("button", { name: "关闭错误", exact: true }).click();
  await tray.click();
  await expect(tray).toHaveAttribute("aria-checked", "true");
  await page.screenshot({ path: `${output}/window-preferences.png` });
  await expect(page.getByRole("dialog")).not.toContainText("GitHub");
  await expect(
    page.getByRole("button", { name: "打开 GitHub 发布页" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "软件升级", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Gitee");
  await page.getByRole("button", { name: "打开发布页", exact: true }).click();
  expect(await page.evaluate(() => window.__flowkeyUpdateOpened)).toBe(
    "flow_open_latest_release",
  );
  await page.getByRole("button", { name: "检查更新", exact: true }).click();
  await expect(page.getByText("FlowKey 1.1.0", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "下载更新", exact: true }).click();
  expect(await page.evaluate(() => window.__flowkeyUpdateOpened)).toBe(
    "flow_open_release",
  );
  await page.evaluate(() => sessionStorage.setItem("update-offline", "1"));
  await page.getByRole("button", { name: "检查更新", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    "无法连接更新服务",
  );
  await expect(
    page.getByRole("button", { name: "下载更新", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "通用与关于", exact: true }).click();
  await page.getByLabel("外观", { exact: true }).selectOption("dark");
  await page.screenshot({ path: `${output}/dark-settings.png` });
  await page.getByRole("button", { name: "关闭设置" }).click();
  await page.setViewportSize({ width: 900, height: 680 });
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
  await page.screenshot({ path: `${output}/compact.png` });
  await page.getByRole("button", { name: /新建对话/ }).click();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator(".fk-robot-scene.is-ready canvas")).toBeVisible();
  await page.screenshot({ path: `${output}/dark-home-compact.png` });
  await page.keyboard.press("Control+Shift+M");
  await page.screenshot({ path: `${output}/dark-reasoning-slider.png` });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "请求批准", exact: true }).click();
  await page.screenshot({ path: `${output}/dark-permission-modes.png` });
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 680, height: 680 });
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
  await expect(page.getByLabel("输入消息")).toBeInViewport();
  await page.screenshot({ path: `${output}/small-home.png` });
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      if (String(kind).includes("webgl")) return null;
      return original.call(this, kind, ...args);
    };
  });
  await page.reload();
  await expect(
    page.getByRole("button", { name: "请求批准", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".fk-robot-fallback")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "今天，我们一起完成什么？" }),
  ).toBeVisible();
  await page.screenshot({ path: `${output}/no-webgl.png` });
  await page.getByLabel("输入消息").fill("没有 WebGL 也能正常聊天");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.getByRole("heading", { name: "项目概览" })).toBeVisible();
  await page.getByRole("button", { name: "FlowKey 设置" }).click();
  await page.getByRole("button", { name: "卡密兑换", exact: true }).click();
  await page.getByRole("button", { name: "删除", exact: true }).click();
  await expect(
    page.getByText("还没有卡密，点击右上角加号添加。", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "关闭设置", exact: true }).click();
  await page.getByRole("button", { name: /新建对话/ }).click();
  await expect(
    page.getByRole("heading", { name: "今天，我们一起完成什么？" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "兑换卡密", exact: true }),
  ).toBeVisible();
  expect(externalRequests).toEqual([]);
  console.log(
    JSON.stringify({
      result: "passed",
      activation: true,
      chat: true,
      history_reload: true,
      statistics: true,
      prompts: true,
      skills: true,
      theme: true,
      local_robot: true,
      webgl_fallback: true,
      reduced_motion: true,
      output,
    }),
  );
} finally {
  await browser.close();
  await server.close();
}
