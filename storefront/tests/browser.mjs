import { chromium, expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { harness, secrets } from "./harness.mjs";

const h = await harness();
const browser = await chromium.launch({
  channel: process.env.PLAYWRIGHT_CHANNEL || "msedge",
  headless: true,
});
try {
  const context = await browser.newContext();
  await context.route("https://store.example/**", async (route) => {
    const request = route.request();
    const response = await h.mf.dispatchFetch(request.url(), {
      method: request.method(),
      headers: await request.allHeaders(),
      body: request.postDataBuffer() || undefined,
    });
    await route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: Buffer.from(await response.arrayBuffer()),
    });
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("https://store.example/admin.html");
  await page.locator("[name=password]").fill(secrets.ADMIN_PASSWORD);
  await page.getByRole("button", { name: "登录管理" }).click();
  await expect(page.locator("#workspace")).toBeVisible();
  await page
    .locator("#product-form [name=name]")
    .fill("FlowKey 测试卡 <script>");
  await page.locator("[name=price]").fill("29.90");
  await page.locator("[name=active]").check();
  await page.getByRole("button", { name: "保存商品" }).click();
  await expect(page.locator("#inventory")).toContainText(
    "FlowKey 测试卡 <script>",
  );
  await page
    .locator("[name=cards]")
    .fill("augenstern-browser-fixture-1\naugenstern-browser-fixture-2");
  await page.getByRole("button", { name: "加密保存到库存" }).click();
  await expect(page.locator("#inventory")).toContainText("可售 2");
  await mkdir(new URL("../test-output/", import.meta.url), { recursive: true });
  await page.screenshot({
    path: new URL("../test-output/admin.png", import.meta.url).pathname.replace(
      /^\/([A-Z]:)/i,
      "$1",
    ),
    fullPage: true,
  });
  await page.goto("https://store.example/");
  await page.getByRole("button", { name: "购买此卡密" }).click();
  await expect(page.locator("#order")).toBeVisible();
  const id = await page.locator("#recovery-id").inputValue();
  const token = await page.locator("#recovery-token").inputValue();
  await page.getByRole("button", { name: "模拟付款并领取测试卡密" }).click();
  await expect(page.locator("#card-area")).toBeVisible();
  const card = await page.locator("#delivered-card").inputValue();
  expect(card).toMatch(/^augenstern-browser-fixture-[12]$/);
  await page.reload();
  await expect(page.locator("#delivered-card")).toHaveValue(card);
  await page.getByRole("button", { name: "查询订单 / 再次取卡" }).click();
  await page.locator("#lookup-form [name=id]").fill(id);
  await page.locator("#lookup-form [name=token]").fill("0".repeat(48));
  await page.getByRole("button", { name: "查询并取卡" }).click();
  await expect(page.locator("#alert")).toContainText("订单或取卡凭证不正确");
  await page.locator("#lookup-form [name=token]").fill(token);
  await page.getByRole("button", { name: "查询并取卡" }).click();
  await expect(page.locator("#lookup")).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: new URL(
      "../test-output/shop-mobile.png",
      import.meta.url,
    ).pathname.replace(/^\/([A-Z]:)/i, "$1"),
    fullPage: true,
  });
  expect(errors).toEqual([]);
  console.log(
    "页面验证通过：登录、上架、导入、购买、模拟付款、刷新恢复、凭证校验及移动布局。",
  );
} finally {
  await browser.close();
  await h.close();
}
