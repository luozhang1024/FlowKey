// Standalone DOM acceptance for the aicodelink.top (New API v1.0.0-rc.51)
// keys drawer. Fake site, fake account and fake keys only: no production writes.
import { chromium, expect } from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
import {
  quotaFor,
  encodeCard,
} from "../extensions/flowkey-card-helper/card.mjs";
import { cardHelperSiteHtml as html } from "./fixtures/card-helper-site.mjs";

assert.equal(quotaFor("99", "0.5"), "49.5");
assert.equal(quotaFor("9.9", "0.5"), "4.95");
assert.equal(quotaFor("0.01", "0.0001"), "0.000001");
assert.equal(quotaFor("200", "0.5"), "100");
assert.equal(encodeCard("sk-aB19Z-fixture"), "augenstern-hp-zY19A-urcgfiv");
for (const bad of ["sk-ab***xyz", "not-a-key", "sk-1234..."])
  assert.throws(() => encodeCard(bad));
for (const bad of ["0", "-1", "1e3", "1.234", "Infinity"])
  assert.throws(() => quotaFor(bad, "0.5"));

const source = await readFile("extensions/flowkey-card-helper/site.js", "utf8");
const manifest = JSON.parse(
  await readFile("extensions/flowkey-card-helper/manifest.json", "utf8"),
);
assert.deepEqual(manifest.host_permissions, ["https://aicodelink.top/*"]);
assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.version, "1.2.0");

// ---------------------------------------------------------------------------
// Fixture: mimics the rendered New API v1.0.0-rc.51 key drawer, table row and
// full-key popover closely enough to exercise the real selectors.
// ---------------------------------------------------------------------------

const browser = await chromium.launch({ channel: "msedge" });
const context = await browser.newContext();
const page = await context.newPage();
page.on("pageerror", (error) => console.error("PAGEERROR:", error.message));
page.on("console", (message) => console.error("PAGE:", message.text()));
await page.route("https://aicodelink.top/**", (route) =>
  route.fulfill({ contentType: "text/html; charset=utf-8", body: html }),
);

async function setup(options = {}) {
  await page.goto("https://aicodelink.top/dashboard/overview");
  await page.evaluate((value) => {
    Object.assign(window.state, value);
    window.saved = 0;
    window.savedForm = null;
    window.render();
  }, options);
  await page.addScriptTag({ content: source });
}

async function call(action, payload = {}) {
  return page.evaluate(({ action, payload }) => window.call(action, payload), {
    action,
    payload,
  });
}

