// Fake credentials and rendered fixtures only. No requests to the production account.
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";

const local = {},
  session = {};
const bucket = (values) => ({
  async get(keys) {
    return keys === null
      ? { ...values }
      : Object.fromEntries(
          (Array.isArray(keys) ? keys : [keys]).map((k) => [k, values[k]]),
        );
  },
  async set(data) {
    Object.assign(values, data);
  },
  async remove(keys) {
    for (const key of Array.isArray(keys) ? keys : [keys]) delete values[key];
  },
});
let listener;
const chrome = {
  runtime: {
    id: "fixture",
    getURL: (path) => `chrome-extension://fixture/${path}`,
    onMessage: {
      addListener: (fn) => {
        listener = fn;
      },
    },
  },
  storage: { local: bucket(local), session: bucket(session) },
  action: { onClicked: { addListener() {} } },
  tabs: { onRemoved: { addListener() {} } },
};
vm.runInNewContext(
  await readFile("extensions/flowkey-card-helper/background.js", "utf8"),
  { chrome, URL, Date },
);
const helper = {
  id: "fixture",
  url: "chrome-extension://fixture/helper.html?target=42",
};
const site = {
  id: "fixture",
  frameId: 0,
  url: "https://aicodelink.top/sign-in",
  tab: { id: 42, url: "https://aicodelink.top/sign-in" },
};
const send = (message, sender) =>
  new Promise((resolve) => {
    if (listener(message, sender, resolve) !== true) resolve(undefined);
  });
assert.equal(
  (await send({ type: "flowkey-preferences" }, helper)).account,
  "2473018942@qq.com",
);
assert.equal(
  (
    await send(
      {
        type: "flowkey-save-preferences",
        account: "fixture@example.com",
        password: "fake-fixture-password",
        autoLogin: true,
      },
      helper,
    )
  ).ok,
  true,
);
assert.ok(!JSON.stringify(local).includes("fake-fixture-password"));
assert.equal(session.loginPassword, "fake-fixture-password");
assert.equal((await send({ type: "flowkey-preferences" }, site)).ok, false);
assert.equal(
  (await send({ type: "flowkey-panel-context" }, site)).password,
  undefined,
);
assert.equal(
  (
    await send(
      { type: "flowkey-login-credentials" },
      { ...site, url: "https://aicodelink.top/dashboard/overview" },
    )
  ).ok,
  false,
);
assert.equal(
  (await send({ type: "flowkey-login-credentials" }, site)).password,
  "fake-fixture-password",
);
assert.equal(
  (await send({ type: "flowkey-login-credentials" }, site)).ok,
  false,
);
assert.equal(
  await send({ type: "flowkey-preferences" }, { ...helper, id: "outsider" }),
  undefined,
);
assert.equal(
  await send({ type: "flowkey-login-credentials" }, { ...site, frameId: 2 }),
  undefined,
);

const browser = await chromium.launch({ channel: "msedge" });
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.route("https://aicodelink.top/**", (r) =>
    r.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><meta charset="utf-8"><form><label>账号<input name="email" type="email"></label><label>密码<input type="password"></label><button type="submit">登录</button></form><script>window.submissions=0;document.querySelector('form').onsubmit=e=>{e.preventDefault();window.submissions++;window.result={account:document.querySelector('input').value,password:document.querySelector('input[type=password]').value};};</script>`,
    }),
  );
  await page.route("https://helper.fixture/**", (r) =>
    r.fulfill({ contentType: "text/html", body: "<p>Fixture helper</p>" }),
  );
  await page.addInitScript(() => {
    window.credentialRequests = 0;
    window.autoLogin = true;
    window.chrome = {
      runtime: {
        id: "fixture",
        getURL: (path) => `https://helper.fixture/${path}`,
        onMessage: {
          addListener(fn) {
            window.overlayListener = fn;
          },
        },
        async sendMessage(message) {
          if (message.type === "flowkey-panel-context")
            return {
              ok: true,
              tabId: 42,
              visible: true,
              autoLogin: window.autoLogin,
              hasPassword: true,
            };
          if (message.type === "flowkey-login-credentials") {
            window.credentialRequests++;
            return {
              ok: true,
              account: "fixture@example.com",
              password: "fake-fixture-password",
            };
          }
          return { ok: true };
        },
      },
    };
  });
  const overlay = await readFile(
    "extensions/flowkey-card-helper/overlay.js",
    "utf8",
  );
  await page.goto("https://aicodelink.top/sign-in");
  await page.addScriptTag({ content: overlay });
  await expect.poll(() => page.evaluate(() => window.submissions)).toBe(1);
  assert.deepEqual(await page.evaluate(() => window.result), {
    account: "fixture@example.com",
    password: "fake-fixture-password",
  });
  await page.evaluate(() => {
    window.overlayListener({ type: "flowkey-login-check" }, { id: "outsider" });
    document.body.append(document.createElement("span"));
  });
  assert.equal(await page.evaluate(() => window.credentialRequests), 1);
  await page.goto("https://aicodelink.top/sign-in");
  await page.evaluate(() => {
    window.autoLogin = false;
  });
  await page.addScriptTag({ content: overlay });
  assert.equal(await page.evaluate(() => window.submissions), 0);
  await page.goto("https://aicodelink.top/sign-in");
  await page.evaluate(() => {
    const captcha = document.createElement("input");
    captcha.name = "captcha";
    document.querySelector("form").append(captcha);
  });
  await page.addScriptTag({ content: overlay });
  assert.equal(await page.evaluate(() => window.submissions), 0);
  assert.equal(await page.evaluate(() => window.credentialRequests), 0);
  console.log(
    "Authentication checks passed: session-only password, sender isolation, login-page scope, retry throttle, form fill and submit, disabled login, captcha handoff.",
  );
} finally {
  await browser.close();
}
