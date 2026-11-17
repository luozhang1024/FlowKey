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
let browser;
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
    page.getByRole("heading", { name: "让想法，变成现实。" }),
  ).toBeVisible({ timeout: 90000 });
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
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ result: "passed", output }));
} finally {
  if (browser) await browser.close().catch(() => {});
  try {
    execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
  } catch {}
}
