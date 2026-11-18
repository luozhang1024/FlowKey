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
    .querySelectorAll("button,input")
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
  const tab = await chrome.tabs.getCurrent();
  await chrome.tabs.update(tab.id, { active: true });
  for (let i = 0; i < 30 && !document.hasFocus(); i++)
    await new Promise((r) => setTimeout(r, 100));
}
async function deliver() {
  const card = $("#card").value;
  if (!card) throw new Error("暂无卡密。");
  await returnHere();
  await navigator.clipboard.writeText(card);
  await chrome.tabs.create({ url: "https://mail.qq.com/" });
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
    if (locked[lockKey])
      throw new Error(
        "上次任务尚未人工核对，不能再次创建。请核对站点列表后使用恢复功能。",
      );
    await chrome.storage.session.set({
      [lockKey]: { stage: "preparing", at: Date.now() },
    });
    status("正在打开 API 密钥并填写表单…");
    await site();
    await call("prepare", { name, quota });
    step(2);
    status("配置已核对，正在保存新密钥…");
    await chrome.storage.session.set({
      [lockKey]: { stage: "saving", at: Date.now() },
    });
    const response = await call("save", { name, quota });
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
    await returnHere().catch(() => {});
    status(
      `${e.message} 请核对站点；如果已经保存，使用手动复制恢复，不要重复创建。`,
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