const base = { name: "fixture-customer", quota: "49.5", group: "codex" };
try {
  await setup();
  assert.equal((await call("prepare", base)).ok, true);
  assert.equal(await page.evaluate(() => location.pathname), "/keys");
  assert.equal(await page.evaluate(() => window.state.overviewCreateClicks), 0);
  assert.equal(await page.locator("#f-name").inputValue(), base.name);
  assert.equal(
    await page.locator("#f-unlimited").getAttribute("aria-checked"),
    "false",
  );
  assert.equal(await page.locator("#f-quota").inputValue(), "49.5");
  assert.equal(
    await page.locator("#f-group span[class*='font-medium']").textContent(),
    "codex",
  );
  const result = await call("save", base);
  assert.equal(result.ok, true);
  assert.equal(result.card, encodeCard("sk-aB19Z-fixture"));
  assert.deepEqual(await page.evaluate(() => window.savedForm), {
    name: base.name,
    group: "codex",
    unlimited: "false",
    quota: "49.5",
  });
  assert.equal(
    await page.evaluate(() => window.state.clipboard),
    "sk-old-customer-fixture",
  );
  // Never retry a submitted creation automatically.
  assert.equal((await call("save", base)).ok, false);
  assert.equal(await page.evaluate(() => window.saved), 1);

  // The real drawer is inert/busy for a moment after opening.
  await setup({ formDelay: 1200 });
  assert.equal((await call("prepare", base)).ok, true);
  assert.equal((await call("save", base)).ok, true);

  // Duplicate names are rejected before opening the create drawer.
  await setup({
    rows: [{ name: base.name, key: "sk-existing", group: "codex" }],
  });
  const duplicate = await call("prepare", base);
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.error, /已存在/);
  assert.equal(await page.evaluate(() => window.saved), 0);

  // Ambiguous group names must stop instead of guessing.
  await setup({ variant: "ambiguous" });
  const ambiguous = await call("prepare", base);
  assert.equal(ambiguous.ok, false);
  assert.match(ambiguous.error, /重名|唯一/);
  assert.equal(await page.evaluate(() => window.saved), 0);
  assert.equal(await page.locator("[data-slot='sheet-content']").count(), 0);

  // Every Codex group is selected by exact data-value, not prefix.
  for (const group of ["codex", "codex-不降智", "codex-福利", "codex-稳"]) {
    await setup();
    const selected = { ...base, group };
    assert.equal((await call("prepare", selected)).ok, true);
    assert.equal((await call("save", selected)).ok, true);
    assert.equal((await page.evaluate(() => window.savedForm)).group, group);
  }

  // Form tampering between prepare and save is rejected.
  await setup();
  assert.equal((await call("prepare", base)).ok, true);
  await page.locator("#f-quota").fill("999");
  const tampered = await call("save", base);
  assert.equal(tampered.ok, false);
  assert.match(tampered.error, /额度回读/);
  assert.equal(await page.evaluate(() => window.saved), 0);

  // Full key is read from the site's own reveal popover; the site copy button
  // does not need to work and no key needs to pass through the clipboard.
  await setup({ variant: "copy-fails" });
  assert.equal((await call("prepare", base)).ok, true);
  const fromPopover = await call("save", base);
  assert.equal(fromPopover.ok, true);
  assert.equal(fromPopover.card, encodeCard("sk-aB19Z-fixture"));

  // If the reveal popover only exposes a masked value, fall back to the copy
  // button and clipboard instead of silently encoding a mask.
  await setup({ variant: "reveal-fails" });
  assert.equal((await call("prepare", base)).ok, true);
  const fromCopy = await call("save", base);
  assert.equal(fromCopy.ok, true);
  assert.equal(fromCopy.card, encodeCard("sk-aB19Z-fixture"));
  assert.equal(
    await page.evaluate(() => window.state.clipboard),
    "sk-aB19Z-fixture",
  );

  // English interface labels are supported too.
  await setup({ lang: "en" });
  assert.equal((await call("prepare", base)).ok, true);
  assert.equal((await call("save", base)).ok, true);

  // Traditional Chinese labels ("儲存變更") are supported as well.
  await setup({ lang: "zhTW" });
  assert.equal((await call("prepare", base)).ok, true);
  assert.equal((await call("save", base)).ok, true);

  // Narrow windows render the mobile card list instead of table rows.
  await setup({ mobile: true });
  assert.equal((await call("prepare", base)).ok, true);
  assert.equal((await call("save", base)).ok, true);

  // Reading groups opens and cancels the drawer without creating anything.
  await setup();
  const groups = await call("groups");
  assert.equal(groups.ok, true);
  assert.deepEqual(groups.groups, [
    "codex",
    "default",
    "codex-不降智",
    "codex-福利",
    "codex-稳",
  ]);
  assert.equal(await page.evaluate(() => window.saved), 0);
  assert.equal(await page.locator("[data-slot='sheet-content']").count(), 0);

  await setup();
  assert.equal((await call("prepare", base)).ok, true);
  await mkdir("build/card-helper-verification", { recursive: true });
  await page.screenshot({
    path: "build/card-helper-verification/site-fixture.png",
  });

  // -------------------------------------------------------------------------
  // Helper page against a mocked chrome API (same approach as before).
  // -------------------------------------------------------------------------
  const helper = await context.newPage();
  await helper.addInitScript(() => {
    window.createdTabs = [];
    window.savedCommands = [];
    window.jobStorage = {};
    window.cardClipboard = "";
    window.failSave = false;
    Object.defineProperty(navigator, "clipboard", {
      value: {
        async readText() {
          return window.cardClipboard;
        },
        async writeText(value) {
          window.cardClipboard = value;
        },
      },
    });
    window.chrome = {
      runtime: {
        async sendMessage() {
          return {
            ok: true,
            account: "2473018942@qq.com",
            autoLogin: false,
            group: "codex",
            password: "",
          };
        },
      },
      tabs: {
        async get() {
          return { id: 42, url: "https://aicodelink.top/dashboard/overview" };
        },
        async getCurrent() {
          return { id: 43 };
        },
        async update() {},
        async create(data) {
          window.createdTabs.push(data);
        },
        async sendMessage(id, data) {
          window.savedCommands.push(data);
          if (data.action === "save" && window.failSave)
            return { ok: false, error: "保存结果不确定" };
          return {
            ok: true,
            ...(data.action === "save"
              ? { card: "augenstern-hp-zY19A-urcgfiv" }
              : {}),
          };
        },
      },
      scripting: { async executeScript() {} },
      storage: {
        local: { async set() {} },
        session: {
          async get(key) {
            return { [key]: window.jobStorage[key] };
          },
          async set(value) {
            Object.assign(window.jobStorage, value);
          },
          async remove(key) {
            delete window.jobStorage[key];
          },
        },
      },
    };
  });
  await helper.route("https://helper.fixture/**", async (route) => {
    const name = new URL(route.request().url()).pathname.slice(1);
    if (!["helper.html", "helper.js", "card.mjs", "style.css"].includes(name))
      return route.abort();
    const body = await readFile(`extensions/flowkey-card-helper/${name}`);
    const type = name.endsWith("html")
      ? "text/html; charset=utf-8"
      : name.endsWith("css")
        ? "text/css"
        : "application/javascript";
    await route.fulfill({ contentType: type, body });
  });
  await helper.goto("https://helper.fixture/helper.html?target=42");
  await helper.getByLabel("密钥名称").fill("fixture-customer");
  await helper.getByLabel("金额", { exact: true }).fill("99");
  await expect(helper.locator("#quota")).toHaveText("额度（USD）：49.5");
  await helper.getByRole("button", { name: "创建密钥并生成卡密" }).click();
  await expect(helper.locator("#status")).toContainText("QQ 邮箱已打开");
  assert.equal(
    await helper.locator("#card").inputValue(),
    encodeCard("sk-aB19Z-fixture"),
  );
  assert.deepEqual(await helper.evaluate(() => window.createdTabs), [
    { url: "https://mail.qq.com/" },
  ]);
  assert.equal(
    await helper.evaluate(() => window.cardClipboard),
    encodeCard("sk-aB19Z-fixture"),
  );
  assert.deepEqual(await helper.evaluate(() => window.jobStorage), {});
  assert.equal(
    await helper.evaluate(() => window.savedCommands[0].payload.quota),
    "49.5",
  );
  await helper.screenshot({
    path: "build/card-helper-verification/helper.png",
  });
  await helper.evaluate(() => {
    window.failSave = true;
  });
  await helper.getByRole("button", { name: "创建密钥并生成卡密" }).click();
  await expect(helper.locator("#status")).toContainText("保存结果不确定");
  const count = await helper.evaluate(() => window.savedCommands.length);
  await helper.getByRole("button", { name: "创建密钥并生成卡密" }).click();
  await expect(helper.locator("#status")).toContainText("上次任务尚未人工核对");
  assert.equal(await helper.evaluate(() => window.savedCommands.length), count);
  const stored = await helper.evaluate(() => JSON.stringify(window.jobStorage));
  assert.ok(
    !stored.includes("fixture-customer") &&
      !stored.includes("sk-") &&
      !stored.includes("augenstern"),
  );
  console.log(
    "Card helper passed: rc.51 drawer labels/readiness, exact Codex group, finite quota, unique names, reveal-popover key read, clipboard fallback, English and zh-TW labels, mobile card list, helper UI, QQ mailbox, non-secret recovery lock.",
  );
} finally {
  await browser.close();
}
