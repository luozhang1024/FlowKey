import { quotaFor, encodeCard } from "./card.mjs";
const $ = (selector) => document.querySelector(selector);
const target = Number(new URL(location.href).searchParams.get("target"));
let busy = false;
const lockKey = `flowkey-job-${target}`;
const status = (message, error = false) => {
  $("#status").textContent = message;
  $("#status").classList.toggle("error", error);
};
const step = (index) =>
  document
    .querySelectorAll("#steps li")
    .forEach((li, i) => li.classList.toggle("done", i < index));
function setBusy(value) {
  busy = value;
  document
    .querySelectorAll("button,input,select")
    .forEach((e) => (e.disabled = value));
}
function preview() {
  try {
    $("#quota").textContent =
      `额度（USD）：${quotaFor($("#amount").value, $("#ratio").value)}`;
  } catch {
    $("#quota").textContent = "额度（USD）：—";
  }
}
$("#amount").addEventListener("input", preview);
$("#ratio").addEventListener("input", preview);
async function site() {
  const tab = await chrome.tabs.get(target);
  if (!tab.url?.startsWith("https://aicodelink.top/"))
    throw new Error(
      "原站点标签页已关闭或离开 aicodelink.top，请从站点重新打开助手。",
    );
  if (new URL(tab.url).pathname.replace(/\/$/, "") === "/sign-in")
    throw new Error(
      "当前尚未登录，请先在登录配置中填写密码并开启自动登录，登录成功后再创建。",
    );
  await chrome.tabs.update(target, { active: true });
  await chrome.scripting.executeScript({
    target: { tabId: target },
    files: ["site.js"],
  });
}
async function call(action, payload) {
  const response = await chrome.tabs.sendMessage(target, {
    type: "flowkey-card-helper",
    action,
    payload,
  });
  if (!response?.ok)
    throw new Error(
      response?.error || "站点未响应，请核对页面状态后恢复操作。",
    );
  return response;
}
async function returnHere() {
  await chrome.tabs.update(target, { active: true });
  window.focus();
  for (let i = 0; i < 10 && !document.hasFocus(); i++)
    await new Promise((r) => setTimeout(r, 100));
}
async function copyText(value) {
  try {
    await navigator.clipboard.writeText(value);
    return;
  } catch {
    /* extension pages can still fall back to a selected textarea */
  }
  const area = document.createElement("textarea");
  area.value = value;
  area.setAttribute(
    "style",
    "position:fixed;left:-9999px;top:-9999px;opacity:0",
  );
  document.body.append(area);
  area.focus();
  area.select();
  const copied = document.execCommand("copy");
  area.remove();
  if (!copied) throw new Error("无法写入系统剪贴板，请手动复制卡密。");
}
async function deliver() {
  const card = $("#card").value;
  if (!card) throw new Error("暂无卡密。");
  await returnHere();
  await copyText(card);
  try {
    await chrome.tabs.create({ url: "https://mail.qq.com/" });
  } catch {
    status(
      "卡密已复制，但打开 QQ 邮箱失败。请手动打开 mail.qq.com 并粘贴。",
      true,
    );
    return;
  }
  status("卡密已复制，QQ 邮箱已打开。请在邮件中粘贴并自行发送。");
}
function showCard(card) {
  $("#card").value = card;
  $("#result").hidden = false;
}
$("#form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (busy) return;
  const name = $("#name").value.trim();
  if (!name || name.length > 100)
    return status("请输入不超过 100 字的名称。", true);
  const group = $("#group").value;
  let saving = false;
  let acquired = false;
  let unresolved = false;
  let quota;
  try {
    quota = quotaFor($("#amount").value, $("#ratio").value);
  } catch (e) {
    return status(e.message, true);
  }
  setBusy(true);
  $("#result").hidden = true;
  $("#card").value = "";
  try {
    // Lock survives navigation/reopening. No key, card, or customer name is stored.
    const locked = await chrome.storage.session.get(lockKey);
    if (locked[lockKey]) {
      unresolved = true;
      throw new Error(
        "上次任务尚未人工核对，不能再次创建。请核对站点列表后使用恢复功能。",
      );
    }
    await chrome.storage.session.set({
      [lockKey]: { stage: "preparing", at: Date.now() },
    });
    acquired = true;
    status("正在打开 API 密钥并填写表单…");
    await site();
    await call("prepare", { name, quota, group });
    step(2);
    status("配置已核对，正在保存新密钥…");
    await chrome.storage.session.set({
      [lockKey]: { stage: "saving", at: Date.now() },
    });
    saving = true;
    const response = await call("save", { name, quota, group });
    step(3);
    showCard(response.card);
    await chrome.storage.session.remove(lockKey);
    await returnHere();
    step(4);
    setBusy(false);
    try {
      await deliver();
    } catch {
      status(
        "卡密已生成，但自动复制或打开邮箱失败。请点击“复制卡密并打开 QQ 邮箱”，无需重新创建密钥。",
        true,
      );
    }
  } catch (e) {
    if (acquired && !saving) await chrome.storage.session.remove(lockKey);
    await returnHere().catch(() => {});
    status(
      `${e.message} ${saving || unresolved ? "请核对站点；如果已经保存，使用手动复制恢复，不要重复创建。" : "未提交保存，站点弹窗已尝试关闭；请核对后重试。"}`,
      true,
    );
  } finally {
    setBusy(false);
  }
});
$("#copy").addEventListener("click", () =>
  deliver().catch((e) => status(e.message, true)),
);
$("#clear").addEventListener("click", () => {
  $("#card").value = "";
  $("#result").hidden = true;
  status("此页卡密已清除。系统剪贴板不会被自动改动。");
});
$("#recover").addEventListener("click", async () => {
  try {
    const card = encodeCard(await navigator.clipboard.readText());
    showCard(card);
    await chrome.storage.session.remove(lockKey);
    await deliver();
  } catch (e) {
    status(e.message, true);
  }
});
$("#reset").addEventListener("click", async () => {
  if (!confirm("确认已核对站点列表，且下一次操作不会重复创建上一次密钥？"))
    return;
  await chrome.storage.session.remove(lockKey);
  step(0);
  status("可以开始下一张。请使用新的、不重复的密钥名称。");
});
chrome.storage.session.get(lockKey).then((data) => {
  if (data[lockKey])
    status(
      "检测到上次未完成的操作。请核对站点后使用恢复功能，不要直接重复创建。",
      true,
    );
});

