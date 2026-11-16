import React, { useEffect, useState } from "react";
import { configurePlatform, platform } from "./platformApi";
import { t } from "./i18n";
import "./subscription.css";

interface Plan {
  id: string;
  name: string;
  kind: "subscription" | "credits";
  price_cents: number;
  duration_days: number;
  credits: number;
  published: boolean;
  entitlements: { workspaces: number; prompt_groups: number; tools: string[] };
}
interface Order {
  id: string;
  user_id: string;
  status: string;
  channel: string;
  expires_at: number;
  snapshot: Plan;
  checkout: { qr_url: string; instructions: string; automatic: boolean } | null;
}
interface User {
  id: string;
  email: string;
  role: string;
  device_id: string;
}
interface Subscription {
  subscription: {
    name: string;
    expires_at: number;
    entitlements: Plan["entitlements"];
  } | null;
  balance: number;
  usage: { workspaces: number };
}
interface Device {
  id: string;
  name: string;
  created_at: number;
}
interface Workspace {
  id: string;
  name: string;
  kind: string;
}
interface Ledger {
  id: number;
  kind: string;
  amount: number;
  created_at: number;
  expires_at: number;
  order_id: string;
}
const money = (cents: number) => `¥${(cents / 100).toFixed(2)}`;
const date = (seconds: number) => new Date(seconds * 1000).toLocaleString();
const statusLabels: Record<string, string> = {
  pending: "待支付",
  paid_pending_grant: "已到账，待发放",
  paid: "已开通",
  cancelled: "已取消 / 超时",
  refunded: "已退款",
  manual_review: "待人工对账",
};
const tierNames = ["Plus", "Pro", "Max"];

