import React, { useEffect, useState } from "react";
import {
  configurePlatform,
  platform,
  paymentQrUrl,
} from "../shared/platformApi";
import { t } from "../shared/i18n";
import { invoke } from "@tauri-apps/api/core";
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
  checkout: {
    qr_url: string;
    instructions: string;
    automatic: boolean;
    intent?: string;
  } | null;
}
interface User {
  id: string;
  email: string;
  role: string;
  device_id: string;
}
interface Subscription {
  subscription: {
    plan_id?: string;
    name: string;
    expires_at: number;
    entitlements: Plan["entitlements"];
  } | null;
  balance: number;
  usage: { workspaces: number; prompt_groups?: number };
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
const sortedPlans = (catalog: Plan[]) =>
  [...catalog].sort((a, b) => {
    const rank = (plan: Plan) => {
      const index = tierNames.findIndex(
        (name) => name.toLowerCase() === plan.name.toLowerCase(),
      );
      return index < 0 ? 3 : index;
    };
    return rank(a) - rank(b);
  });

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
    manual_methods?: string[];
  } | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [summary, setSummary] = useState<Subscription | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [selected, setSelected] = useState<Order | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [entries, setEntries] = useState<Ledger[]>([]);
  const [channel, setChannel] = useState("manual");
  const [manualMethod, setManualMethod] = useState("wechat");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [catalogError, setCatalogError] = useState("");
  const [localUsage, setLocalUsage] = useState<{
    workspaces: number;
    prompt_groups: number;
  } | null>(null);
  async function load() {
    if ("__TAURI_INTERNALS__" in window)
      setLocalUsage(await invoke("local_resource_usage"));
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
    setPlans(sortedPlans(catalog));
    setCatalogError("");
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
    setManualMethod(result.manual_methods?.[0] || "wechat");
  }
  async function purchasePlan(
    plan: Plan,
    intent: "purchase" | "renewal" = "purchase",
  ) {
    const catalog = await platform.request<Plan[]>("/plans");
    setPlans(sortedPlans(catalog));
    if (!catalog.some((current) => current.id === plan.id))
      throw new Error("套餐价格或权益已更新，请确认最新套餐后重新下单。");
    const order = await platform.request<Order>("/orders", "POST", {
      plan_id: plan.id,
      channel,
      manual_method: manualMethod,
      idempotency_key: crypto.randomUUID(),
      intent,
    });
    setSelected(order);
    await load();
  }
  useEffect(() => {
    void run(async () => {
      await readConfig();
      await load();
    });
  }, []);

  useEffect(() => {
    let live = true;
    let pending = false;
    const update = async () => {
      if (pending || document.visibilityState === "hidden") return;
      pending = true;
      try {
        const catalog = await platform.request<Plan[]>("/plans");
        if (live) {
          setPlans(sortedPlans(catalog));
          setCatalogError("");
        }
      } catch {
        if (live)
          setCatalogError("套餐更新失败，当前显示上次价格。请刷新后再购买。");
      } finally {
        pending = false;
      }
    };
    const refresh = () => {
      void update();
    };
    const timer = setInterval(refresh, 15000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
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
              <small>{t("工作环境用量")}</small>
              <strong>
                {Math.max(
                  localUsage?.workspaces || 0,
                  summary?.usage.workspaces || 0,
                )}{" "}
                / {summary?.subscription?.entitlements.workspaces || 0}
              </strong>
              <span>{t("含默认 Windows 环境，超限保留数据但禁止新增")}</span>
            </div>
          </div>
          {summary?.subscription && (
            <p>
              {t("提示词组用量")}：
              {Math.max(
                localUsage?.prompt_groups || 0,
                summary.usage.prompt_groups || 0,
              )}{" "}
              / {summary.subscription.entitlements.prompt_groups} ·{" "}
              {t("可用工具")}：
              {summary.subscription.entitlements.tools.join(", ")} ·{" "}
              {t("固定周期购买，到期手动续费")}
            </p>
          )}
          {summary?.subscription && (
            <div className="subscription-panel">
              <strong>已订阅 {summary.subscription.name}</strong>
              <p>
                有效期内不能重复订阅。续费将延长有效期并增加本次积分，不增加环境或提示词组上限。
              </p>
              <button
                disabled={
                  busy ||
                  !plans.some(
                    (plan) => plan.id === summary.subscription?.plan_id,
                  )
                }
                onClick={() =>
                  void run(async () => {
                    const plan = plans.find(
                      (plan) => plan.id === summary.subscription?.plan_id,
                    );
                    if (!plan)
                      throw new Error(
                        "当前套餐版本已下架，请联系管理员处理续费",
                      );
                    if (
                      !window.confirm(
                        `确认续费 ${plan.name}，支付 ${money(plan.price_cents)}，有效期延长 ${plan.duration_days} 天？环境和提示词组上限保持不变。`,
                      )
                    )
                      return;
                    await purchasePlan(plan, "renewal");
                  })
                }
              >
                续费当前套餐
              </button>
            </div>
          )}
          <div className="subscription-panel">
            <h2>{t("购买套餐 / 积分包")}</h2>
            <p>{t("套餐价格自动同步；已有订单保留下单时价格。")}</p>
            {catalogError && (
              <p role="status" className="subscription-error">
                {catalogError}
              </p>
            )}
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
            {channel === "manual" && (
              <label>
                扫码付款方式
                <select
                  value={manualMethod}
                  onChange={(e) => setManualMethod(e.target.value)}
                >
                  {(config?.manual_methods || ["wechat", "alipay"]).map(
                    (method) => (
                      <option key={method} value={method}>
                        {method === "alipay" ? "支付宝" : "微信支付"}
                      </option>
                    ),
                  )}
                </select>
              </label>
            )}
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
                    disabled={
                      busy ||
                      (plan.kind === "subscription" && !!summary?.subscription)
                    }
                    onClick={() =>
                      void run(async () => {
                        await purchasePlan(plan);
                      })
                    }
                  >
                    {plan.kind === "subscription" && summary?.subscription
                      ? summary.subscription.name.toLowerCase() ===
                        plan.name.toLowerCase()
                        ? "已订阅"
                        : "当前套餐到期后可订阅"
                      : t(plan.kind === "credits" ? "购买积分包" : "订阅") +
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
              {selected.checkout?.intent === "renewal" && (
                <p>续费订单：延长当前套餐有效期，资源数量上限保持不变。</p>
              )}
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
                    paymentQrUrl(selected.checkout.qr_url) && (
                      <img
                        className="subscription-qr"
                        src={paymentQrUrl(selected.checkout.qr_url)}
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
            <p>{t("桌面环境在创建时自动登记并校验套餐上限。")}</p>
            {environment && !("__TAURI_INTERNALS__" in window) && (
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
                {!("__TAURI_INTERNALS__" in window) && (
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
                )}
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
          {user.role === "admin" && (
            <p>
              <a
                href={new URL("/admin.html", platform.baseUrl).href}
                target="_blank"
                rel="noreferrer"
              >
                打开平台管理后台 →
              </a>
            </p>
          )}
        </>
      )}
    </section>
  );
}
