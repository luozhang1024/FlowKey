// Isolated extension content script for aicodelink.top (New API v1.0.0-rc.51 UI).
// Uses the rendered page only: no cookies, no private management API, no hidden endpoints.
(() => {
  if (window.__flowkeyCardHelperInstalled) return;
  window.__flowkeyCardHelperInstalled = true;

  const SITE_ORIGIN = "https://aicodelink.top";
  const KEY_PATTERN = /^sk-[A-Za-z0-9_-]{8,4093}$/;
  const NAME_LABELS = ["名称", "名稱", "Name", "密钥名称", "Token name"];
  const GROUP_LABELS = ["分组", "分組", "Group", "选择分组", "Token Group"];
  const QUOTA_LABELS = [
    "额度 (USD)",
    "額度 (USD)",
    "额度（USD）",
    "Quota (USD)",
    "Quota ({{currency}})",
    "Quota ($)",
    "额度 ($)",
    "额度（$）",
    "额度",
    "額度",
    "Quota",
  ];
  const UNLIMITED_LABELS = [
    "无限配额",
    "無限配額",
    "无限额度",
    "Unlimited Quota",
    "Unlimited quota",
    "Unlimited",
  ];
  const CREATE_NAMES = [
    "创建 API 密钥",
    "创建API密钥",
    "創建 API 金鑰",
    "建立 API 金鑰",
    "Create API Key",
  ];
  const NAV_NAMES = [
    "API 密钥",
    "API密钥",
    "API 金鑰",
    "API Keys",
    "API keys",
  ];
  const SAVE_NAMES = [
    "保存更改",
    "保存修改",
    "儲存變更",
    "Save changes",
    "Save Changes",
    "保存",
    "Save",
  ];
  const CLOSE_NAMES = ["取消", "Cancel", "关闭", "關閉", "Close"];

  let running = false;
  let prepared = null;

  // ---------------------------------------------------------------- DOM utils
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const text = (element) =>
    (element?.innerText || element?.textContent || "")
      .replace(/\s+/g, " ")
      .trim();
  const normalize = (value) =>
    String(value ?? "")
      .replace(/[\s：:*·•()（）[\]【】]/g, "")
      .toLowerCase();
  const visible = (element) =>
    !!element &&
    element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility !== "hidden";
  const all = (selector, root = document) =>
    [...root.querySelectorAll(selector)].filter(visible);
  const same = (value, names) =>
    names.some((name) => normalize(value) === normalize(name));

  async function wait(get, description, timeout = 25000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const value = get();
      if (value) return value;
      await sleep(120);
    }
    throw new Error(
      `等待超时：${description}。请确认已登录、页面语言为中文或英文，并保持 API 密钥页打开。`,
    );
  }

  function click(element) {
    if (!element) throw new Error("目标控件不存在，页面可能已变化。");
    if (
      element.disabled ||
      element.getAttribute("aria-disabled") === "true"
    )
      throw new Error("目标控件尚未启用。");
    element.scrollIntoView({ block: "center" });
    element.click();
  }

  const clickable = (root = document) =>
    all('button,a,[role="button"],[role="menuitem"]', root);

  function findButton(names, root = document) {
    return clickable(root).find(
      (element) =>
        same(text(element), names) ||
        same(element.getAttribute("aria-label") || "", names) ||
        same(element.getAttribute("title") || "", names),
    );
  }

  async function waitButton(names, description, root = document, timeout = 30000) {
    const element = await wait(
      () => findButton(names, root),
      description,
      timeout,
    );
    await wait(
      () =>
        !element.disabled &&
        element.getAttribute("aria-disabled") !== "true",
      `${description}可用`,
      15000,
    );
    // React may replace the node while it enables; use the fresh one.
    return findButton(names, root) || element;
  }

  function controlByLabel(names, selector, root = document) {
    const wanted = names.map(normalize);
    for (const element of all(selector, root)) {
      const labels = [...(element.labels || [])].map(text);
      for (const id of (element.getAttribute("aria-labelledby") || "")
        .split(/\s+/)
        .filter(Boolean)) {
        const label = document.getElementById(id);
        if (label) labels.push(text(label));
      }
      labels.push(element.getAttribute("aria-label") || "");
      if (labels.some((label) => wanted.includes(normalize(label))))
        return element;
    }
    for (const label of all("label", root)) {
      if (!wanted.includes(normalize(text(label)))) continue;
      const id = label.getAttribute("for");
      if (id) {
        const element = document.getElementById(id);
        if (element?.matches(selector) && visible(element)) return element;
      }
      let scope = label.parentElement;
      for (let depth = 0; scope && depth < 4; depth++, scope = scope.parentElement) {
        const found = all(selector, scope);
        if (found.length === 1) return found[0];
        if (found.length > 1) {
          const enabled = found.filter((item) => !item.disabled);
          if (enabled.length === 1) return enabled[0];
        }
        if (scope === root) break;
      }
    }
    return null;
  }

  function setInput(element, value) {
    const prototype =
      element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, "value").set;
    element.focus();
    setter.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
    element.blur();
  }

  function checked(control) {
    if (control instanceof HTMLInputElement) return control.checked;
    if (control.hasAttribute("aria-checked"))
      return control.getAttribute("aria-checked") === "true";
    const state = control.getAttribute("data-state");
    if (state === "checked" || state === "unchecked")
      return state === "checked";
    if (control.hasAttribute("data-checked")) return true;
    if (control.hasAttribute("data-unchecked")) return false;
    throw new Error("无法可靠读取无限配额开关状态，已停止。");
  }

  // ------------------------------------------------------------ page scoping
  // Deliberately does NOT accept arbitrary [role="dialog"] elements: the Base UI
  // group popover is also role="dialog" and contains a cmdk search input.
  function dialog() {
    return (
      all('[data-slot="sheet-content"],[role="dialog"],[aria-modal="true"]')
        .filter((element) => element.querySelector("form#api-key-form"))
        .reverse()[0] || null
    );
  }

  const formRoot = () =>
    dialog()?.querySelector("form#api-key-form") || dialog();

  async function waitFormReady(root) {
    const form = await wait(
      () => root.querySelector("form#api-key-form") || root,
      "创建密钥表单",
      20000,
    );
    // The real drawer marks the form busy/inert while groups and models load.
    await wait(
      () =>
        form.getAttribute("aria-busy") !== "true" &&
        !form.inert &&
        !form.querySelector("[inert='']"),
      "创建密钥表单加载完成",
      30000,
    );
    await wait(
      () => {
        const button = findButton(SAVE_NAMES, root);
        return button && !button.disabled;
      },
      "保存按钮可用",
      15000,
    );
    await sleep(120);
  }

  function filterInput() {
    return all("input").find((element) =>
      /按名称筛选|按名稱篩選|filter by name|search by name/i.test(
        element.getAttribute("placeholder") || "",
      ),
    );
  }

  function rowFor(name) {
    const rows = all('tr,[role="row"],[data-slot="table-row"]');
    const matches = rows.filter((row) => {
      const nameCell =
        row.querySelector('[data-column-id="name"]') ||
        all('td,[role="cell"],[data-slot="table-cell"]', row).find(
          (cell) => text(cell) === name,
        );
      return nameCell && text(nameCell) === name;
    });
    if (matches.length > 1)
      throw new Error("列表中出现多个同名密钥，已停止，请使用唯一名称。");
    if (matches.length === 1) return matches[0];
    // Narrow windows render a mobile card list instead of table rows.
    if (all("table,[role='table']").length) return null;
    for (const node of all("div,span,p")) {
      if (text(node) !== name) continue;
      let scope = node;
      for (let depth = 0; scope && depth < 5; depth++, scope = scope.parentElement) {
        if (scope === document.body) break;
        const buttons = [...scope.querySelectorAll('button,[role="button"]')];
        if (
          buttons.some(
            (button) =>
              /^sk-/.test(text(button)) ||
              !!button.querySelector(
                'svg.lucide-copy,[data-lucide="copy"],.lucide-copy',
              ),
          )
        )
          return scope;
      }
    }
    return null;
  }

  function errorToast() {
    return (
      all('[data-sonner-toast],[role="alert"]')
        .map(text)
        .filter(Boolean)
        .slice(-1)[0] || ""
    );
  }

  // --------------------------------------------------------------- navigation
  const onKeysPage = () =>
    location.pathname.replace(/\/+$/, "") === "/keys";

  async function openKeysPage() {
    if (onKeysPage() && findButton(CREATE_NAMES)) {
      await waitButton(CREATE_NAMES, "API 密钥页创建按钮");
      return;
    }
    const navPath = (anchor) => {
      try {
        return (
          new URL(anchor.href, location.href).pathname.replace(/\/+$/, "") ===
          "/keys"
        );
      } catch {
        return false;
      }
    };
    const nav =
      findButton(NAV_NAMES) ||
      all("a[href]").find(navPath) ||
      [...document.querySelectorAll("a[href]")].find(navPath);
    if (!nav)
      throw new Error(
        "未找到“API 密钥”入口。请确认已登录，并停留在 dashboard 页面后重试。",
      );
    click(nav);
    await wait(onKeysPage, "进入 API 密钥页", 20000);
    await waitButton(CREATE_NAMES, "API 密钥页创建按钮");
  }

  async function ensureFirstPage() {
    const first = all("button").find((button) =>
      /go to first page|转到第一页|第一页|first page/i.test(
        [text(button), button.getAttribute("aria-label") || ""].join(" "),
      ),
    );
    if (first && !first.disabled) {
      click(first);
      await sleep(500);
    }
  }

  async function checkDuplicate(name) {
    await ensureFirstPage();
    const filter = filterInput();
    if (!filter) return;
    setInput(filter, name);
    await sleep(700);
    await wait(
      () => !document.querySelector('[data-slot="skeleton"]'),
      "名称筛选结果",
      6000,
    ).catch(() => {});
    await sleep(350);
    if (rowFor(name))
      throw new Error("站点已存在这个名称的密钥，未创建。请改名后重试。");
  }

  async function openCreateDrawer() {
    const create = await waitButton(CREATE_NAMES, "创建 API 密钥按钮");
    click(create);
    const root = await wait(dialog, "创建密钥弹窗", 20000);
    await waitFormReady(root);
    return root;
  }

  async function discardDrawer() {
    const root = dialog();
    if (!root) return;
    const close =
      findButton(CLOSE_NAMES, root) ||
      all("button", root).find((element) =>
        element.querySelector('svg.lucide-x,[data-lucide="x"]'),
      );
    if (!close || close.disabled) return;
    try {
      click(close);
    } catch {
      return;
    }
    await wait(() => !dialog(), "关闭创建弹窗", 8000).catch(() => {});
  }

  // ------------------------------------------------------------------ widgets
  function groupControl(root) {
    return controlByLabel(
      GROUP_LABELS,
      '[role="combobox"],select',
      root,
    );
  }

  function optionValue(element) {
    // cmdk 1.1.1 items do not expose data-value; the first bold span is the
    // group key, followed by description and ratio badge.
    const label = text(
      element.querySelector?.('[class*="font-medium"]'),
    );
    if (label) return label;
    return (
      element.getAttribute?.("data-value") ||
      element.getAttribute?.("value") ||
      text(element).split(/\s+/)[0] ||
      ""
    ).trim();
  }

  function selectedGroup(root) {
    const control = groupControl(root);
    if (!control) return "";
    if (control instanceof HTMLSelectElement)
      return (
        control.selectedOptions[0]?.textContent || control.value || ""
      ).trim();
    // The real combobox renders the selected group in the first bold span,
    // followed by its description and ratio badge.
    const label = text(control.querySelector('span[class*="font-medium"]'));
    if (label) return label.split(/\s+/)[0] || "";
    const firstLine =
      String(control.innerText || control.textContent || "")
        .split(/\n+/)
        .map((line) => line.trim())
        .find(Boolean) || "";
    return firstLine.split(/\s+/)[0] || "";
  }

  async function selectGroup(root, groupName) {
    const control = await wait(
      () => groupControl(formRoot() || root),
      "分组选择框",
      20000,
    );
    if (control instanceof HTMLSelectElement) {
      const options = [...control.options].filter(
        (option) => optionValue(option).toLowerCase() === groupName.toLowerCase(),
      );
      if (options.length !== 1)
        throw new Error("所选分组不存在或不唯一，请核对完整分组名称。");
      control.value = options[0].value;
      control.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
    click(control);
    const option = await wait(() => {
      const matches = all(
        '[role="option"],[data-slot="command-item"],[cmdk-item]',
        document,
      ).filter(
        (element) => optionValue(element).toLowerCase() === groupName.toLowerCase(),
      );
      if (matches.length > 1)
        throw new Error("分组选项存在重名，无法唯一匹配，已停止。");
      return matches[0];
    }, `分组 ${groupName}`);
    click(option);
    await wait(
      () => selectedGroup(formRoot() || root).toLowerCase() === groupName.toLowerCase(),
      "分组选择生效",
      10000,
    );
  }

  async function setFiniteQuota(root, quota) {
    const unlimitedControl = await wait(
      () =>
        controlByLabel(
          UNLIMITED_LABELS,
          '[role="switch"],input[type="checkbox"],[role="checkbox"]',
          formRoot() || root,
        ),
      "无限配额开关",
      20000,
    );
    if (checked(unlimitedControl)) {
      click(unlimitedControl);
      await wait(() => {
        const current = controlByLabel(
          UNLIMITED_LABELS,
          '[role="switch"],input[type="checkbox"],[role="checkbox"]',
          formRoot() || root,
        );
        return current && !checked(current);
      }, "关闭无限配额", 12000);
    }
    const field = await wait(() => {
      const element = controlByLabel(
        QUOTA_LABELS,
        "input",
        formRoot() || root,
      );
      return element && !element.disabled && visible(element) ? element : null;
    }, "额度 (USD) 输入框", 15000);
    // The site pre-fills 10; clear it first, then type the calculated value.
    setInput(field, "");
    await sleep(80);
    setInput(field, quota);
    await wait(
      () => Number(field.value) === Number(quota),
      "额度写入",
      5000,
    );
  }

  function verifyForm(name, quota, groupName) {
    const root = formRoot();
    if (!root) throw new Error("创建密钥弹窗已关闭，未保存。");
    const nameField = controlByLabel(
      NAME_LABELS,
      'input:not([type="hidden"])',
      root,
    );
    if (!nameField || nameField.value.trim() !== name)
      throw new Error("名称回读不一致，未保存。");
    if (selectedGroup(root).toLowerCase() !== groupName.toLowerCase())
      throw new Error("所选分组回读不一致，未保存。");
    const unlimitedControl = controlByLabel(
      UNLIMITED_LABELS,
      '[role="switch"],input[type="checkbox"],[role="checkbox"]',
      root,
    );
    if (!unlimitedControl || checked(unlimitedControl))
      throw new Error("无限配额没有关闭，未保存。");
    const field = controlByLabel(QUOTA_LABELS, "input", root);
    if (
      !field ||
      !field.value.trim() ||
      !Number.isFinite(Number(field.value)) ||
      Number(field.value) !== Number(quota)
    )
      throw new Error("额度回读与金额 × 倍率不一致，未保存。");
  }

  // ------------------------------------------------------------ key extraction
  function keyTrigger(row) {
    return all('button,[role="button"]', row).find((element) => {
      const label = text(element);
      return label.startsWith("sk-") && /[*•…]|\.{3,}/.test(label);
    });
  }

  function copyTrigger(row) {
    return all('button,[role="button"]', row).find((element) => {
      const label = [
        element.getAttribute("aria-label"),
        element.getAttribute("title"),
        element.getAttribute("data-tooltip"),
        text(element),
      ].join(" ");
      return (
        /复制.*(api|密钥|key)|copy.*(api|key)/i.test(label) ||
        !!element.querySelector(
          'svg.lucide-copy,[data-lucide="copy"],.lucide-copy',
        )
      );
    });
  }

  async function revealKey(row) {
    const trigger = keyTrigger(row);
    if (!trigger) return "";
    click(trigger);
    try {
      const value = await wait(() => {
        const popovers = all(
          '[data-slot="popover-content"],[role="dialog"]',
        ).reverse();
        for (const popover of popovers) {
          const field = popover.querySelector(
            "input[readonly],input,textarea",
          );
          const candidate = (field?.value || "").trim();
          if (KEY_PATTERN.test(candidate)) return candidate;
          // The site falls back to the masked value when the reveal API fails;
          // treat that as "not revealed" and use the copy fallback instead.
          if (candidate.startsWith("sk-") && /[*•…]/.test(candidate))
            return "__masked__";
        }
        return "";
      }, "完整 API 密钥", 10000);
      return value === "__masked__" ? "" : value;
    } finally {
      // Clicking the masked trigger again closes the site's key popover.
      try {
        if (trigger.getAttribute("aria-expanded") === "true") trigger.click();
        else
          document.body.dispatchEvent(
            new MouseEvent("mousedown", { bubbles: true }),
          );
      } catch {
        /* best effort */
      }
      await sleep(100);
    }
  }

  async function copyKeyFromSite(row) {
    const trigger = copyTrigger(row);
    if (!trigger) return "";
    const before = await navigator.clipboard
      .readText()
      .catch(() => "");
    click(trigger);
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline) {
      const value = (
        await navigator.clipboard.readText().catch(() => "")
      ).trim();
      if (KEY_PATTERN.test(value) && value !== before) return value;
      await sleep(150);
    }
    return "";
  }

  async function readFullKey(row) {
    const revealed = await revealKey(row).catch(() => "");
    if (revealed) return revealed;
    const copied = await copyKeyFromSite(row).catch(() => "");
    if (copied) return copied;
    throw new Error(
      "密钥已创建，但读取完整值失败。请在站点点击该密钥的掩码或复制按钮，再使用“将剪贴板中的 API 密钥转换为卡密”。",
    );
  }

  function encode(value) {
    if (!KEY_PATTERN.test(value))
      throw new Error(
        "没有读取到完整的新密钥，未生成卡密。请手动复制后使用恢复功能。",
      );
    return (
      "augenstern-" +
      [...value]
        .map((character) =>
          character >= "a" && character <= "z"
            ? String.fromCharCode(219 - character.charCodeAt(0))
            : character >= "A" && character <= "Z"
              ? String.fromCharCode(155 - character.charCodeAt(0))
              : character,
        )
        .join("")
    );
  }

  async function locateRow(name) {
    try {
      return await wait(() => rowFor(name), "新密钥出现在列表中", 12000);
    } catch (error) {
      const filter = filterInput();
      if (!filter?.value.trim()) throw error;
      setInput(filter, "");
      await sleep(900);
      return await wait(() => rowFor(name), "新密钥出现在列表中", 15000);
    }
  }

  // --------------------------------------------------------------- operations
  async function prepare({ name, quota, group: groupName = "codex" }) {
    if (dialog()) throw new Error("请先关闭站点当前编辑弹窗，再从助手开始。");
    await openKeysPage();
    await waitButton(CREATE_NAMES, "创建 API 密钥按钮");
    await checkDuplicate(name);
    let root = null;
    try {
      root = await openCreateDrawer();
      const nameField = await wait(
        () =>
          controlByLabel(
            NAME_LABELS,
            'input:not([type="hidden"])',
            formRoot() || root,
          ),
        "名称输入框",
        15000,
      );
      setInput(nameField, name);
      await selectGroup(root, groupName);
      await setFiniteQuota(root, quota);
      verifyForm(name, quota, groupName);
      prepared = { name, quota, group: groupName, root: dialog() };
      return {};
    } catch (error) {
      await discardDrawer().catch(() => {});
      throw error;
    }
  }

  async function save({ name, quota, group: groupName = "codex" }) {
    if (
      !prepared ||
      prepared.name !== name ||
      prepared.quota !== quota ||
      prepared.group !== groupName ||
      prepared.root !== dialog()
    )
      throw new Error("表单已改变，未保存。");
    verifyForm(name, quota, groupName);
    const root = dialog();
    const footer =
      root?.querySelector('[data-slot="sheet-footer"]') || root;
    let saveButton = await waitButton(
      SAVE_NAMES,
      "保存按钮",
      footer,
      20000,
    );
    prepared = null; // Never retry a submitted creation automatically.
    const freshSave = findButton(SAVE_NAMES, footer);
    if (freshSave && !freshSave.disabled) saveButton = freshSave;
    click(saveButton);
    const closed = await wait(() => !dialog(), "保存后关闭弹窗", 30000)
      .then(() => true)
      .catch(() => false);
    if (!closed) {
      const message = errorToast();
      throw new Error(
        `站点没有关闭保存弹窗${message ? `：${message}` : ""}。请检查表单后重试。`,
      );
    }
    const row = await locateRow(name);
    return { card: encode(await readFullKey(row)) };
  }

  async function listGroups() {
    if (dialog()) throw new Error("请先关闭站点当前编辑弹窗，再读取分组。");
    await openKeysPage();
    const create = await waitButton(CREATE_NAMES, "创建按钮");
    click(create);
    const root = await wait(dialog, "创建弹窗", 20000);
    await waitFormReady(root).catch(() => {});
    const control = await wait(
      () => groupControl(formRoot() || root),
      "分组选择框",
      20000,
    );
    if (!(control instanceof HTMLSelectElement)) click(control);
    const options = await wait(() => {
      const list =
        control instanceof HTMLSelectElement
          ? [...control.options]
          : all(
              '[role="option"],[data-slot="command-item"],[cmdk-item]',
              document,
            );
      return list.length ? list : null;
    }, "分组选项", 20000);
    const groups = [...new Set(options.map(optionValue).filter(Boolean))];
    if (!(control instanceof HTMLSelectElement)) {
      try {
        control.click();
      } catch {
        /* best effort */
      }
      await sleep(200);
    }
    const close = findButton(CLOSE_NAMES, root);
    if (close) click(close);
    await wait(() => !dialog(), "关闭未提交弹窗", 10000).catch(() => {});
    return { groups };
  }

  // ------------------------------------------------------------ message bridge
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (
      sender.id !== chrome.runtime.id ||
      message.type !== "flowkey-card-helper"
    )
      return;
    if (running) {
      respond({ ok: false, error: "站点操作正在执行，请勿重复点击。" });
      return;
    }
    if (location.origin !== SITE_ORIGIN) {
      respond({ ok: false, error: "仅支持 aicodelink.top。" });
      return;
    }
    running = true;
    (async () => {
      if (message.action === "groups") return listGroups();
      const { name, quota, group = "codex" } = message.payload || {};
      if (
        typeof group !== "string" ||
        !group.trim() ||
        group.length > 200 ||
        typeof name !== "string" ||
        !name.trim() ||
        name.length > 100 ||
        typeof quota !== "string" ||
        !/^\d+(\.\d{1,6})?$/.test(quota) ||
        Number(quota) <= 0
      )
        throw new Error("任务参数无效。");
      if (message.action === "prepare") return prepare({ name, quota, group });
      if (message.action === "save") return save({ name, quota, group });
      throw new Error("未知操作。");
    })()
      .then((result) => respond({ ok: true, ...result }))
      .catch((error) =>
        respond({
          ok: false,
          error: error.message || "操作失败，请核对站点状态。",
        }),
      )
      .finally(() => {
        running = false;
      });
    return true;
  });
})();