export function SubscriptionPage({
  environment,
}: {
  environment?: { id: string; name: string; kind: string };
}) {
  const [apiUrl, setApiUrl] = useState(platform.baseUrl);
  const [user, setUser] = useState<User | null>(null);
  const [config, setConfig] = useState<{
    local_auth: boolean;
    oidc: boolean;
    channels: string[];
  } | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [summary, setSummary] = useState<Subscription | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [selected, setSelected] = useState<Order | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [entries, setEntries] = useState<Ledger[]>([]);
  const [channel, setChannel] = useState("manual");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function load() {
    const [me, sub, purchases, bound, ledger, spaces, catalog] =
      await Promise.all([
        platform.request<User>("/me"),
        platform.request<Subscription>("/subscription"),
        platform.request<Order[]>("/orders"),
        platform.request<Device[]>("/devices"),
        platform.request<Ledger[]>("/ledger"),
        platform.request<Workspace[]>("/workspaces"),
        platform.request<Plan[]>("/plans"),
      ]);
    setUser(me);
    setSummary(sub);
    setOrders(purchases);
    setDevices(bound);
    setEntries(ledger);
    setWorkspaces(spaces);
    setPlans(
      [...catalog].sort((a, b) => {
        const rank = (p: Plan) => {
          const i = tierNames.findIndex(
            (n) => n.toLowerCase() === p.name.toLowerCase(),
          );
          return i < 0 ? 3 : i;
        };
        return rank(a) - rank(b);
      }),
    );
  }
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  }
  async function readConfig() {
    const result =
      await platform.request<NonNullable<typeof config>>("/auth/config");
    setConfig(result);
    setChannel(result.channels[0]);
  }
  useEffect(() => {
    void run(async () => {
      await readConfig();
      await load();
    });
  }, []);

  useEffect(() => {
    if (
      !selected ||
      !["pending", "paid_pending_grant"].includes(selected.status)
    )
      return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const updated = await platform.request<Order>(`/orders/${selected.id}`);
        if (!live) return;
        setSelected(updated);
        if (updated.status !== selected.status) await load();
        else timer = setTimeout(poll, 5000);
      } catch (e) {
        if (live) {
          setError(String(e));
          timer = setTimeout(poll, 10000);
        }
      }
    };
    timer = setTimeout(poll, 5000);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [selected?.id, selected?.status]);

  return (
    <section className="subscription-page">
      <div className="subscription-heading">
        <div>
          <h1>{t("我的订阅")}</h1>
          <p>{t("管理平台账号、套餐与 API 积分。")}</p>
        </div>
        {user && (
          <button disabled={busy} onClick={() => void run(load)}>
            {t("刷新")}
          </button>
        )}
      </div>
      <p className="subscription-notice">
        {t("试运行：平台积分暂不可用于模型调用，当前可管理套餐与权益。")}
      </p>
      <details className="subscription-panel">
        <summary>{t("平台连接设置")}</summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              configurePlatform(apiUrl);
              setUser(null);
              setSummary(null);
              setConfig(null);
              setSelected(null);
              setOrders([]);
              await readConfig();
            });
          }}
        >
          <label>
            {t("平台 API 地址")}
            <input
              type="url"
              required
              value={apiUrl}
              onChange={(e) => setApiUrl(e.target.value)}
            />
          </label>
          <button disabled={busy}>{t("连接平台")}</button>
        </form>
      </details>
      {error && (
        <p role="alert" className="subscription-error">
          {error}
        </p>
      )}
      {!user ? (
        <div className="subscription-panel" role="status">
          <p>{t(busy ? "正在加载订阅信息…" : "订阅信息暂未加载，请重试。")}</p>
          {!busy && <button onClick={() => void run(load)}>{t("重试")}</button>}
        </div>
      ) : (
        <>
          <div className="subscription-panel subscription-heading">
            <span>{user.email}</span>
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  try {
                    await platform.request("/auth/logout", "POST");
                  } finally {
                    platform.setTokens(null);
                    setUser(null);
                    setSummary(null);
                    setSelected(null);
                    setOrders([]);
                  }
                })
              }
            >
              {t("退出平台账号")}
            </button>
          </div>
          <div className="subscription-metrics">
            <div>
              <small>{t("当前套餐")}</small>
              <strong>{summary?.subscription?.name || t("未开通")}</strong>
              <span>
                {summary?.subscription
                  ? date(summary.subscription.expires_at) + t(" 到期")
                  : t("请选择套餐")}
              </span>
            </div>
            <div>
              <small>{t("可用 API 积分")}</small>
              <strong>{summary?.balance.toLocaleString() || 0}</strong>
              <span>{t("积分按有效期独立记录")}</span>
            </div>
            <div>
              <small>{t("已登记工作环境")}</small>
              <strong>
                {summary?.usage.workspaces || 0} /{" "}
                {summary?.subscription?.entitlements.workspaces || 0}
              </strong>
              <span>{t("不包含服务器租赁")}</span>
            </div>
          </div>
          {summary?.subscription && (
            <p>
              {t("提示词组上限")}：
              {summary.subscription.entitlements.prompt_groups} ·{" "}
              {t("可用工具")}：
              {summary.subscription.entitlements.tools.join(", ")} ·{" "}
              {t("固定周期购买，到期手动续费")}
            </p>
          )}
          <div className="subscription-panel">
            <h2>{t("购买套餐 / 积分包")}</h2>
            <label>
              {t("支付方式")}
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value)}
              >
                {config?.channels.map((c) => (
                  <option key={c} value={c}>
                    {t(
                      c === "manual"
                        ? "收款码 · 人工核对"
                        : "沙箱 · 自动回调联调",
                    )}
                  </option>
                ))}
              </select>
            </label>
            {!plans.length && <p>{t("暂无已发布套餐，请联系管理员。")}</p>}
            <div className="subscription-plans">
              {plans.map((plan) => (
                <article
                  key={plan.id}
                  className={`subscription-plan ${plan.name.toLowerCase() === "pro" ? "featured" : ""}`}
                >
                  {tierNames.findIndex(
                    (n) => n.toLowerCase() === plan.name.toLowerCase(),
                  ) >= 0 && (
                    <span className="subscription-tier-label">
                      {t(
                        `套餐 ${tierNames.findIndex((n) => n.toLowerCase() === plan.name.toLowerCase()) + 1}`,
                      )}
                    </span>
                  )}
                  <h3>{plan.name}</h3>
                  <strong>{money(plan.price_cents)}</strong>
                  <p>
                    {plan.credits.toLocaleString()} {t("积分")} ·{" "}
                    {plan.duration_days} {t("天")}
                  </p>
                  {plan.kind === "subscription" && (
                    <p>
                      {plan.entitlements.workspaces} {t("个工作环境")} ·{" "}
                      {plan.entitlements.prompt_groups} {t("个提示词组")}
                    </p>
                  )}
                  <button
                    aria-label={
                      t(plan.kind === "credits" ? "购买积分包" : "订阅") +
                      " " +
                      plan.name
                    }
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const order = await platform.request<Order>(
                          "/orders",
                          "POST",
                          {
                            plan_id: plan.id,
                            channel,
                            idempotency_key: crypto.randomUUID(),
                          },
                        );
                        setSelected(order);
                        await load();
                      })
                    }
                  >
                    {t(plan.kind === "credits" ? "购买积分包" : "订阅") +
                      " " +
                      plan.name}
                  </button>
                </article>
              ))}
            </div>
          </div>
          {selected && (
            <div className="subscription-panel" aria-label={t("订单详情")}>
              <h2>{t("订单详情")}</h2>
              <p className="subscription-order-id">{selected.id}</p>
              <p>
                {selected.snapshot.name} ·{" "}
                {money(selected.snapshot.price_cents)} ·{" "}
                {t(statusLabels[selected.status] || selected.status)}
              </p>
              {selected.status === "pending" && (
                <>
                  <p>
                    {t("支付截止时间")}：{date(selected.expires_at)}
                  </p>
                  {selected.checkout?.qr_url &&
                    /^https:\/\//.test(selected.checkout.qr_url) && (
                      <img
                        className="subscription-qr"
                        src={selected.checkout.qr_url}
                        alt={t("收款二维码")}
                        referrerPolicy="no-referrer"
                      />
                    )}
                  <p>{selected.checkout?.instructions}</p>
                  <p>
                    {t("请核对金额并保留订单号。支付结果以服务端确认为准。")}
                  </p>
                  <button
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await platform.request(
                          `/orders/${selected.id}/cancel`,
                          "POST",
                        );
                        setSelected(null);
                        await load();
                      })
                    }
                  >
                    {t("取消订单")}
                  </button>
                </>
              )}
              <button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    setSelected(
                      await platform.request(`/orders/${selected.id}`),
                    );
                    await load();
                  })
                }
              >
                {t("查询订单状态")}
              </button>
              <button onClick={() => setSelected(null)}>{t("收起")}</button>
            </div>
          )}
          <div className="subscription-panel">
            <h2>{t("订单记录")}</h2>
            {!orders.length && <p>{t("暂无订单")}</p>}
            {orders.map((order) => (
              <div className="subscription-row" key={order.id}>
                <span>
                  {order.snapshot.name}
                  <small>{order.id}</small>
                </span>
                <span>
                  {money(order.snapshot.price_cents)} ·{" "}
                  {t(statusLabels[order.status] || order.status)}
                </span>
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(async () =>
                      setSelected(
                        await platform.request(`/orders/${order.id}`),
                      ),
                    )
                  }
                >
                  {t("查看")}
                </button>
              </div>
            ))}
          </div>
          <div className="subscription-panel">
            <h2>{t("平台工作环境")}</h2>
            <p>{t("仅登记环境名称与类型，不上传 SSH 地址、凭据或私钥。")}</p>
            {environment && (
              <button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await platform.request("/workspaces", "POST", {
                      ...environment,
                      kind: environment.kind === "local" ? "local" : "ssh",
                    });
                    await load();
                  })
                }
              >
                {t("登记当前工作环境")}
              </button>
            )}
            {workspaces.map((w) => (
              <div className="subscription-row" key={w.id}>
                <span>
                  {w.name} · {w.kind}
                </span>
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await platform.request(
                        `/workspaces/${encodeURIComponent(w.id)}`,
                        "DELETE",
                      );
                      await load();
                    })
                  }
                >
                  {t("取消登记")}
                </button>
              </div>
            ))}
          </div>
          <div className="subscription-panel">
            <h2>{t("登录设备")}</h2>
            {devices.map((device) => (
              <div className="subscription-row" key={device.id}>
                <span>
                  {device.name}
                  <small>{date(device.created_at)}</small>
                </span>
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await platform.request(`/devices/${device.id}`, "DELETE");
                      if (device.id === user.device_id) {
                        platform.setTokens(null);
                        setUser(null);
                        setSelected(null);
                      } else await load();
                    })
                  }
                >
                  {t("撤销登录")}
                </button>
              </div>
            ))}
          </div>
          <div className="subscription-panel">
            <h2>{t("积分账本")}</h2>
            <p>{t("最近 100 条记录；已过期积分不计入可用余额。")}</p>
            {entries.map((entry) => (
              <div className="subscription-row" key={entry.id}>
                <span>
                  {t(
                    entry.kind === "grant"
                      ? "购买发放"
                      : entry.kind === "refund"
                        ? "退款收回"
                        : entry.kind,
                  )}
                  <small>
                    {date(entry.created_at)} · {entry.order_id}
                  </small>
                </span>
                <strong>
                  {entry.amount > 0 ? "+" : ""}
                  {entry.amount}
                </strong>
                <span>
                  {date(entry.expires_at)} {t("到期")}
                </span>
              </div>
            ))}
          </div>
          {user.role === "admin" && <PlatformAdmin />}
        </>
      )}
    </section>
  );
}

