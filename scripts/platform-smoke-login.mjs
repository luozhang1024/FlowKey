// Real isolated account service for the packaged WebView2 workflow.
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { join } from "node:path";
import { expect } from "@playwright/test";

export async function startSmokePlatform(output) {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((done) => probe.close(done));
  const url = `http://127.0.0.1:${port}`;
  const service = spawn(
    "python",
    [
      "-m",
      "uvicorn",
      "backend.app:app",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--no-access-log",
    ],
    {
      env: {
        ...process.env,
        EDGE_DATABASE: join(output, "platform.sqlite3"),
        EDGE_LOCAL_AUTH: "true",
        EDGE_SEED_DEFAULT_PLANS: "true",
        EDGE_SANDBOX_SECRET: "",
        EDGE_ORIGINS:
          "tauri://localhost,http://tauri.localhost,https://tauri.localhost",
        EDGE_OIDC_ISSUER: "",
        EDGE_OIDC_CLIENT_ID: "",
      },
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let diagnostics = "";
  service.stderr.on("data", (chunk) => {
    diagnostics += chunk;
  });
  async function close() {
    if (service.exitCode === null) {
      service.kill();
      await once(service, "exit");
    }
  }
  try {
    await expect
      .poll(
        async () => {
          try {
            return (await fetch(url + "/health")).ok;
          } catch {
            return false;
          }
        },
        { timeout: 20000 },
      )
      .toBe(true);
    return { url, close };
  } catch (error) {
    await close();
    throw new Error(String(error) + diagnostics);
  }
}

export async function signIntoSmokePlatform(page, url, output) {
  await expect(
    page.getByRole("heading", { name: "创建你的账号", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "打开导航", exact: true }),
  ).toHaveCount(0);
  await page.screenshot({
    path: join(output, "startup-register.png"),
    fullPage: true,
  });
  await page.getByText("平台连接设置", { exact: true }).click();
  await page.getByLabel("平台 API 地址", { exact: true }).fill(url);
  await page.getByRole("button", { name: "连接平台", exact: true }).click();
  await expect(page.getByText("账号服务已连接", { exact: true })).toBeVisible();
  await page
    .getByLabel("邮箱", { exact: true })
    .fill("desktop-smoke@example.test");
  await page
    .getByLabel("密码（至少 12 位）", { exact: true })
    .fill("desktop-test-password-1234");
  await page
    .getByLabel("确认密码", { exact: true })
    .fill("desktop-test-password-1234");
  await page.getByRole("button", { name: "注册账号", exact: true }).click();
  await expect(
    page.getByText("注册成功，请使用刚注册的账号登录。", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "打开导航", exact: true }),
  ).toHaveCount(0);
  await page
    .getByLabel("密码（至少 12 位）", { exact: true })
    .fill("desktop-test-password-1234");
  await page
    .getByRole("button", { name: "登录并进入工作台", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "打开导航", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "我的订阅", exact: true }).click();
  for (const name of ["Plus", "Pro", "Max"])
    await expect(
      page.getByRole("button", { name: "订阅 " + name, exact: true }),
    ).toBeVisible();
  await page.screenshot({
    path: join(output, "three-subscription-tiers.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "← 返回唱片台", exact: true }).click();
  // Give only this disposable smoke account an active Max subscription for native edits.
  execFileSync(
    "python",
    [
      "-c",
      `
import json, sqlite3
from backend.app import plan_json, grant_order
from backend.security import now, uid
with sqlite3.connect(__import__('os').environ['EDGE_DATABASE']) as db:
    db.row_factory=sqlite3.Row
    user=db.execute("SELECT id FROM users WHERE email='desktop-smoke@example.test'").fetchone()[0]
    plan=plan_json(db.execute("SELECT * FROM plans WHERE id='default-max-v1'").fetchone())
    order=uid()
    db.execute('INSERT INTO orders VALUES (?,?,?,?,?,?,?,?,?,?)',(order,user,uid(),plan['id'],json.dumps(plan),'sandbox','paid_pending_grant',now(),now()+1800,json.dumps({'intent':'purchase'})))
    grant_order(db,order)
`,
    ],
    {
      env: { ...process.env, EDGE_DATABASE: join(output, "platform.sqlite3") },
      windowsHide: true,
      stdio: "pipe",
    },
  );
}
