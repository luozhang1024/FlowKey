import {
  $,
  money,
  statuses,
  element,
  alert,
  api,
  busy,
  config,
} from "./shared.mjs";
let products = [];
async function refresh() {
  const [inventory, history] = await Promise.all([
    api("/api/admin/products"),
    api("/api/admin/orders"),
  ]);
  products = inventory.products;
  const root = $("#inventory"),
    select = $("#import-form [name=productId]");
  const selected = select.value;
  root.replaceChildren();
  select.replaceChildren();
  if (!products.length)
    root.append(element("p", "还没有商品。先创建商品，再导入卡密。", "empty"));
  for (const product of products) {
    const option = element("option", product.name);
    option.value = product.id;
    select.append(option);
    const row = element("div", undefined, "inventory-row");
    const details = element("div");
    details.append(
      element("h3", product.name),
      element(
        "p",
        `${money(product.price_cents)} · ${product.active ? "已上架" : "未上架"} · 可售 ${product.stock} · 待付款占用 ${product.reserved} · 已售 ${product.sold}`,
        "muted",
      ),
    );
    const edit = element("button", "编辑", "quiet");
    edit.addEventListener("click", () => {
      const form = $("#product-form");
      form.elements.id.value = product.id;
      form.elements.name.value = product.name;
      form.elements.description.value = product.description;
      form.elements.price.value = (product.price_cents / 100).toFixed(2);
      form.elements.active.checked = !!product.active;
      $("#editor-title").textContent = "编辑商品";
      form.scrollIntoView({ behavior: "smooth" });
    });
    row.append(details, edit);
    root.append(row);
  }
  if (products.some((v) => v.id === selected)) select.value = selected;
  const orders = $("#orders");
  orders.replaceChildren();
  for (const order of history.orders) {
    const row = element("tr");
    const title = element("td");
    title.append(element("b", order.product_name), element("small", order.id));
    row.append(
      title,
      element("td", money(order.amount_cents)),
      element("td", statuses[order.status]),
      element("td", new Date(order.created_at * 1000).toLocaleString()),
    );
    orders.append(row);
  }
  if (!history.orders.length) {
    const row = element("tr");
    const cell = element("td", "暂无订单");
    cell.colSpan = 4;
    row.append(cell);
    orders.append(row);
  }
}
async function enter() {
  await api("/api/admin/session");
  await refresh();
  $("#login").hidden = true;
  $("#workspace").hidden = false;
  $("#logout").hidden = false;
}
$("#login-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  busy(event.submitter, async () => {
    await api("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ password: form.elements.password.value }),
    });
    form.reset();
    await enter();
  });
});
$("#logout").addEventListener("click", (event) =>
  busy(event.currentTarget, async () => {
    await api("/api/admin/logout", { method: "POST", body: "{}" });
    location.reload();
  }),
);
$("#product-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  busy(event.submitter, async () => {
    const price = form.elements.price.value.trim();
    if (!/^\d{1,6}(\.\d{1,2})?$/.test(price)) throw Error("价格最多两位小数");
    const [whole, fraction = ""] = price.split(".");
    const priceCents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    await api("/api/admin/products", {
      method: "POST",
      body: JSON.stringify({
        id: form.elements.id.value || undefined,
        name: form.elements.name.value,
        description: form.elements.description.value,
        priceCents,
        active: form.elements.active.checked,
      }),
    });
    form.reset();
    $("#editor-title").textContent = "新建商品";
    await refresh();
    alert("商品已保存。", true);
  });
});
$("#reset-product").addEventListener("click", () => {
  $("#product-form").reset();
  $("#product-form").elements.id.value = "";
  $("#editor-title").textContent = "新建商品";
});
$("#import-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  busy(event.submitter, async () => {
    const cards = form.elements.cards.value
      .split(/\r?\n/)
      .map((v) => v.trim())
      .filter(Boolean);
    const result = await api("/api/admin/cards", {
      method: "POST",
      body: JSON.stringify({ productId: form.elements.productId.value, cards }),
    });
    form.elements.cards.value = "";
    await refresh();
    alert(`已加密导入 ${result.imported} 张卡密。`, true);
  });
});
$("#refresh").addEventListener("click", (event) =>
  busy(event.currentTarget, refresh),
);
try {
  await config();
  await enter();
} catch (e) {
  if (e.status !== 401) alert(e.message);
}
