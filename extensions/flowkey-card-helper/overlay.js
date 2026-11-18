(() => {
  if (window.__flowkeyOverlay) return;
  window.__flowkeyOverlay = true;
  const host = document.createElement("div");
  host.style.cssText =
    "position:fixed;right:18px;top:18px;width:min(420px,calc(100vw - 24px));height:min(820px,calc(100vh - 36px));z-index:2147483647;display:none;";
  const shadow = host.attachShadow({ mode: "closed" });
  const shell = document.createElement("div");
  shell.style.cssText =
    "height:100%;display:flex;flex-direction:column;background:#f6f5f1;border:1px solid #ddd;border-radius:14px;box-shadow:0 12px 48px #0005;overflow:hidden";
  const bar = document.createElement("div");
  bar.style.cssText =
    "display:flex;align-items:center;padding:8px 12px;font:12px/1.5 'Microsoft YaHei',sans-serif;color:#41463c;background:#eeede7";
  const label = document.createElement("span");
  label.textContent = "FlowKey · 网页内制卡助手";
  label.style.flex = "1";
  const close = document.createElement("button");
  close.textContent = "×";
  close.setAttribute("aria-label", "关闭 FlowKey 浮窗");
  close.style.cssText =
    "border:0;background:transparent;font-size:22px;color:#444;cursor:pointer";
  close.onclick = () => {
    host.style.display = "none";
    chrome.runtime.sendMessage({ type: "flowkey-panel-hide" });
  };
  bar.append(label, close);
  const frame = document.createElement("iframe");
  frame.title = "FlowKey 卡密助手";
  frame.allow = "clipboard-read; clipboard-write";
  frame.style.cssText = "width:100%;flex:1;border:0;min-height:0";
  shell.append(bar, frame);
  shadow.append(shell);
  document.documentElement.append(host);
  chrome.runtime
    .sendMessage({ type: "flowkey-panel-context" })
    .then((context) => {
      if (!context?.ok) return;
      frame.src = chrome.runtime.getURL(`helper.html?target=${context.tabId}`);
      host.style.display = context.visible ? "block" : "none";
    });
  const visible = (e) =>
    e &&
    e.getClientRects().length &&
    getComputedStyle(e).visibility !== "hidden";
  const setInput = (e, value) => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set.call(e, value);
    e.dispatchEvent(new Event("input", { bubbles: true }));
    e.dispatchEvent(new Event("change", { bubbles: true }));
  };
  let checking = false;
  let attempted = false;
  async function checkLogin() {
    if (checking || attempted) return;
    checking = true;
    try {
      const context = await chrome.runtime.sendMessage({
        type: "flowkey-panel-context",
      });
      if (!context?.autoLogin || !context.hasPassword) return;
      if (location.pathname.replace(/\/$/, "") !== "/sign-in") {
        const login = [...document.querySelectorAll("a[href]")].find(
          (a) =>
            visible(a) &&
            new URL(a.href, location.href).origin === location.origin &&
            new URL(a.href, location.href).pathname === "/sign-in" &&
            /^(登录|登 录|Sign in|Login)$/i.test(a.textContent.trim()),
        );
        if (login) {
          attempted = true;
          location.assign("https://aicodelink.top/sign-in");
        }
        return;
      }
      const password = [
        ...document.querySelectorAll('input[type="password"]'),
      ].find(visible);
      if (!password) return;
      const form = password.closest("form") || document;
      const inputs = [
        ...form.querySelectorAll(
          'input:not([type="hidden"]):not([type="password"]):not([type="checkbox"]):not([type="submit"])',
        ),
      ].filter(visible);
      const account =
        inputs.find((e) =>
          /email|username|account/i.test(
            [e.name, e.id, e.type, e.autocomplete].join(" "),
          ),
        ) ||
        (inputs.length === 1 && inputs[0]);
      const submit = [
        ...form.querySelectorAll('button,[role="button"],input[type="submit"]'),
      ].find(
        (e) =>
          visible(e) &&
          /^(登录|登 录|Sign in|Log in|Login)$/i.test(
            (e.innerText || e.value || "").trim(),
          ),
      );
      if (!account || !submit) {
        label.textContent = "无法识别登录表单，请手动登录";
        return;
      }
      if (
        [
          ...form.querySelectorAll(
            'iframe[src*="captcha"],iframe[src*="turnstile"],input[name*="captcha"],input[autocomplete="one-time-code"]',
          ),
        ].some(visible)
      ) {
        label.textContent = "请手动完成登录验证码";
        return;
      }
      attempted = true;
      const credentials = await chrome.runtime.sendMessage({
        type: "flowkey-login-credentials",
      });
      if (!credentials?.ok) {
        label.textContent = credentials?.error || "请先填写登录配置";
        return;
      }
      setInput(account, credentials.account);
      setInput(password, credentials.password);
      await new Promise((r) => setTimeout(r, 150));
      if (submit.disabled || submit.getAttribute("aria-disabled") === "true") {
        label.textContent = "登录按钮不可用，请手动完成验证";
        return;
      }
      submit.click();
      label.textContent = "已提交登录；如有验证码请手动完成";
    } catch {
      label.textContent = "自动登录未完成，请检查配置或手动登录";
    } finally {
      checking = false;
    }
  }
  let timer;
  new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(checkLogin, 500);
  }).observe(document.body, { subtree: true, childList: true });
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message.type === "flowkey-panel-open") host.style.display = "block";
    if (message.type === "flowkey-login-check") {
      attempted = false;
      checkLogin();
    }
  });
  checkLogin();
})();
