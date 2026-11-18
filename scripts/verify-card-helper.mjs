// Standalone DOM acceptance: fake site and fake keys only, no production account mutations.
import { chromium, expect } from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
import {
  quotaFor,
  encodeCard,
} from "../extensions/flowkey-card-helper/card.mjs";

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
const browser = await chromium.launch({ channel: "msedge" });
const context = await browser.newContext();
const page = await context.newPage();
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><body>
<nav><button id="nav">API 密钥</button></nav><main id="main"></main>
<script>
let listener;
window.saved=0;window.clipboard='sk-old-customer-fixture';window.variant='normal';
window.chrome={runtime:{id:'fixture-extension',onMessage:{addListener(fn){listener=fn}}}};
Object.defineProperty(navigator,'clipboard',{value:{async writeText(value){window.clipboard=value},async readText(){return window.clipboard}}});
window.call=(action,payload)=>new Promise(resolve=>listener({type:'flowkey-card-helper',action,payload},{id:'fixture-extension'},resolve));
document.querySelector('#nav').onclick=()=>{
document.querySelector('#main').innerHTML='<h1>API 密钥</h1><input placeholder="按名称筛选..."><button id="create">创建 API 密钥</button><table><tbody id="rows"></tbody></table>';
if(window.variant==='duplicate')document.querySelector('#rows').innerHTML='<tr><td>fixture-customer</td><td>sk-masked***</td></tr>';
document.querySelector('#create').onclick=()=>{
const modal=document.createElement('section');modal.setAttribute('role','dialog');
modal.innerHTML='<label for="name">名称</label><input id="name"><label for="group">分组</label><button id="group" role="combobox" aria-labelledby="group-label">选择分组</button><span id="group-label">分组</span><label for="unlimited">无限配额</label><button id="unlimited" role="switch" aria-checked="true"></button><label for="quota">额度 (USD)</label><input id="quota" type="number" value="500" disabled><button id="save">保存修改</button><button id="cancel">取消</button>';
document.body.append(modal);
document.querySelector('#cancel').onclick=()=>modal.remove();
document.querySelector('#group').onclick=()=>{const list=document.createElement('div');list.setAttribute('role','listbox');list.innerHTML='<button role="option">codex · 0.5x</button><button role="option">default</button>';if(window.variant==='ambiguous')list.innerHTML+='<button role="option">codex special</button>';if(window.variant==='multiple')list.innerHTML+='<button role="option">codex-不降智 0.25x 纯pro号池</button><button role="option">codex-福利 1x</button><button role="option">codex-稳 0.25x</button>';document.body.append(list);list.querySelectorAll('button').forEach(b=>b.onclick=()=>{document.querySelector('#group').textContent=b.textContent;list.remove()})};
document.querySelector('#unlimited').onclick=()=>{const b=document.querySelector('#unlimited');b.setAttribute('aria-checked',b.getAttribute('aria-checked')==='true'?'false':'true');document.querySelector('#quota').disabled=b.getAttribute('aria-checked')==='true'};
document.querySelector('#save').onclick=()=>{
window.saved++;window.savedForm={name:document.querySelector('#name').value,group:document.querySelector('#group').textContent,unlimited:document.querySelector('#unlimited').getAttribute('aria-checked'),quota:document.querySelector('#quota').value};
const row=document.createElement('tr');const name=document.createElement('td');name.textContent=window.savedForm.name;row.append(name);const cell=document.createElement('td');cell.innerHTML='<span>sk-mask***</span><button aria-label="复制 API 密钥"><svg class="lucide-copy"></svg></button>';cell.querySelector('button').onclick=()=>{if(window.variant!=='copy-fails')navigator.clipboard.writeText('sk-aB19Z-fixture')};row.append(cell);document.querySelector('#rows').append(row);modal.remove();
};
};
};
</script></body></html>`;
await page.route("https://aicodelink.top/**", (route) =>
  route.fulfill({ contentType: "text/html; charset=utf-8", body: html }),
);
async function setup(variant = "normal") {
  await page.goto("https://aicodelink.top/dashboard/overview");
  await page.evaluate((v) => {
    window.variant = v;
  }, variant);
  await page.addScriptTag({ content: source });
}
const payload = { name: "fixture-customer", quota: "49.5" };
async function call(action) {
  return page.evaluate(({ action, payload }) => window.call(action, payload), {
    action,
    payload,
  });
}
try {
  await setup();
  assert.equal((await call("prepare")).ok, true);
  assert.equal(await page.locator("#quota").inputValue(), "49.5");
  assert.equal(
    await page.locator("#unlimited").getAttribute("aria-checked"),
    "false",
  );
  const result = await call("save");
  assert.equal(result.ok, true);
  assert.equal(result.card, encodeCard("sk-aB19Z-fixture"));
  const form = await page.evaluate(() => window.savedForm);
  assert.deepEqual(form, {
    name: payload.name,
    group: "codex · 0.5x",
    unlimited: "false",
    quota: "49.5",
  });
  assert.equal((await call("save")).ok, false);
  assert.equal(await page.evaluate(() => window.saved), 1);
  await setup("duplicate");
  assert.equal((await call("prepare")).ok, false);
  assert.equal(await page.evaluate(() => window.saved), 0);
  await setup("ambiguous");
  assert.equal((await call("prepare")).ok, false);
  assert.equal(await page.evaluate(() => window.saved), 0);
  await setup("multiple");
  const discovered = await call("groups");
  assert.deepEqual(discovered.groups, [
    "codex",
    "default",
    "codex-不降智",
    "codex-福利",
    "codex-稳",
  ]);
  assert.equal(await page.locator('[role="dialog"]').count(), 0);
  assert.equal(await page.evaluate(() => window.saved), 0);
  for (const group of ["codex", "codex-不降智", "codex-福利", "codex-稳"]) {
    await setup("multiple");
    const selected = { ...payload, group };
    assert.equal(
      (await page.evaluate((p) => window.call("prepare", p), selected)).ok,
      true,
    );
    assert.equal(
      (await page.evaluate((p) => window.call("save", p), selected)).ok,
      true,
    );
    assert.ok(
      (await page.evaluate(() => window.savedForm.group)).startsWith(group),
    );
  }
  await setup("multiple");
  assert.equal((await call("prepare")).ok, true);
  await page.locator("#group").click();
  await page
    .getByRole("option", { name: "codex-福利 1x", exact: true })
    .click();
  assert.equal((await call("save")).ok, false);
  assert.equal(await page.evaluate(() => window.saved), 0);
  await setup();
  assert.equal((await call("prepare")).ok, true);
  await page.locator("#quota").fill("999");
  assert.equal((await call("save")).ok, false);
  assert.equal(await page.evaluate(() => window.saved), 0);
  await setup("copy-fails");
  assert.equal((await call("prepare")).ok, true);
  assert.equal((await call("save")).ok, false);
  assert.equal(await page.evaluate(() => window.clipboard), "");
  assert.equal(await page.evaluate(() => window.saved), 1);
  await mkdir("build/card-helper-verification", { recursive: true });
  await page.screenshot({
    path: "build/card-helper-verification/site-fixture.png",
  });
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
    "Card helper passed: decimal quota, FlowKey encoding, DOM creation, group and finite quota, duplicate prevention, form recheck, no stale-key reuse, no repeated save, helper UI, clipboard, QQ mailbox opening, non-secret recovery lock.",
  );
} finally {
  await browser.close();
}
