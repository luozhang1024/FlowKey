export const $ = (selector) => document.querySelector(selector);
export const money = (cents) => `¥${(cents / 100).toFixed(2)}`;
export const statuses = {
  pending: "待付款",
  paid: "已付款 · 已发卡",
  expired: "已过期",
};
export function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
export function alert(message, success = false) {
  const node = $("#alert");
  node.textContent = message;
  node.hidden = !message;
  node.className = success ? "notice success" : "notice error";
}
export async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const data = await response.json();
  if (!response.ok)
    throw Object.assign(new Error(data.error || "请求失败"), {
      status: response.status,
    });
  return data;
}
export async function busy(button, fn) {
  button.disabled = true;
  alert("");
  try {
    await fn();
  } catch (e) {
    alert(e.message);
  } finally {
    button.disabled = false;
  }
}
export async function copy(value) {
  try {
    await navigator.clipboard.writeText(value);
    alert("已复制，请妥善保存。", true);
  } catch {
    alert("自动复制不可用，请选中文字手动复制。");
  }
}
export async function config() {
  const result = await api("/api/config");
  $("#mode").textContent = result.testMode
    ? "测试商店：仅模拟付款，不会真实扣款。请只导入测试卡密。"
    : "真实收款尚未开通，暂不接受付款。";
  return result;
}
