// Disposable UI/API acceptance flow. Never touches deployed accounts or funds.
import { chromium, expect } from "@playwright/test";
import { createServer } from "vite";
import { spawn, execFileSync } from "node:child_process";
import { createServer as netServer } from "node:net";
import { once } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
async function port() {
  const s = netServer();
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  const p = s.address().port;
  await new Promise((r) => s.close(r));
  return p;
}
const [apiPort, webPort] = await Promise.all([port(), port()]);
const temporary = await mkdtemp(join(tmpdir(), "edge-wallet-ui-"));
const output = resolve("build/wallet-verification");
await mkdir(output, { recursive: true });
const env = {
  ...process.env,
  EDGE_DATABASE: join(temporary, "wallet.sqlite3"),
  EDGE_BILLING_MODE: "wallet",
  EDGE_LOCAL_AUTH: "true",
  EDGE_ADMIN_MFA_REQUIRED: "false",
  EDGE_SEED_DEFAULT_PLANS: "false",
  EDGE_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  EDGE_MANUAL_QR_URL: "payments/manual/qr/wechat",
  EDGE_ORIGINS: `http://127.0.0.1:${webPort}`,
};
execFileSync(
  "python",
  [
    "-c",
    `from backend.db import Database
from backend.config import Settings
from backend.security import uid,hash_password,now
with Database(Settings().database).connect() as db:
 db.execute('INSERT INTO users VALUES (?,?,?,?,?,?)',(uid(),'local:admin@example.test','admin@example.test',hash_password('test-password-1234'),'admin',now()))
`,
  ],
  { env, windowsHide: true, stdio: "pipe" },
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
  { env, windowsHide: true, stdio: "ignore" },
);
const server = await createServer({
  server: { host: "127.0.0.1", port: webPort, strictPort: true },
});
let browser,
  admin,
  user,
  stage = "startup";
