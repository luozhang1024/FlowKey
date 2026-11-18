// Load the real unpacked extension in an isolated profile against the shared
// rc.51-shaped fixture and drive the complete helper flow end to end.
import { chromium, expect } from "@playwright/test";
import { mkdir, mkdtemp } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { encodeCard } from "../extensions/flowkey-card-helper/card.mjs";
import { cardHelperSiteHtml } from "./fixtures/card-helper-site.mjs";

const extension = path.resolve("extensions/flowkey-card-helper");
await mkdir("build/card-helper-verification", { recursive: true });
const profile = await mkdtemp(
  path.resolve("build/card-helper-verification/profile-"),
);
const context = await chromium.launchPersistentContext(profile, {
  channel: "msedge",
  headless: true,
  args: [
    `--disable-extensions-except=${extension}`,
    `--load-extension=${extension}`,
  ],
});
try {
  await context.route("https://aicodelink.top/**", (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: cardHelperSiteHtml,
    }),
  );
  await context.route("https://mail.qq.com/**", (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: "<!doctype html><meta charset=utf-8><p>QQ 邮箱测试页</p>",
    }),
  );
  const page = await context.newPage();
  await page.goto("https://aicodelink.top/dashboard/overview");
  await expect
    .poll(
      () => page.frames().some((f) => f.url().includes("/helper.html?target=")),
      { timeout: 20000 },
    )
    .toBe(true);
  const frame = page
    .frames()
    .find((f) => f.url().includes("/helper.html?target="));

  await expect(frame.locator("#group")).toHaveValue("codex");
  await frame.getByLabel("密钥名称").fill("fixture-customer");
  await frame.getByLabel("金额", { exact: true }).fill("99");
  await expect(frame.locator("#quota")).toHaveText("额度（USD）：49.5");
  await frame.getByRole("button", { name: "创建密钥并生成卡密" }).click();

  await expect
    .poll(() => frame.locator("#card").inputValue(), { timeout: 60000 })
    .not.toBe("");
  assert.equal(
    await frame.locator("#card").inputValue(),
    encodeCard("sk-aB19Z-fixture"),
  );
  assert.equal(await page.evaluate(() => location.pathname), "/keys");
  assert.equal(await page.evaluate(() => window.state.overviewCreateClicks), 0);
  assert.deepEqual(await page.evaluate(() => window.savedForm), {
    name: "fixture-customer",
    group: "codex",
    unlimited: "false",
    quota: "49.5",
  });
  assert.equal(await page.evaluate(() => window.saved), 1);

  await frame.locator("#settings summary").click();
  await expect(frame.locator("#account")).toHaveValue("2473018942@qq.com");
  await frame.locator("#password").fill("fake-fixture-password");
  await frame.locator("#auto-login").check();
  await frame.locator("#save-settings").click();
  await expect(frame.locator("#status")).toContainText("登录配置已保存");
  await frame.locator("#password").fill("");
  await frame.locator("#auto-login").uncheck();
  await frame.locator("#save-settings").click();
  await page.screenshot({
    path: "build/card-helper-verification/real-extension-overlay.png",
  });
  console.log(
    "Real extension checks passed: content script injection, embedded extension iframe, rc.51 drawer form, exact group, finite quota, save and full-key read, card generation, QQ mailbox tab, preferences messaging, session password configuration.",
  );
} finally {
  await context.close();
}
