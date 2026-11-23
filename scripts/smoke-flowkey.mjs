// Real packaged Tauri/WebView2 startup. All user data is isolated under build/.
import { spawn, execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { createServer } from "node:net";
import { once } from "node:events";
import { chromium, expect } from "@playwright/test";
const exe = resolve(process.argv[2] || "src-tauri/target/release/flowkey.exe");
const output = resolve("build/flowkey-desktop-smoke", String(Date.now()));
await mkdir(output, { recursive: true });
const socket = createServer();
socket.listen(0, "127.0.0.1");
await once(socket, "listening");
const port = socket.address().port;
await new Promise((r) => socket.close(r));
const child = spawn(exe, [], {
  windowsHide: true,
  env: {
    ...process.env,
    LOCALAPPDATA: output,
    WEBVIEW2_USER_DATA_FOLDER: join(output, "webview"),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-debugging-address=127.0.0.1`,
  },
  stdio: "ignore",
});
let browser, fixture;
try {
  let endpoint;
  await expect
    .poll(
      async () => {
        try {
          endpoint = (
            await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()
          ).webSocketDebuggerUrl;
          return !!endpoint;
        } catch {
          return false;
        }
      },
      { timeout: 45000 },
    )
    .toBe(true);
  browser = await chromium.connectOverCDP(endpoint);
  let page;
  await expect
    .poll(
      () => {
        page = browser
          .contexts()[0]
          .pages()
          .find(
            (p) =>
              p.url().includes("tauri.localhost") ||
              p.url().includes("tauri://"),
          );
        return !!page;
      },
      { timeout: 20000 },
    )
    .toBe(true);
  await expect(
    page.getByRole("heading", { name: "今天，我们一起完成什么？" }),
  ).toBeVisible({ timeout: 90000 });
  await expect(page.getByLabel("输入消息")).toBeEnabled({ timeout: 90000 });
  await page.screenshot({ path: join(output, "native-activation.png") });
  const snapshot = await page.evaluate(() =>
    window.__TAURI_INTERNALS__.invoke("flow_snapshot"),
  );
  if (snapshot.activated)
    throw new Error("Isolated app unexpectedly activated");
  if (
    snapshot.version !==
    JSON.parse(await readFile("package.json", "utf8")).version
  )
    throw new Error("Wrong native version");
  await page.getByRole("button", { name: "兑换卡密", exact: true }).click();
  await page.getByLabel("卡密", { exact: true }).fill("invalid");
  await page.getByRole("button", { name: "验证并开始使用" }).click();
  await expect(page.getByRole("alert")).toContainText("卡密格式不正确");
  const config = await readFile(
    join(output, "FlowKey/codex/config.toml"),
    "utf8",
  );
  if (
    !config.includes("https://aicodelink.top/v1") ||
    !config.includes("FLOWKEY_API_KEY")
  )
    throw new Error("Private provider config missing");
  const runtime = join(output, "FlowKey/runtime/0.152.1/bin/codex.exe");
  if (
    !execFileSync(runtime, ["--version"], {
      encoding: "utf8",
      windowsHide: true,
    }).includes("0.152.1")
  )
    throw new Error("Native runtime unavailable");
  fixture = spawn(
    "python",
    ["scripts/verify_chat_fixture.py", "--generate-image"],
    {
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
  const fixturePort = await new Promise((resolve, reject) => {
    fixture.stdout.once("data", (data) =>
      resolve(Number(data.toString().trim())),
    );
    fixture.once("error", reject);
  });
  execFileSync("python", ["scripts/seal-test-credential.py"], {
    input: output,
    windowsHide: true,
  });
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "今天，我们一起完成什么？" }),
  ).toBeVisible({ timeout: 90000 });
  // The welcome heading is already visible during offline initialization. Wait
  // until configuration has finished before redirecting requests to loopback.
  await expect(page.getByLabel("输入消息")).toBeEnabled({ timeout: 90000 });
  const configPath = join(output, "FlowKey/codex/config.toml");
  await writeFile(
    configPath,
    (await readFile(configPath, "utf8")).replace(
      "https://aicodelink.top/v1",
      `http://127.0.0.1:${fixturePort}/v1`,
    ),
  );
  await page.getByLabel("输入消息").evaluate((input) => {
    const png = Uint8Array.from(
      atob(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6n3sAAAAASUVORK5CYII=",
      ),
      (c) => c.charCodeAt(0),
    );
    const clipboardData = new DataTransfer();
    clipboardData.items.add(
      new File([png], "native-paste.png", { type: "image/png" }),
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
  await page.getByRole("button", { name: "移除图片" }).click();
  await expect(page.getByRole("img", { name: "图片附件" })).toHaveCount(0);
  await page
    .getByLabel("输入消息")
    .fill("Say hello from FlowKey native smoke test.");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(
    page.getByText("Loopback CLI reply.", { exact: true }),
  ).toBeVisible({ timeout: 60000 });
  await expect(
    page.getByRole("img", { name: "生成的图片", exact: true }),
  ).toBeVisible();
  // Simulate a pre-fix saved message and verify actual native history recovery.
  await page.evaluate(async () => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const snapshot = await invoke("flow_snapshot");
    const conversation = snapshot.conversations[0];
    for (const message of conversation.messages) delete message.generatedImages;
    delete conversation.imageHistoryRecovered;
    await invoke("flow_save", { kind: "conversation", value: conversation });
  });
  await page.reload();
  await expect(page.getByLabel("输入消息")).toBeEnabled({ timeout: 90000 });
  await page
    .getByTitle("Say hello from FlowKey native sm", { exact: true })
    .click();
  await expect(
    page.getByRole("img", { name: "生成的图片", exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: join(output, "native-conversation.png") });
  await page.getByRole("button", { name: "FlowKey 设置" }).click();
  await expect(page.getByText("10", { exact: true })).toBeVisible();
  await page.screenshot({ path: join(output, "native-statistics.png") });
  await writeFile(
    join(output, "report.json"),
    JSON.stringify(
      {
        result: "passed",
        version: snapshot.version,
        offline_initialization: true,
        private_configuration: true,
        invalid_card: true,
        node_required: false,
        native_chat: true,
        native_usage: true,
        native_image_paste_preview_remove: true,
        native_image_generation_and_history_recovery: true,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ result: "passed", output }));
} finally {
  if (fixture) {
    fixture.stdin.end();
    fixture.kill();
  }
  if (browser) await browser.close().catch(() => {});
  try {
    execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
  } catch {}
}
