// Load the real unpacked extension in an isolated profile against a fake site.
import { chromium, expect } from "@playwright/test";
import { mkdir, mkdtemp } from "node:fs/promises";
import path from "node:path";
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
      body: '<!doctype html><meta charset="utf-8"><h1>模拟站点</h1><p>测试扩展真实浮窗，不创建实际密钥。</p>',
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
  await frame.locator("#group").selectOption("codex-不降智");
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
    "Real extension checks passed: content script, embedded extension iframe, preferences messaging, group selection, session password configuration.",
  );
} finally {
  await context.close();
}
