// Isolated extension content script. Uses the rendered UI, never cookies or private API endpoints.
(() => {
  if (window.__flowkeyCardHelperInstalled) return;
  window.__flowkeyCardHelperInstalled = true;
  let running = false;
  let prepared = null;
  const text = (element) =>
    (element?.innerText || element?.textContent || "")
      .replace(/\s+/g, " ")
      .trim();
  const visible = (element) =>
    !!element &&
    element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility !== "hidden";
  const all = (selector, root = document) =>
    [...root.querySelectorAll(selector)].filter(visible);
  const normalize = (value) => value.replace(/[\s：:*]/g, "").toLowerCase();
  const same = (value, names) =>
    names.some((name) => normalize(value) === normalize(name));
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function wait(get, description, timeout = 18000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const value = get();
      if (value) return value;
      await sleep(120);
    }
    throw new Error(
      `等待超时：${description}。请检查登录状态或页面控件是否已更改。`,
    );
  }
  function click(element) {
    if (element.disabled || element.getAttribute("aria-disabled") === "true")
      throw new Error("目标控件尚未启用。");
    element.scrollIntoView({ block: "center" });
    element.click();
  }
  function button(names, root = document) {
    return all('button,a,[role="button"],[role="menuitem"]', root).find(
      (e) =>
        same(text(e), names) || same(e.getAttribute("aria-label") || "", names),
    );
  }
  function dialog() {
    return all(
      '[role="dialog"],[aria-modal="true"],.semi-sidesheet-inner,.semi-modal-content,[data-slot="sheet-content"],[data-slot="dialog-content"]',
    )
      .reverse()
      .find((e) => all("input", e).length);
  }
  function labelled(names, selector, root) {
    for (const element of all(selector, root)) {
      const labels = [...(element.labels || [])].map(text);
      const ids = (element.getAttribute("aria-labelledby") || "")
        .split(" ")
        .filter(Boolean);
      labels.push(
        element.getAttribute("aria-label") || "",
        ...ids.map((id) => text(document.getElementById(id))),
      );
      if (labels.some((label) => same(label, names))) return element;
    }
    for (const label of all("label", root)) {
      if (!same(text(label), names)) continue;
      const control = label.htmlFor
        ? document.getElementById(label.htmlFor)
        : null;
      if (control?.matches(selector) && visible(control)) return control;
      let parent = label.parentElement;
      for (
        let i = 0;
        i < 3 && parent && root.contains(parent);
        i++, parent = parent.parentElement
      ) {
        const controls = all(selector, parent);
        if (controls.length === 1) return controls[0];
      }
    }
    return null;
  }
  function setInput(element, value) {
    const setter = Object.getOwnPropertyDescriptor(
      element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype,
      "value",
    ).set;
    element.focus();
    setter.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
    element.blur();
  }
  function rowFor(name) {
    const rows = all('tr,[role="row"],[data-slot="table-row"]');
    const matches = rows.filter((row) =>
      all('td,[role="cell"],[data-slot="table-cell"]', row).some(
        (cell) => text(cell) === name,
      ),
    );
    if (matches.length > 1)
      throw new Error("列表中有多个同名密钥，已停止，请使用唯一名称。");
    return matches[0];
  }
  const nameInput = (root) =>
    labelled(
      ["名称", "Name", "密钥名称", "Token name"],
      'input:not([type="hidden"])',
      root,
    );
  const quotaInput = (root) =>
    labelled(
      [
        "额度 (USD)",
        "额度（USD）",
        "Quota (USD)",
        "Quota ($)",
        "额度 ($)",
        "额度（$）",
        "额度",
        "Quota",
      ],
      "input",
      root,
    );
  const unlimitedSwitch = (root) =>
    labelled(
      ["无限配额", "Unlimited quota", "无限额度", "Unlimited"],
      '[role="switch"],input[type="checkbox"],[role="checkbox"]',
      root,
    );
  function checked(control) {
    if (control instanceof HTMLInputElement) return control.checked;
    if (control.hasAttribute("aria-checked"))
      return control.getAttribute("aria-checked") === "true";
    const state = control.getAttribute("data-state");
    if (state === "checked" || state === "unchecked")
      return state === "checked";
    throw new Error("无法可靠读取无限配额开关状态，已停止。");
  }
  const optionName = (element) =>
    (element instanceof HTMLOptionElement
      ? element.value || text(element)
      : element.getAttribute("data-value") ||
        (element.innerText || element.textContent || "").trim().split(/\s+/)[0]
    ).trim();
  const exactGroup = (element, name) =>
    optionName(element).toLowerCase() === name.toLowerCase();
  async function prepare({ name, quota, group: groupName = "codex" }) {
    if (dialog()) throw new Error("请先关闭站点当前编辑弹窗，再从助手开始。");
    if (!button(["创建 API 密钥", "创建API密钥", "Create API Key"])) {
      click(
        await wait(
          () => button(["API 密钥", "API密钥", "API Keys"]),
          "API 密钥导航",
        ),
      );
    }
    const create = await wait(
      () => button(["创建 API 密钥", "创建API密钥", "Create API Key"]),
      "创建 API 密钥按钮",
    );
    // Use the site's name filter to verify uniqueness and locate the newly created row afterwards.
    const filter = all("input").find((e) =>
      /按名称筛选|Filter by name|Search by name/i.test(e.placeholder),
    );
    if (filter) {
      setInput(filter, name);
      await sleep(650);
    }
    if (rowFor(name))
      throw new Error("站点已存在这个名称的密钥，未创建。请核对或改用新名称。");
    click(create);
    let root = await wait(dialog, "创建密钥弹窗");
    const nameField = await wait(() => nameInput(root), "名称输入框");
    setInput(nameField, name);
    const group = await wait(
      () =>
        labelled(
          ["分组", "选择分组", "Group", "Token Group"],
          '[role="combobox"],select',
          root,
        ) ||
        all('[role="combobox"],select', root).find((e) =>
          /选择分组|Select a group|Choose Group/i.test(
            text(e) + " " + e.getAttribute("data-placeholder"),
          ),
        ),
      "分组选择框",
    );
    if (group instanceof HTMLSelectElement) {
      const options = [...group.options].filter((o) =>
        exactGroup(o, groupName),
      );
      if (options.length !== 1)
        throw new Error("所选分组不存在或不唯一，请核对完整分组名称。");
      group.value = options[0].value;
      group.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      click(group);
      const option = await wait(() => {
        const options = all(
          '[role="option"],.semi-select-option,[cmdk-item]',
        ).filter((e) => exactGroup(e, groupName));
        if (options.length > 1)
          throw new Error("所选分组存在重名，无法唯一匹配，已停止。");
        return options[0];
      }, "Codex 分组");
      click(option);
    }
    root = dialog() || root;
    const unlimited = await wait(() => unlimitedSwitch(root), "无限配额开关");
    if (checked(unlimited)) {
      click(unlimited);
      await wait(
        () => !checked(unlimitedSwitch(dialog() || root)),
        "关闭无限配额",
      );
    }
    const quotaField = await wait(() => {
      const e = quotaInput(dialog() || root);
      return e && !e.disabled && e;
    }, "额度 (USD) 输入框");
    setInput(quotaField, quota);
    await sleep(200);
    verify(name, quota, groupName);
    prepared = { name, quota, group: groupName, root: dialog() };
    return {};
  }
  async function listGroups() {
    if (dialog()) throw new Error("请先关闭站点当前编辑弹窗，再读取分组。");
    if (!button(["创建 API 密钥", "创建API密钥", "Create API Key"]))
      click(
        await wait(
          () => button(["API 密钥", "API密钥", "API Keys"]),
          "API 密钥导航",
        ),
      );
    click(
      await wait(
        () => button(["创建 API 密钥", "创建API密钥", "Create API Key"]),
        "创建按钮",
      ),
    );
    const root = await wait(dialog, "创建弹窗");
    const group = await wait(
      () =>
        labelled(
          ["分组", "选择分组", "Group", "Token Group"],
          '[role="combobox"],select',
          root,
        ),
      "分组选择框",
    );
    if (!(group instanceof HTMLSelectElement)) click(group);
    const options = await wait(() => {
      const list =
        group instanceof HTMLSelectElement
          ? [...group.options]
          : all('[role="option"],.semi-select-option,[cmdk-item]');
      return list.length && list;
    }, "分组选项");
    const groups = [...new Set(options.map(optionName).filter(Boolean))];
    if (!(group instanceof HTMLSelectElement)) {
      click(options[0]);
      await sleep(100);
    }
    const close =
      button(["取消", "Cancel", "关闭", "Close"], root) ||
      all("button", root).find((e) => e.querySelector("svg.lucide-x"));
    if (!close) throw new Error("找不到关闭按钮，请手动关闭创建弹窗后重试。");
    click(close);
    await wait(() => !dialog(), "关闭未提交表单");
    return { groups };
  }
  function verify(name, quota, groupName = "codex") {
    const root = dialog();
    if (!root || nameInput(root)?.value.trim() !== name)
      throw new Error("名称回读不一致，未保存。");
    const group = labelled(
      ["分组", "选择分组", "Group", "Token Group"],
      '[role="combobox"],select',
      root,
    );
    const groupText =
      group instanceof HTMLSelectElement
        ? group.selectedOptions[0]?.textContent
        : text(group);
    if (
      !group ||
      (group instanceof HTMLSelectElement
        ? group.value
        : (groupText || "").trim().split(/\s+/)[0]
      ).toLowerCase() !== groupName.toLowerCase()
    )
      throw new Error("所选分组回读不一致，未保存。");
    const unlimited = unlimitedSwitch(root),
      field = quotaInput(root);
    if (!unlimited || checked(unlimited))
      throw new Error("无限配额没有关闭，未保存。");
    if (
      !field ||
      !field.value.trim() ||
      !Number.isFinite(Number(field.value)) ||
      Number(field.value) !== Number(quota)
    )
      throw new Error("额度回读与金额 × 倍率不一致，未保存。");
  }
  function encode(value) {
    if (!/^sk-[A-Za-z0-9_-]{8,4093}$/.test(value))
      throw new Error(
        "没有读取到完整的新密钥，未生成卡密。请手动复制后使用恢复功能。",
      );
    return (
      "augenstern-" +
      [...value]
        .map((c) =>
          c >= "a" && c <= "z"
            ? String.fromCharCode(219 - c.charCodeAt(0))
            : c >= "A" && c <= "Z"
              ? String.fromCharCode(155 - c.charCodeAt(0))
              : c,
        )
        .join("")
    );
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
    verify(name, quota, groupName);
    const saveButton = button(
      [
        "保存修改",
        "Save changes",
        "Save Changes",
        "创建",
        "Create",
        "保存",
        "Save",
      ],
      dialog(),
    );
    if (!saveButton) throw new Error("未找到保存修改按钮。");
    prepared = null; // Never retry a submitted creation automatically.
    click(saveButton);
    await wait(() => !dialog(), "保存后关闭弹窗");
    const row = await wait(() => rowFor(name), "新密钥出现在列表中");
    const copy = all('button,[role="button"]', row).find(
      (e) =>
        /复制|copy/i.test(
          [
            e.getAttribute("aria-label"),
            e.title,
            e.getAttribute("data-tooltip"),
            text(e),
          ].join(" "),
        ) ||
        e.querySelector('svg.lucide-copy,[data-lucide="copy"],.lucide-copy'),
    );
    if (!copy)
      throw new Error(
        "密钥已创建，但未找到该行的复制按钮。请在站点复制完整密钥后使用恢复功能。",
      );
    // Clear first so a failed copy cannot silently reuse a previous customer's key.
    await navigator.clipboard.writeText("");
    click(copy);
    const key = await readNewClipboard();
    return { card: encode(key) };
  }
  // Clipboard is asynchronous, unlike DOM polling.
  async function readNewClipboard() {
    for (let i = 0; i < 30; i++) {
      const value = (await navigator.clipboard.readText()).trim();
      if (value) return value;
      await sleep(150);
    }
    throw new Error("复制后剪贴板仍为空，请手动复制完整密钥并恢复。");
  }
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
    running = true;
    (async () => {
      if (location.origin !== "https://aicodelink.top")
        throw new Error("仅支持 aicodelink.top。");
      if (message.action === "groups") return listGroups();
      const { name, quota, group = "codex" } = message.payload || {};
      if (
        typeof group !== "string" ||
        !group.trim() ||
        group.length > 200 ||
        typeof name !== "string" ||
        !name.trim() ||
        name.length > 100 ||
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