try {
  await expect
    .poll(
      async () => {
        try {
          return (await fetch(`http://127.0.0.1:${apiPort}/health`)).ok;
        } catch {
          return false;
        }
      },
      { timeout: 20000 },
    )
    .toBe(true);
  await server.listen();
  browser = await chromium.launch({
    channel: process.platform === "win32" ? "msedge" : undefined,
  });
  const adminContext = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  const userContext = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  for (const c of [adminContext, userContext])
    await c.addInitScript(
      (url) => localStorage.setItem("edge-platform-url", url),
      `http://127.0.0.1:${apiPort}`,
    );
  admin = await adminContext.newPage();
  user = await userContext.newPage();
  const errors = [];
  for (const p of [admin, user])
    p.on("pageerror", (e) => errors.push(e.message));
  stage = "admin login";
  await admin.goto(`http://127.0.0.1:${webPort}/admin.html`);
  await expect(
    admin.getByRole("heading", { name: "欢迎回来", exact: true }),
  ).toBeVisible();
  await admin.screenshot({
    path: join(output, "admin-login.png"),
    fullPage: true,
  });
  await admin.getByLabel("邮箱", { exact: true }).fill("admin@example.test");
  await admin
    .getByLabel("密码（至少 12 位）", { exact: true })
    .fill("test-password-1234");
  await admin
    .getByRole("button", { name: "登录并进入工作台", exact: true })
    .click();
  await expect(
    admin.getByRole("heading", { name: "数据概览", exact: true }),
  ).toBeVisible();
  stage = "model configuration";
  await admin.getByRole("button", { name: "出口节点", exact: true }).click();
  await admin
    .getByLabel("HTTP(S) / SOCKS5 节点地址")
    .fill("socks5://fixture-user:fixture-password@proxy.example.test:1080");
  await admin.getByRole("button", { name: "保存节点", exact: true }).click();
  await expect(
    admin.getByText("状态：已配置。", { exact: false }),
  ).toBeVisible();
  await expect(admin.getByLabel("HTTP(S) / SOCKS5 节点地址")).toHaveValue("");
  await admin.screenshot({
    path: join(output, "admin-egress.png"),
    fullPage: true,
  });
  await admin.getByRole("button", { name: "API 配置", exact: true }).click();
  await admin
    .getByRole("button", { name: "＋ 添加模型 API", exact: true })
    .click();
  const form = admin.getByRole("dialog", { name: "模型 API 配置" });
  await form.getByLabel("显示名称", { exact: true }).fill("Codex 测试模型");
  await form
    .getByLabel("API 基址（含 /v1）", { exact: true })
    .fill("https://upstream.example.test/v1");
  await form
    .getByLabel("上游模型名称", { exact: true })
    .fill("test-code-model");
  await form
    .getByLabel("API 密钥（留空保留原值）", { exact: true })
    .fill("fixture-upstream-secret");
  await form.getByLabel("发布状态", { exact: true }).selectOption("true");
  await form.getByRole("button", { name: "保存配置", exact: true }).click();
  await expect(form).toHaveCount(0);
  // Discounted prices are computed and persisted by the API, including edits after reload.
  await admin.getByRole("button", { name: "编辑", exact: true }).click();
  await form.getByLabel("计价方式", { exact: true }).selectOption("discount");
  await expect(
    form.getByLabel("销售折扣（折，5 表示五折）", { exact: true }),
  ).toHaveValue("5");
  await form.getByLabel("基准价格币种", { exact: true }).selectOption("USD");
  await form
    .getByLabel("换算汇率（1 单位外币兑人民币）", { exact: true })
    .fill("7");
  await form
    .getByLabel("基准输入单价（USD / 百万 Token）", { exact: true })
    .fill("2");
  await form
    .getByLabel("基准输出单价（USD / 百万 Token）", { exact: true })
    .fill("10");
  await form
    .getByLabel("基准缓存读取单价（USD / 百万 Token）", { exact: true })
    .fill("0.1");
  await form
    .getByLabel("基准缓存写入单价（USD / 百万 Token）", { exact: true })
    .fill("0");
  await form
    .getByLabel("参考价格来源", { exact: true })
    .fill("https://example.test/fixture-pricing");
  await form.getByLabel("价格核对日期", { exact: true }).fill("2026-01-01");
  await form.getByRole("button", { name: "保存配置", exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(
    admin.getByRole("cell", { name: /¥7.0000 \/ ¥35.0000/ }),
  ).toBeVisible();
  await admin.getByRole("button", { name: "编辑", exact: true }).click();
  await expect(
    form.getByLabel("销售折扣（折，5 表示五折）", { exact: true }),
  ).toHaveValue("5");
  await form
    .getByLabel("销售折扣（折，5 表示五折）", { exact: true })
    .fill("6");
  await admin.screenshot({
    path: join(output, "admin-discount-pricing.png"),
    fullPage: true,
  });
  await form.getByRole("button", { name: "保存配置", exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(
    admin.getByRole("cell", { name: /¥8.4000 \/ ¥42.0000/ }),
  ).toBeVisible();
  await expect(
    admin.getByRole("cell", { name: /Codex 测试模型/ }),
  ).toBeVisible();
  // Editing must not send read-only/masked fields back into a strict write API.
  await admin.getByRole("button", { name: "编辑", exact: true }).click();
  await form.getByLabel("计价方式", { exact: true }).selectOption("manual");
  await form
    .getByLabel("输入单价（元 / 百万 Token）", { exact: true })
    .fill("12.5");
  await form.getByRole("button", { name: "保存配置", exact: true }).click();
  await expect(form).toHaveCount(0);
  await admin.screenshot({
    path: join(output, "admin-models.png"),
    fullPage: true,
  });
  stage = "register and login";
  await user.goto(`http://127.0.0.1:${webPort}/account.html`);
  await expect(
    user.getByRole("heading", { name: "欢迎回来", exact: true }),
  ).toBeVisible();
  await user.screenshot({
    path: join(output, "user-login.png"),
    fullPage: true,
  });
  await user.setViewportSize({ width: 390, height: 844 });
  await user.screenshot({
    path: join(output, "user-login-mobile.png"),
    fullPage: true,
  });
  await expect
    .poll(() =>
      user.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    )
    .toBe(true);
  await user.setViewportSize({ width: 1440, height: 1000 });
  await user
    .getByRole("button", { name: "\u6ce8\u518c\u8d26\u53f7", exact: true })
    .click();
  await user.getByLabel("邮箱", { exact: true }).fill("member@example.test");
  await user
    .getByLabel("密码（至少 12 位）", { exact: true })
    .fill("test-password-1234");
  await user.getByLabel("确认密码", { exact: true }).fill("test-password-1234");
  await user.getByRole("button", { name: "注册账号", exact: true }).click();
  await expect(
    user.getByText("注册成功，请使用刚注册的账号登录。", { exact: true }),
  ).toBeVisible();
  await user
    .getByLabel("密码（至少 12 位）", { exact: true })
    .fill("test-password-1234");
  await user
    .getByRole("button", { name: "登录并进入工作台", exact: true })
    .click();
  await expect(
    user.getByRole("heading", { name: "我的钱包", exact: true }),
  ).toBeVisible();
  await expect(
    user.getByRole("button", { name: "订阅 Plus", exact: true }),
  ).toHaveCount(0);
  stage = "custom recharge";
  await user.getByLabel("自定义金额（元）", { exact: true }).fill("12.34");
  await user.getByRole("button", { name: "立即充值", exact: true }).click();
  await expect(user.getByRole("dialog", { name: "充值订单" })).toBeVisible();
  await expect(user.getByRole("img", { name: "支付宝收款码" })).toBeVisible();
  await user.screenshot({
    path: join(output, "recharge-order.png"),
    fullPage: true,
  });
  stage = "payment confirmation";
  await admin.getByRole("button", { name: "订单管理", exact: true }).click();
  await admin.getByRole("button", { name: "↻ 刷新数据", exact: true }).click();
  await admin.getByRole("button", { name: "核对到账", exact: true }).click();
  const transaction = admin.getByLabel("收款交易流水号", { exact: true });
  await transaction.fill("ui-fixture-transaction-1");
  await admin
    .getByRole("button", { name: "确认到账并入账", exact: true })
    .click();
  await expect(admin.getByRole("dialog")).toHaveCount(0);
  await user.getByRole("button", { name: "刷新到账状态", exact: true }).click();
  await expect(
    user.getByRole("heading", { name: "已到账", exact: true }),
  ).toBeVisible();
  await user.getByRole("button", { name: "关闭订单", exact: true }).click();
  await expect(user.getByText("¥12.3400", { exact: true })).toBeVisible();
  await user.screenshot({ path: join(output, "wallet.png"), fullPage: true });
  stage = "admin wallet";
  await admin.getByRole("button", { name: "用量日志", exact: true }).click();
  await expect(
    admin.getByText("member@example.test", { exact: true }),
  ).toBeVisible();
  await expect(admin.getByText("¥12.3400", { exact: true })).toBeVisible();
  await admin.screenshot({
    path: join(output, "admin-wallets.png"),
    fullPage: true,
  });
  stage = "responsive wallet";
  await user.setViewportSize({ width: 430, height: 932 });
  await user.screenshot({
    path: join(output, "wallet-mobile.png"),
    fullPage: true,
  });
  expect(errors).toEqual([]);
  console.log(
    JSON.stringify({
      result: "passed",
      register_login: true,
      arbitrary_recharge: true,
      verified_receipt: true,
      wallet_refresh: true,
      model_create_edit: true,
      secret_masking: true,
      responsive: true,
      output,
    }),
  );
} catch (error) {
  if (admin && stage !== "admin login")
    await admin.screenshot({
      path: join(output, "failure.png"),
      fullPage: true,
    });
  console.error("Wallet UI verification failed at stage:", stage);
  if (admin && stage === "model configuration")
    console.error((await admin.locator(".ad-main").innerText()).slice(0, 1200));
  console.error(
    String(error?.message || error)
      .split("Call log:")[0]
      .slice(0, 250),
  );
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  await server.close();
  if (backend.exitCode === null) {
    backend.kill();
    await once(backend, "exit");
  }
  await rm(temporary, { recursive: true, force: true });
}