async function preferences() {
  const response = await chrome.runtime.sendMessage({
    type: "flowkey-preferences",
  });
  if (!response?.ok) throw new Error(response?.error || "读取配置失败");
  return response;
}
preferences()
  .then(({ account, password, autoLogin, group }) => {
    $("#account").value = account;
    $("#password").value = password || "";
    $("#auto-login").checked = autoLogin;
    if ([...$("#group").options].some((o) => o.value === group))
      $("#group").value = group;
    $("#name").focus();
  })
  .catch((e) => status(e.message, true));
$("#group").addEventListener("change", () =>
  chrome.storage.local.set({ group: $("#group").value }),
);
$("#save-settings").addEventListener("click", async () => {
  try {
    const account = $("#account").value.trim();
    const password = $("#password").value;
    const autoLogin = $("#auto-login").checked;
    if (!account || (autoLogin && !password))
      throw new Error("请填写账号和密码后开启自动登录。");
    const result = await chrome.runtime.sendMessage({
      type: "flowkey-save-preferences",
      account,
      password,
      autoLogin,
    });
    if (!result?.ok) throw new Error(result?.error || "保存配置失败");
    status("登录配置已保存；密码仅保留至浏览器关闭。");
    await chrome.tabs
      .sendMessage(target, { type: "flowkey-login-check" })
      .catch(() => {});
  } catch (e) {
    status(e.message, true);
  }
});
$("#login").addEventListener("click", async () => {
  try {
    await chrome.runtime.sendMessage({ type: "flowkey-login-retry", target });
    await chrome.tabs.update(target, {
      url: "https://aicodelink.top/sign-in",
      active: true,
    });
  } catch (e) {
    status(e.message, true);
  }
});
$("#load-groups").addEventListener("click", async () => {
  setBusy(true);
  try {
    await site();
    const { groups } = await call("groups", {});
    if (!groups?.length) throw new Error("站点没有提供可选择的分组。");
    const previous = $("#group").value;
    $("#group").replaceChildren(
      ...groups.map((name) => new Option(name, name)),
    );
    if (groups.includes(previous)) $("#group").value = previous;
    await chrome.storage.local.set({ group: $("#group").value });
    status("已读取站点分组，尚未创建密钥。请选择分组后开始。");
  } catch (e) {
    status(e.message, true);
  } finally {
    setBusy(false);
  }
});