export function PlatformAdmin({ expanded = false }: { expanded?: boolean }) {
  const [totp, setTotp] = useState("");
  const [plans, setPlans] = useState<Plan[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("Plus");
  const [price, setPrice] = useState(2900);
  const [credits, setCredits] = useState(100000);
  const [days, setDays] = useState(30);
  const [spaces, setSpaces] = useState(3);
  const [prompts, setPrompts] = useState(10);
  const [baseEntitlements, setBaseEntitlements] = useState<
    Plan["entitlements"]
  >({ workspaces: 3, prompt_groups: 10, tools: ["codex"] });
  const [kind, setKind] = useState("subscription");
  const [transaction, setTransaction] = useState("");
  const [amount, setAmount] = useState(0);
  const [refundReference, setRefundReference] = useState("");
  const [payment, setPayment] = useState({
    manual_qr_url: "",
    manual_instructions: "付款后请将订单号告知管理员，由管理员核对实际到账。",
  });
  async function refresh() {
    const [catalog, purchases, paymentConfig] = await Promise.all([
      platform.request<Plan[]>("/admin/plans", "GET", undefined, totp),
      platform.request<Order[]>("/admin/orders", "GET", undefined, totp),
      platform.request<typeof payment>(
        "/admin/settings/payment",
        "GET",
        undefined,
        totp,
      ),
    ]);
    setPlans(catalog);
    setOrders(purchases);
    setPayment(paymentConfig);
  }
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await action();
      setMessage(t("操作完成"));
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="subscription-panel" open={expanded || undefined}>
      <summary>{t("平台管理 · 试运行")}</summary>
      <p>{t("所有管理操作需要动态验证码，并写入服务端审计。")}</p>
      <label>
        {t("管理员动态验证码")}
        <input
          value={totp}
          type="password"
          inputMode="numeric"
          maxLength={6}
          autoComplete="one-time-code"
          onChange={(e) => setTotp(e.target.value)}
        />
      </label>
      <button
        disabled={busy || totp.length !== 6}
        onClick={() => void run(refresh)}
      >
        {t("读取管理数据")}
      </button>
      {message && <p role="status">{message}</p>}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            setPayment(
              await platform.request<typeof payment>(
                "/admin/settings/payment",
                "POST",
                payment,
                totp,
              ),
            );
          });
        }}
      >
        <h3>收款配置</h3>
        <p>
          填写你的收款二维码图片 HTTPS
          地址。用户下单后展示此图片，由管理员核实实际到账后开通。
        </p>
        <label>
          收款码图片地址
          <input
            type="url"
            value={payment.manual_qr_url}
            onChange={(e) =>
              setPayment({ ...payment, manual_qr_url: e.target.value })
            }
            placeholder="https://你的域名/收款码.png"
          />
        </label>
        <label>
          付款说明
          <input
            required
            maxLength={1000}
            value={payment.manual_instructions}
            onChange={(e) =>
              setPayment({ ...payment, manual_instructions: e.target.value })
            }
          />
        </label>
        <button disabled={busy || totp.length !== 6}>保存收款配置</button>
      </form>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await platform.request(
              "/admin/plans",
              "POST",
              {
                name,
                kind,
                price_cents: price,
                credits,
                duration_days: days,
                entitlements: {
                  ...baseEntitlements,
                  workspaces: spaces,
                  prompt_groups: prompts,
                },
              },
              totp,
            );
            await refresh();
          });
        }}
      >
        <h3>{t("创建套餐版本")}</h3>
        <p>
          {t(
            "选择已有套餐可修改价格和权益，保存并发布新版本后生效，历史订单保持原价。",
          )}
        </p>
        <label>
          {t("选择要调整的套餐")}
          <select
            aria-label={t("选择要调整的套餐")}
            defaultValue=""
            onChange={(e) => {
              const plan = plans.find((p) => p.id === e.target.value);
              if (!plan) return;
              setName(plan.name);
              setKind(plan.kind);
              setPrice(plan.price_cents);
              setCredits(plan.credits);
              setDays(plan.duration_days);
              setSpaces(plan.entitlements.workspaces);
              setPrompts(plan.entitlements.prompt_groups);
              setBaseEntitlements(plan.entitlements);
            }}
          >
            <option value="">{t("新建套餐")}</option>
            {plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {money(p.price_cents)} ·{" "}
                {t(p.published ? "已发布" : "未发布")}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("名称")}
          <input
            required
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          {t("商品类型")}
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="subscription">{t("套餐")}</option>
            <option value="credits">{t("积分包")}</option>
          </select>
        </label>
        {[
          ["价格（分）", price, setPrice],
          ["积分", credits, setCredits],
          ["有效天数", days, setDays],
          ["工作环境上限", spaces, setSpaces],
          ["提示词组上限", prompts, setPrompts],
        ].map(([label, value, setter]) => (
          <label key={String(label)}>
            {t(String(label))}
            <input
              type="number"
              required
              min={label === "提示词组上限" ? 0 : 1}
              step={1}
              value={value as number}
              onChange={(e) =>
                (setter as (value: number) => void)(Number(e.target.value))
              }
            />
          </label>
        ))}
        <button disabled={busy || totp.length !== 6}>{t("保存为草稿")}</button>
      </form>
      {plans.map((plan) => (
        <div className="subscription-row" key={plan.id}>
          <span>
            {plan.name} · {money(plan.price_cents)} ·{" "}
            {t(plan.published ? "已发布" : "未发布")}
          </span>
          <button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await platform.request(
                  `/admin/plans/${plan.id}/publish`,
                  "POST",
                  { published: !plan.published },
                  totp,
                );
                await refresh();
              })
            }
          >
            {t(plan.published ? "停用" : "发布")}
          </button>
        </div>
      ))}
      <h3>{t("人工收款核对 / 退款登记")}</h3>
      <p>
        {t(
          "先在支付应用核实到账或完成退款，再登记真实流水。已使用权益须先人工核算。",
        )}
      </p>
      <label>
        {t("收款交易流水号")}
        <input
          value={transaction}
          onChange={(e) => setTransaction(e.target.value)}
        />
      </label>
      <label>
        {t("核实到账金额（分）")}
        <input
          type="number"
          min={1}
          step={1}
          value={amount}
          onChange={(e) => setAmount(Number(e.target.value))}
        />
      </label>
      <label>
        {t("原渠道退款流水号")}
        <input
          value={refundReference}
          onChange={(e) => setRefundReference(e.target.value)}
        />
      </label>
      {orders.map((order) => (
        <div className="subscription-row" key={order.id}>
          <span>
            {order.snapshot.name} · {money(order.snapshot.price_cents)} ·{" "}
            {t(statusLabels[order.status] || order.status)}
            <small>
              {order.id} · {order.user_id}
            </small>
          </span>
          {order.channel === "manual" &&
            ["pending", "cancelled", "manual_review"].includes(
              order.status,
            ) && (
              <button
                disabled={busy || !transaction || amount < 1}
                onClick={() => {
                  if (
                    !window.confirm(
                      t("已核实此订单实际到账，并确认金额与流水无误？"),
                    )
                  )
                    return;
                  void run(async () => {
                    await platform.request(
                      `/admin/orders/${order.id}/confirm`,
                      "POST",
                      {
                        transaction_id: transaction,
                        amount_cents: amount,
                        currency: "CNY",
                      },
                      totp,
                    );
                    await refresh();
                  });
                }}
              >
                {t("确认收款并开通")}
              </button>
            )}
          {["paid_pending_grant", "manual_review"].includes(order.status) && (
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await platform.request(
                    `/admin/orders/${order.id}/retry-grant`,
                    "POST",
                    undefined,
                    totp,
                  );
                  await refresh();
                })
              }
            >
              {t("补发 / 重试")}
            </button>
          )}
          {["paid", "manual_review", "paid_pending_grant"].includes(
            order.status,
          ) && (
            <button
              disabled={busy || !refundReference}
              onClick={() => {
                if (
                  !window.confirm(
                    t("已在原支付渠道完成退款，并确认收回此订单权益？"),
                  )
                )
                  return;
                void run(async () => {
                  await platform.request(
                    `/admin/orders/${order.id}/refund`,
                    "POST",
                    { reference: refundReference },
                    totp,
                  );
                  await refresh();
                });
              }}
            >
              {t("登记退款并收回权益")}
            </button>
          )}
        </div>
      ))}
    </details>
  );
}
