import {
  $,
  money,
  statuses,
  element,
  alert,
  api,
  busy,
  copy,
  config,
} from "./shared.mjs";
let settings, current, poll;
function remember(value) {
  current = value;
  try {
    sessionStorage.setItem("flowkey-order", JSON.stringify(value));
  } catch {
    alert("浏览器无法保存订单，请立即复制订单号与取卡凭证。");
  }
}
async function products() {
  const data = await api("/api/products");
  const root = $("#products");
  root.replaceChildren();
  if (!data.products.length)
    root.append(element("p", "店主正在准备商品，请稍后再来。", "empty"));
  for (const item of data.products) {
    const card = element("article", undefined, "product");
    card.append(
      element(
        "span",
        item.stock > 0 ? `现货 ${item.stock} 张` : "暂时售罄",
        "stock",
      ),
      element("h3", item.name),
      element("p", item.description || "付款后领取 FlowKey 激活卡密。"),
      element("strong", money(item.price_cents), "price"),
    );
    const button = element(
      "button",
      item.stock > 0 ? "购买此卡密" : "暂时售罄",
      "primary",
    );
    button.disabled = item.stock < 1 || !settings.paymentsEnabled;
    button.addEventListener("click", () =>
      busy(button, async () => {
        if (current) {
          const prior = await api(`/api/orders/${current.id}`, {
            headers: { "X-Order-Token": current.token },
          });
          if (
            prior.order.status === "pending" &&
            !confirm(
              "你已有一笔待付款订单。继续将创建新订单；原订单会在到期后释放库存。是否继续？",
            )
          )
            return;
        }
        const data = await api("/api/orders", {
          method: "POST",
          body: JSON.stringify({
            productId: item.id,
            amountCents: item.price_cents,
          }),
        });
        remember({ id: data.order.id, token: data.token });
        await showOrder();
        $("#order").scrollIntoView({ behavior: "smooth" });
        await products();
      }),
    );
    card.append(button);
    root.append(card);
  }
}
async function showOrder() {
  if (!current) return;
  const { order } = await api(`/api/orders/${encodeURIComponent(current.id)}`, {
    headers: { "X-Order-Token": current.token },
  });
  $("#order").hidden = false;
  $("#recovery-id").value = current.id;
  $("#recovery-token").value = current.token;
  const root = $("#order-content");
  root.replaceChildren(
    element("h3", order.productName),
    element(
      "p",
      `${money(order.amountCents)} · ${statuses[order.status]}`,
      "order-status",
    ),
  );
  $("#card-area").hidden = order.status !== "paid";
  $("#delivered-card").value = order.card || "";
  $("#test-pay").hidden = order.status !== "pending" || !settings.testMode;
  $("#order-note").textContent =
    order.status === "pending"
      ? `请在 ${new Date(order.expiresAt * 1000).toLocaleString()} 前完成付款，逾期库存会自动释放。本店当前为测试支付。`
      : order.status === "expired"
        ? "订单已过期，不能继续付款。请返回商品列表重新下单。"
        : "卡密仅向持有取卡凭证的人展示，请自行保存。";
  clearTimeout(poll);
  if (order.status === "pending")
    poll = setTimeout(() => showOrder().catch((e) => alert(e.message)), 10000);
}
$("#test-pay").addEventListener("click", (event) =>
  busy(event.currentTarget, async () => {
    await api(`/api/orders/${current.id}/test-pay`, {
      method: "POST",
      headers: { "X-Order-Token": current.token },
      body: "{}",
    });
    await showOrder();
    await products();
  }),
);
$("#refresh-order").addEventListener("click", (event) =>
  busy(event.currentTarget, showOrder),
);
$("#lookup-open").addEventListener("click", () => {
  $("#lookup").hidden = false;
  $("#lookup").scrollIntoView({ behavior: "smooth" });
  $("#lookup-form [name=id]").focus();
});
$("#lookup-form").addEventListener("submit", (event) => {
  event.preventDefault();
  busy(event.submitter, async () => {
    const form = new FormData(event.currentTarget);
    const candidate = {
      id: String(form.get("id")).trim(),
      token: String(form.get("token")).trim(),
    };
    await api(`/api/orders/${encodeURIComponent(candidate.id)}`, {
      headers: { "X-Order-Token": candidate.token },
    });
    remember(candidate);
    await showOrder();
    $("#lookup").hidden = true;
  });
});
$("#copy-recovery").addEventListener("click", () =>
  copy(
    `FlowKey 订单号：${current.id}\n取卡凭证：${current.token}\n取卡地址：${location.origin}/`,
  ),
);
$("#show-token").addEventListener("click", () => {
  const input = $("#recovery-token");
  input.type = input.type === "password" ? "text" : "password";
  $("#show-token").textContent =
    input.type === "password" ? "显示凭证" : "隐藏凭证";
});
$("#copy-card").addEventListener("click", () =>
  copy($("#delivered-card").value),
);
try {
  settings = await config();
  document.title = settings.name;
  await products();
  try {
    current = JSON.parse(sessionStorage.getItem("flowkey-order") || "null");
  } catch {}
  if (current) await showOrder();
} catch (e) {
  alert(e.message);
}
