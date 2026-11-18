export const cardHelperSiteHtml = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"></head><body>
<div id="app"></div>
<script>
var state = {
  variant: 'normal',
  lang: 'zh',
  formDelay: 300,
  revealDelay: 180,
  rows: [],
  saved: 0,
  savedForm: null,
  overviewCreateClicks: 0,
  filterValue: '',
  clipboard: 'sk-old-customer-fixture',
  newKey: 'sk-aB19Z-fixture',
  mobile: false
};
window.state = state;
window.saved = 0;
window.savedForm = null;
window.chrome = { runtime: { id: 'fixture-extension', onMessage: { addListener: function (fn) { window.listener = fn; } } } };
Object.defineProperty(navigator, 'clipboard', {
  value: {
    writeText: async function (value) { state.clipboard = value; },
    readText: async function () { return state.clipboard; }
  }
});
window.call = function (action, payload) {
  return new Promise(function (resolve) {
    window.listener({ type: 'flowkey-card-helper', action: action, payload: payload }, { id: 'fixture-extension' }, resolve);
  });
};
function L(key) {
  var zh = { nav: 'API 密钥', create: '创建 API 密钥', name: '名称', group: '分组', unlimited: '无限配额', quota: '额度 (USD)', save: '保存更改', close: '关闭', filter: '按名称筛选...' };
  var tw = { nav: 'API 金鑰', create: '建立 API 金鑰', name: '名稱', group: '分組', unlimited: '無限配額', quota: '額度 (USD)', save: '儲存變更', close: '關閉', filter: '按名稱篩選...' };
  var en = { nav: 'API Keys', create: 'Create API Key', name: 'Name', group: 'Group', unlimited: 'Unlimited Quota', quota: 'Quota (USD)', save: 'Save changes', close: 'Close', filter: 'Filter by name...' };
  return (state.lang === 'en' ? en : state.lang === 'zhTW' ? tw : zh)[key];
}
var currentPopover = null;
function closePopover() { if (currentPopover) { currentPopover.remove(); currentPopover = null; } }
function toggleReveal(trigger, row) {
  if (trigger.getAttribute('aria-expanded') === 'true') { trigger.setAttribute('aria-expanded', 'false'); closePopover(); return; }
  trigger.setAttribute('aria-expanded', 'true');
  closePopover();
  var pop = document.createElement('div');
  pop.setAttribute('data-slot', 'popover-content');
  var title = document.createElement('p'); title.textContent = '完整 API 密钥';
  var input = document.createElement('input'); input.readOnly = true; input.value = '';
  pop.append(title, input); document.body.append(pop); currentPopover = pop;
  if (state.variant === 'reveal-fails') { input.value = 'sk-abc***masked'; return; }
  setTimeout(function () { if (document.body.contains(pop)) input.value = row.key; }, state.revealDelay);
}
function makeKeyCell(row) {
  var wrap = document.createElement('div'); wrap.className = 'key-cell';
  var masked = document.createElement('button'); masked.className = 'masked';
  masked.setAttribute('aria-expanded', 'false');
  var span = document.createElement('span'); span.textContent = 'sk-****'; masked.append(span);
  masked.onclick = function () { toggleReveal(masked, row); };
  var copy = document.createElement('button'); copy.className = 'copy';
  copy.setAttribute('aria-label', '复制 API 密钥'); copy.innerHTML = '<svg class="lucide-copy"></svg>';
  copy.onclick = function () { if (state.variant !== 'copy-fails') navigator.clipboard.writeText(row.key); };
  wrap.append(masked, copy);
  return wrap;
}
function filteredRows() {
  var term = state.filterValue.trim().toLowerCase();
  return state.rows.filter(function (row) { return !term || row.name.toLowerCase().indexOf(term) >= 0; });
}
function renderRows() {
  var rowsEl = document.getElementById('rows');
  var cardsEl = document.getElementById('cards');
  if (!rowsEl || !cardsEl) return;
  rowsEl.replaceChildren(); cardsEl.replaceChildren();
  var table = rowsEl.closest('table');
  var list = filteredRows();
  if (state.mobile) {
    table.hidden = true; cardsEl.hidden = false;
    list.forEach(function (row) {
      var card = document.createElement('div'); card.className = 'card';
      var name = document.createElement('div'); name.className = 'card-name'; name.textContent = row.name;
      card.append(name, makeKeyCell(row));
      cardsEl.append(card);
    });
    return;
  }
  table.hidden = false; cardsEl.hidden = true;
  list.forEach(function (row) {
    var tr = document.createElement('tr'); tr.setAttribute('data-slot', 'table-row'); tr.setAttribute('data-name', row.name);
    var nameCell = document.createElement('td'); nameCell.setAttribute('data-slot', 'table-cell');
    nameCell.setAttribute('data-column-id', 'name');
    var nameSpan = document.createElement('span'); nameSpan.textContent = row.name; nameCell.append(nameSpan);
    var keyCell = document.createElement('td'); keyCell.setAttribute('data-slot', 'table-cell');
    keyCell.setAttribute('data-column-id', 'key'); keyCell.append(makeKeyCell(row));
    tr.append(nameCell, keyCell); rowsEl.append(tr);
  });
}
function renderOverview(app) {
  var nav = document.createElement('nav');
  var link = document.createElement('a'); link.href = '/keys'; link.textContent = L('nav');
  link.onclick = function (event) { event.preventDefault(); window.navigate('/keys'); };
  nav.append(link);
  var main = document.createElement('main');
  var title = document.createElement('h1'); title.textContent = '概览';
  var create = document.createElement('button'); create.textContent = L('create');
  create.onclick = function () { state.overviewCreateClicks += 1; };
  main.append(title, create);
  app.append(nav, main);
}
function renderKeys(app) {
  var main = document.createElement('main');
  var title = document.createElement('h1'); title.textContent = L('nav'); main.append(title);
  var filter = document.createElement('input'); filter.id = 'filter'; filter.placeholder = L('filter');
  filter.addEventListener('input', function () { state.filterValue = filter.value; renderRows(); });
  var create = document.createElement('button'); create.textContent = L('create');
  create.onclick = openDrawer;
  var first = document.createElement('button'); first.setAttribute('aria-label', '转到第一页'); first.disabled = true; first.textContent = '1';
  var table = document.createElement('table');
  table.innerHTML = '<thead><tr><th>名称</th><th>API 密钥</th></tr></thead><tbody id="rows"></tbody>';
  var cards = document.createElement('div'); cards.id = 'cards';
  main.append(filter, create, first, table, cards);
  app.append(main);
  filter.value = state.filterValue;
  renderRows();
}
function openDrawer() {
  if (document.querySelector('[data-slot="sheet-content"]')) return;
  closePopover();
  var drawer = document.createElement('div');
  drawer.setAttribute('role', 'dialog'); drawer.setAttribute('aria-modal', 'true');
  drawer.setAttribute('data-slot', 'sheet-content');
  var form = document.createElement('form'); form.id = 'api-key-form';
  form.setAttribute('aria-busy', 'true'); form.setAttribute('inert', '');
  var nameItem = document.createElement('div'); nameItem.setAttribute('data-slot', 'form-item');
  var nameLabel = document.createElement('label'); nameLabel.textContent = L('name'); nameLabel.setAttribute('for', 'f-name');
  var nameInput = document.createElement('input'); nameInput.id = 'f-name';
  nameItem.append(nameLabel, nameInput); form.append(nameItem);

  var groupItem = document.createElement('div'); groupItem.setAttribute('data-slot', 'form-item');
  var groupLabel = document.createElement('label'); groupLabel.textContent = L('group');
  var groupButton = document.createElement('button'); groupButton.type = 'button'; groupButton.id = 'f-group';
  groupButton.setAttribute('role', 'combobox'); groupButton.setAttribute('aria-expanded', 'false');
  var groupBold = document.createElement('span'); groupBold.className = 'block truncate font-medium'; groupBold.textContent = 'auto';
  var groupDesc = document.createElement('span'); groupDesc.className = 'desc'; groupDesc.textContent = '默认';
  var groupSpan = document.createElement('span'); groupSpan.append(groupBold, groupDesc);
  groupButton.append(groupSpan);
  groupItem.append(groupLabel, groupButton); form.append(groupItem);

  var unlimitedItem = document.createElement('div'); unlimitedItem.setAttribute('data-slot', 'form-item');
  var unlimitedLabel = document.createElement('label'); unlimitedLabel.textContent = L('unlimited'); unlimitedLabel.setAttribute('for', 'f-unlimited');
  var unlimited = document.createElement('button'); unlimited.type = 'button'; unlimited.id = 'f-unlimited';
  unlimited.setAttribute('role', 'switch'); unlimited.setAttribute('aria-checked', 'true');
  unlimitedItem.append(unlimitedLabel, unlimited); form.append(unlimitedItem);

  var quotaItem = document.createElement('div'); quotaItem.setAttribute('data-slot', 'form-item'); quotaItem.hidden = true;
  var quotaLabel = document.createElement('label'); quotaLabel.textContent = L('quota'); quotaLabel.setAttribute('for', 'f-quota');
  var quotaInput = document.createElement('input'); quotaInput.id = 'f-quota'; quotaInput.type = 'number'; quotaInput.value = '10';
  quotaItem.append(quotaLabel, quotaInput); form.append(quotaItem);

  var footer = document.createElement('div'); footer.setAttribute('data-slot', 'sheet-footer');
  var closeButton = document.createElement('button'); closeButton.textContent = L('close');
  closeButton.onclick = function () { drawer.remove(); closePopover(); };
  var saveButton = document.createElement('button'); saveButton.textContent = L('save'); saveButton.disabled = true;
  footer.append(closeButton, saveButton); drawer.append(form, footer);
  document.body.append(drawer);

  var groupList = null;
  var groupPopover = null;
  groupButton.onclick = function () {
    if (groupPopover) { groupPopover.remove(); groupPopover = null; groupList = null; groupButton.setAttribute('aria-expanded', 'false'); return; }
    groupPopover = document.createElement('div'); groupPopover.setAttribute('role', 'dialog');
    groupPopover.setAttribute('data-slot', 'popover-content');
    var search = document.createElement('input'); search.setAttribute('role', 'combobox');
    search.setAttribute('cmdk-input', ''); search.placeholder = '搜索...';
    groupList = document.createElement('div'); groupList.setAttribute('role', 'listbox');
    var values = state.variant === 'ambiguous' ? ['codex', 'codex'] : ['codex', 'default', 'codex-不降智', 'codex-福利', 'codex-稳'];
    values.forEach(function (value) {
      var option = document.createElement('button'); option.type = 'button'; option.setAttribute('role', 'option');
      option.setAttribute('data-slot', 'command-item');
      var main = document.createElement('span');
      var mainLabel = document.createElement('span'); mainLabel.className = 'font-medium'; mainLabel.textContent = value;
      var desc = document.createElement('span'); desc.className = 'desc'; desc.textContent = '纯pro号池';
      main.append(mainLabel, desc);
      var ratio = document.createElement('span'); ratio.textContent = '0.5x';
      option.append(main, ratio);
      option.onclick = function () {
        groupBold.textContent = value;
        groupButton.setAttribute('aria-expanded', 'false');
        // Base UI keeps the popover mounted during its exit animation.
        setTimeout(function () { if (groupPopover) { groupPopover.remove(); groupPopover = null; groupList = null; } }, 150);
      };
      groupList.append(option);
    });
    groupPopover.append(search, groupList);
    groupButton.setAttribute('aria-expanded', 'true'); document.body.append(groupPopover);
  };
  unlimited.onclick = function () {
    var next = unlimited.getAttribute('aria-checked') !== 'true';
    unlimited.setAttribute('aria-checked', String(next));
    quotaItem.hidden = !next ? false : true;
    if (!next) quotaInput.value = '10';
  };
  saveButton.onclick = function () {
    if (saveButton.disabled) return;
    state.saved += 1; window.saved = state.saved;
    state.savedForm = { name: nameInput.value, group: groupBold.textContent.trim(), unlimited: unlimited.getAttribute('aria-checked'), quota: quotaInput.value };
    window.savedForm = state.savedForm;
    state.rows.unshift({ name: nameInput.value, key: state.newKey, group: groupBold.textContent.trim() });
    drawer.remove(); closePopover(); renderRows();
  };
  setTimeout(function () {
    if (!document.body.contains(form)) return;
    form.removeAttribute('inert'); form.setAttribute('aria-busy', 'false');
    saveButton.disabled = false;
  }, state.formDelay);
}
function render() {
  var app = document.getElementById('app');
  app.replaceChildren();
  closePopover();
  if (location.pathname.replace(/\\/+$/, '') === '/keys') renderKeys(app);
  else renderOverview(app);
}
window.render = render;
window.navigate = function (path) { history.pushState({}, '', path); render(); };
window.addEventListener('popstate', render);
render();
</script></body></html>`;
