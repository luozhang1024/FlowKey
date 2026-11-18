const siteOrigin = "https://aicodelink.top";
const extensionRoot = chrome.runtime.getURL("");
const isHelper = (sender) =>
  sender.id === chrome.runtime.id &&
  sender.url?.startsWith(`${extensionRoot}helper.html`);
const isSite = (sender) =>
  sender.id === chrome.runtime.id &&
  sender.frameId === 0 &&
  sender.tab?.url?.startsWith(`${siteOrigin}/`);
async function preferences() {
  const local = await chrome.storage.local.get([
    "account",
    "autoLogin",
    "group",
  ]);
  const session = await chrome.storage.session.get("loginPassword");
  return {
    account: local.account || "2473018942@qq.com",
    autoLogin: local.autoLogin === true,
    group: local.group || "codex",
    password: session.loginPassword || "",
  };
}
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;
  if (!tab.url?.startsWith(`${siteOrigin}/`)) {
    await chrome.tabs.create({ url: `${siteOrigin}/dashboard/overview` });
    return;
  }
  await chrome.storage.session.set({ [`panel-${tab.id}`]: true });
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    files: ["overlay.js"],
  });
  await chrome.tabs.sendMessage(tab.id, { type: "flowkey-panel-open" });
});
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!isHelper(sender) && !isSite(sender)) return;
  (async () => {
    if (message.type === "flowkey-preferences" && isHelper(sender))
      return { ok: true, ...(await preferences()) };
    if (message.type === "flowkey-save-preferences" && isHelper(sender)) {
      if (
        typeof message.account !== "string" ||
        !message.account.trim() ||
        message.account.length > 254 ||
        typeof message.password !== "string" ||
        message.password.length > 4096
      )
        throw Error("登录配置无效");
      await chrome.storage.local.set({
        account: message.account.trim(),
        autoLogin: message.autoLogin === true,
      });
      await chrome.storage.session.set({ loginPassword: message.password });
      // Allow an intentional retry after changing credentials.
      const all = await chrome.storage.session.get(null);
      await chrome.storage.session.remove(
        Object.keys(all).filter((k) => k.startsWith("login-attempt-")),
      );
      return { ok: true };
    }
    if (message.type === "flowkey-panel-context" && isSite(sender)) {
      const { autoLogin, password } = await preferences();
      const key = `panel-${sender.tab.id}`;
      const state = await chrome.storage.session.get(key);
      return {
        ok: true,
        tabId: sender.tab.id,
        visible: state[key] !== false,
        autoLogin,
        hasPassword: !!password,
      };
    }
    if (
      message.type === "flowkey-login-retry" &&
      isHelper(sender) &&
      Number.isInteger(message.target)
    ) {
      await chrome.storage.session.remove(`login-attempt-${message.target}`);
      return { ok: true };
    }
    if (message.type === "flowkey-panel-hide" && isSite(sender)) {
      await chrome.storage.session.set({ [`panel-${sender.tab.id}`]: false });
      return { ok: true };
    }
    if (
      message.type === "flowkey-login-credentials" &&
      isSite(sender) &&
      new URL(sender.url).pathname.replace(/\/$/, "") === "/sign-in"
    ) {
      const prefs = await preferences();
      if (!prefs.autoLogin || !prefs.password) return { ok: false };
      const key = `login-attempt-${sender.tab.id}`;
      const previous = (await chrome.storage.session.get(key))[key];
      if (previous && Date.now() - previous < 120000)
        return {
          ok: false,
          error:
            "已尝试登录，请核对账号、密码或手动完成验证码；修改配置后可重试。",
        };
      await chrome.storage.session.set({ [key]: Date.now() });
      return { ok: true, account: prefs.account, password: prefs.password };
    }
    return { ok: false, error: "不支持的请求" };
  })()
    .then(respond)
    .catch(() =>
      respond({ ok: false, error: "扩展配置操作失败，请重新加载扩展。" }),
    );
  return true;
});
chrome.tabs.onRemoved.addListener(async (id) => {
  await chrome.storage.session.remove([
    `panel-${id}`,
    `login-attempt-${id}`,
    `flowkey-job-${id}`,
  ]);
});
