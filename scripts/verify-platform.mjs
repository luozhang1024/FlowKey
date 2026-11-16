// Full browser/API flow using isolated disposable accounts, database and service ports.
import { chromium, expect } from "@playwright/test";
import { createServer } from "vite";
import { createServer as createNetServer } from "node:net";
import { once } from "node:events";
import { spawn, execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createHmac } from "node:crypto";

async function freePort() {
  const probe = createNetServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((done) => probe.close(done));
  return port;
}
function totp() {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const hash = createHmac("sha1", Buffer.from("48656c6c6f21deadbeef", "hex"))
    .update(bytes)
    .digest();
  const offset = hash.at(-1) & 15;
  return String((hash.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(
    6,
    "0",
  );
}

const [webPort, apiPort] = await Promise.all([freePort(), freePort()]);
const temporary = await mkdtemp(join(tmpdir(), "edge-platform-"));
const output = resolve("build/platform-verification");
await mkdir(output, { recursive: true });
const env = {
  ...process.env,
  EDGE_DATABASE: join(temporary, "test.sqlite3"),
  EDGE_LOCAL_AUTH: "true",
  EDGE_ADMIN_TOTP_SECRET: "JBSWY3DPEHPK3PXP",
  EDGE_ADMIN_MFA_REQUIRED: "false",
  EDGE_MANUAL_QR_URL: "https://example.invalid/test-only.png",
  EDGE_ORIGINS: `http://127.0.0.1:${webPort}`,
  EDGE_SANDBOX_SECRET: "test-only-secret",
  EDGE_SEED_DEFAULT_PLANS: "true",
};
execFileSync(
  "python",
  [
    "-c",
    `from backend.db import Database
from backend.config import Settings
from backend.security import uid, hash_password, now
with Database(Settings().database).connect() as db:
    db.execute("INSERT INTO users VALUES (?,?,?,?,?,?)", (uid(), 'local:admin@example.test', 'admin@example.test', hash_password('test-password-1234'), 'admin', now()))
`,
  ],
  { env, windowsHide: true },
);
const backend = spawn(
  "python",
  [
    "-m",
    "uvicorn",
    "backend.app:app",
    "--host",
    "127.0.0.1",
    "--port",
    String(apiPort),
    "--no-access-log",
  ],
  { env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
);
let serverLogs = "";
backend.stderr.on("data", (chunk) => {
  serverLogs += chunk;
});
const server = await createServer({
  server: { host: "127.0.0.1", port: webPort, strictPort: true },
});
let browser;
try {
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      if ((await fetch(`http://127.0.0.1:${apiPort}/health`)).ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((done) => setTimeout(done, 250));
  }
  if (!ready) throw new Error(`Backend failed to start: ${serverLogs}`);
  await server.listen();
  browser = await chromium.launch({
    channel: process.platform === "win32" ? "msedge" : undefined,
  });
  const userContext = await browser.newContext({
    viewport: { width: 1180, height: 790 },
  });
  const adminContext = await browser.newContext({
    viewport: { width: 1180, height: 790 },
  });
  for (const context of [userContext, adminContext]) {
    await context.addInitScript(
      (url) => localStorage.setItem("edge-platform-url", url),
      `http://127.0.0.1:${apiPort}`,
    );
  }
  const user = await userContext.newPage();
  const admin = await adminContext.newPage();
  const errors = [];
  for (const page of [user, admin])
    page.on("pageerror", (error) => errors.push(error.message));
  await admin.goto(`http://127.0.0.1:${webPort}/admin.html`);
  await expect(admin.getByRole("tab", { name: "注册账号" })).toHaveCount(0);
  await admin.getByLabel("邮箱", { exact: true }).fill("admin@example.test");
  await admin.getByLabel("密码（至少 12 位）").fill("test-password-1234");
  await admin
    .getByRole("button", { name: "登录并进入工作台", exact: true })
    .click();
  await expect(
    admin.getByRole("heading", { name: "数据概览", exact: true }),
  ).toBeVisible();
  await expect(admin.getByLabel("操作动态验证码")).toHaveCount(0);
  await admin.getByRole("button", { name: "收款设置", exact: true }).click();
  await expect(admin.getByLabel("微信支付图片地址")).toHaveValue(
    env.EDGE_MANUAL_QR_URL,
  );
  await admin
    .getByLabel("付款说明", { exact: true })
    .fill("请附订单号并联系管理员核对到账。");
  await admin.getByRole("button", { name: "保存收款设置" }).click();
  await expect(admin.getByRole("status")).toContainText("收款设置已保存");
  const alipay = admin.getByRole("img", { name: "支付宝收款码" });
  await expect(alipay).toBeVisible();
  await expect
    .poll(() => alipay.evaluate((img) => img.naturalWidth))
    .toBeGreaterThan(0);
  await user.goto(`http://127.0.0.1:${webPort}/account.html`);
  await expect(
    user.getByRole("heading", { name: "创建你的账号" }),
  ).toBeVisible();
  await expect(user.getByRole("heading", { name: "我的订阅" })).toHaveCount(0);
  await user.screenshot({
    path: join(output, "startup-register.png"),
    fullPage: true,
  });
  await user.getByLabel("邮箱", { exact: true }).fill("friend@example.test");
  await user.getByLabel("密码（至少 12 位）").fill("test-password-1234");
  await user.getByLabel("确认密码").fill("test-password-1234");
  await user.getByRole("button", { name: "注册账号", exact: true }).click();
  await expect(
    user.getByText("注册成功，请使用刚注册的账号登录。", { exact: true }),
  ).toBeVisible();
  await expect(user.getByRole("heading", { name: "我的订阅" })).toHaveCount(0);
  await user.getByLabel("密码（至少 12 位）").fill("test-password-1234");
  await user
    .getByRole("button", { name: "登录并进入工作台", exact: true })
    .click();
  for (const tier of ["Plus", "Pro", "Max"])
    await expect(
      user.getByRole("button", { name: `订阅 ${tier}`, exact: true }),
    ).toBeVisible();
  const plusCard = user
    .locator(".subscription-plan")
    .filter({ has: user.getByRole("heading", { name: "Plus", exact: true }) });
  await expect(plusCard).toContainText("¥29.00");
  // Change pricing while the customer's existing page stays open.
  await admin.getByRole("button", { name: "套餐管理", exact: true }).click();
  await admin
    .locator("tbody tr")
    .filter({ hasText: "Plus" })
    .getByRole("button", { name: "编辑套餐" })
    .click();
  await admin.getByLabel("价格（元）", { exact: true }).fill("39.00");
  await admin.getByRole("button", { name: "保存并上架" }).click();
  await expect(admin.getByRole("status")).toContainText("套餐已保存并上架");
  await user.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(plusCard).toContainText("¥39.00");
  await user.screenshot({
    path: join(output, "three-subscription-tiers.png"),
    fullPage: true,
  });
  await user.getByRole("button", { name: "订阅 Plus", exact: true }).click();
  await expect(user.getByRole("img", { name: "收款二维码" })).toBeVisible();
  const orderId = await user.locator(".subscription-order-id").textContent();
  await user.screenshot({
    path: join(output, "pending-order.png"),
    fullPage: true,
  });

  await admin.getByRole("button", { name: "用户管理", exact: true }).click();
  await admin
    .locator("tbody tr")
    .filter({ hasText: "friend@example.test" })
    .getByRole("button", { name: "查看详情" })
    .click();
  const detail = admin.getByRole("dialog", { name: "用户详情", exact: true });
  await expect(detail).toContainText("friend@example.test");
  await expect(detail).toContainText(orderId);
  await expect(detail).toContainText("¥39.00");
  await expect(detail).toContainText("登录设备");
  await admin.getByRole("button", { name: "关闭用户详情" }).click();
  await admin.getByRole("button", { name: "订单管理", exact: true }).click();
  await admin.getByRole("button", { name: "刷新数据" }).click();
  await admin
    .locator("tbody tr")
    .filter({ hasText: "friend@example.test" })
    .getByRole("button", { name: "核对到账" })
    .click();
  await admin.getByLabel("收款交易流水号").fill("test-bank-reference");
  await admin.getByLabel("实际到账金额（元）").fill("39.00");
  await admin.getByRole("button", { name: "确认到账并开通" }).click();
  await expect(
    admin.locator("tbody tr").filter({ hasText: "friend@example.test" }),
  ).toContainText("已开通");
  await user.getByRole("button", { name: "查询订单状态" }).click();
  await expect(user.locator(".subscription-metrics")).toContainText("100,000");
  await expect(user.locator(".subscription-metrics")).toContainText("Plus");
  await user.screenshot({
    path: join(output, "subscription-active.png"),
    fullPage: true,
  });
  await admin.screenshot({
    path: join(output, "admin-orders.png"),
    fullPage: true,
  });

  // Use the actual API to verify signed automatic notification and duplicate delivery.
  const tokenResponse = await fetch(`http://127.0.0.1:${apiPort}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "friend@example.test",
      password: "test-password-1234",
      device_key: "sandbox-e2e",
    }),
  });
  const tokens = await tokenResponse.json();
  const authHeaders = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${tokens.access_token}`,
  };
  const catalog = await (
    await fetch(`http://127.0.0.1:${apiPort}/plans`)
  ).json();
  const sandboxOrder = await (
    await fetch(`http://127.0.0.1:${apiPort}/orders`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        plan_id: catalog.find((p) => p.name === "Plus").id,
        channel: "sandbox",
        idempotency_key: "sandbox-e2e-order-key",
        intent: "renewal",
      }),
    })
  ).json();
  const body = JSON.stringify({
    merchant: "edge-sandbox",
    timestamp: Math.floor(Date.now() / 1000),
    order_id: sandboxOrder.id,
    transaction_id: "sandbox-e2e-tx",
    amount_cents: 3900,
    currency: "CNY",
    status: "success",
  });
  const signature = createHmac("sha256", env.EDGE_SANDBOX_SECRET)
    .update(body)
    .digest("hex");
  for (let repeat = 0; repeat < 2; repeat++) {
    const response = await fetch(
      `http://127.0.0.1:${apiPort}/payments/sandbox/notify`,
      {
        method: "POST",
        body,
        headers: {
          "Content-Type": "application/json",
          "X-Payment-Signature": signature,
        },
      },
    );
    expect(response.status).toBe(200);
  }
  const summary = await (
    await fetch(`http://127.0.0.1:${apiPort}/subscription`, {
      headers: authHeaders,
    })
  ).json();
  expect(summary.balance).toBe(200000);
  const storage = await user.evaluate(() => JSON.stringify(localStorage));
  expect(storage).not.toContain("access_token");
  expect(storage).not.toContain("refresh_token");
  // A full reload requires login, and the same installation reuses its device binding.
  await user.reload();
  await expect(
    user.getByRole("button", { name: "注册账号", exact: true }),
  ).toBeVisible();
  await user.setViewportSize({ width: 390, height: 844 });
  await user.screenshot({
    path: join(output, "mobile-login.png"),
    fullPage: true,
  });
  expect(
    await user.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
  console.log(
    JSON.stringify({
      result: "passed",
      manual_order: orderId,
      sandbox_idempotent: true,
      screenshots: output,
    }),
  );
} finally {
  if (browser) await browser.close();
  await server.close();
  backend.kill();
  if (backend.exitCode === null) await once(backend, "exit");
  await rm(temporary, { recursive: true, force: true });
}
