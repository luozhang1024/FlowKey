import React, { useEffect, useState } from "react";
import { platform, paymentQrUrl as qrSource } from "../shared/platformApi";
import "./admin.css";
import { GatewayAdmin } from "./GatewayAdmin";
import { yuan } from "../shared/gatewayContracts";

type Section =
  | "overview"
  | "plans"
  | "models"
  | "egress"
  | "subscriptions"
  | "billing"
  | "orders"
  | "payments"
  | "users"
  | "audit";
interface Plan {
  id: string;
  name: string;
  kind: string;
  price_cents: number;
  credits: number;
  duration_days: number;
  published: boolean;
  entitlements: {
    workspaces: number;
    prompt_groups: number;
    [key: string]: unknown;
  };
}
interface Order {
  id: string;
  email: string;
  status: string;
  created_at: number;
  expires_at: number;
  snapshot: Plan;
  checkout: { method?: string } | null;
}
interface Payment {
  manual_qr_url: string;
  alipay_qr_url: string;
  manual_instructions: string;
}
interface User {
  id: string;
  email: string;
  role: string;
  created_at: number;
  workspaces: number;
  subscription: string | null;
}
interface Audit {
  id: number;
  email: string;
  action: string;
  target: string;
  created_at: number;
}
interface UserDetail {
  user: Pick<User, "id" | "email" | "role" | "created_at">;
  subscription: { name: string; expires_at: number } | null;
  balance: number;
  balance_unit?: string;
  orders: Order[];
  devices: {
    id: string;
    name: string;
    created_at: number;
    revoked_at: number | null;
  }[];
  workspaces: { id: string; name: string; kind: string; created_at: number }[];
}
interface Overview {
  models?: number;
  workspaces?: number;
  model_requests?: number;
  billing_mode?: string;
  wallet_spent?: number;
  total_tokens?: number;
  users: number;
  active_subscriptions: number;
  pending_orders: number;
  paid_orders: number;
  revenue_cents: number;
  published_plans: number;
  admin_mfa_required: boolean;
}
const nav: { id: Section; title: string; description: string; icon: string }[] =
  [
    {
      id: "overview",
      title: "数据概览",
      description: "查看平台运营数据与待处理事项",
      icon: "▦",
    },
    {
      id: "models",
      title: "API 配置",
      description: "管理前台模型服务的上游 API、模型版本、密钥与计价",
      icon: "▤",
    },
    {
      id: "egress",
      title: "出口节点",
      description: "配置需要外网的模型共同使用的服务端代理节点",
      icon: "⇄",
    },
    {
      id: "users",
      title: "用户管理",
      description: "管理前台用户、工作环境、设备和订阅信息",
      icon: "♙",
    },
    {
      id: "subscriptions",
      title: "充值与订阅",
      description: "查看用户订阅与充值记录；余额计费与历史订阅分别管理",
      icon: "▧",
    },
    {
      id: "billing",
      title: "用量日志",
      description: "查看用户余额、Token 消费和异常用量对账",
      icon: "¥",
    },
    {
      id: "orders",
      title: "订单管理",
      description: "核对充值到账、查看历史订单与处理退款",
      icon: "▧",
    },
    {
      id: "payments",
      title: "收款设置",
      description: "管理微信、支付宝收款码与付款说明",
      icon: "¥",
    },
    {
      id: "audit",
      title: "操作日志",
      description: "查看管理员操作记录",
      icon: "≡",
    },
  ];
const money = (value: number) => `¥${(value / 100).toFixed(2)}`;
const date = (value: number) =>
  new Date(value * 1000).toLocaleString("zh-CN", { hour12: false });
const labels: Record<string, string> = {
  pending: "待支付",
  paid: "已到账",
  cancelled: "已取消 / 超时",
  refunded: "已退款",
  manual_review: "待核对",
  paid_pending_grant: "待发放",
};
const auditLabels: Record<string, string> = {
  "plan.create": "创建套餐版本",
  "plan.publish": "上架套餐",
  "plan.disable": "下架套餐",
  "payment.settings.update": "修改收款设置",
  "payment.confirm": "确认到账",
  "refund.record": "登记退款",
  "grant.retry": "重试发放",
};
function Badge({ value, text }: { value: string; text?: string }) {
  return (
    <span className={`ad-badge ad-badge-${value}`}>
      {text || labels[value] || value}
    </span>
  );
}
function Empty({ text }: { text: string }) {
  return (
    <div className="ad-empty">
      <span aria-hidden="true">▤</span>
      <p>{text}</p>
    </div>
  );
}
const freshPlan = (): Plan => ({
  id: "",
  name: "",
  kind: "subscription",
  price_cents: 2900,
  credits: 100000,
  duration_days: 30,
  published: false,
  entitlements: { workspaces: 3, prompt_groups: 10, tools: ["codex"] },
});

export function AdminDashboard() {
  const [section, setSection] = useState<Section>("overview");
  const [email, setEmail] = useState("");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [audit, setAudit] = useState<Audit[]>([]);
  const [payment, setPayment] = useState<Payment>({
    manual_qr_url: "",
    alipay_qr_url: "",
    manual_instructions: "",
  });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [totp, setTotp] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [editing, setEditing] = useState<Plan | null>(null);
  const [userDetail, setUserDetail] = useState<UserDetail | null>(null);
  const [price, setPrice] = useState("29.00");
  const [publishNow, setPublishNow] = useState(true);
  const [orderAction, setOrderAction] = useState<{
    order: Order;
    action: "confirm" | "refund";
  } | null>(null);
  const [reference, setReference] = useState("");
  const [paidAmount, setPaidAmount] = useState("");

  async function refresh() {
    const [me, summary, catalog, purchases, config, members, logs] =
      await Promise.all([
        platform.request<{ email: string; role: string }>("/me"),
        platform.request<Overview>("/admin/overview"),
        platform.request<Plan[]>("/admin/plans"),
        platform.request<Order[]>("/admin/orders"),
        platform.request<Payment>("/admin/settings/payment"),
        platform.request<User[]>("/admin/users"),
        platform.request<Audit[]>("/admin/audit"),
      ]);
    setEmail(me.email);
    setOverview(summary);
    setPlans(catalog);
    setOrders(purchases);
    setPayment(config);
    setUsers(members);
    setAudit(logs);
  }
  useEffect(() => {
    let live = true;
    void refresh()
      .catch((e) => {
        if (live) setError(String(e.message || e));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!editing && !orderAction && !userDetail) return;
    const previous = document.activeElement as HTMLElement | null;
    const dialog = document.querySelector<HTMLElement>(".ad-modal");
    const focusable = () =>
      Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          "button:not(:disabled),input:not(:disabled),select,textarea",
        ) || [],
      );
    focusable()[0]?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        setEditing(null);
        setOrderAction(null);
        setUserDetail(null);
      }
      if (event.key === "Tab") {
        const list = focusable(),
          first = list[0],
          last = list.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", keydown);
    return () => {
      document.removeEventListener("keydown", keydown);
      previous?.focus();
    };
  }, [!!editing, !!orderAction, !!userDetail, busy]);
  async function run(action: () => Promise<void>, success = "操作已保存") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setNotice(success);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function write<T>(path: string, body?: unknown) {
    return platform.request<T>(path, "POST", body, totp);
  }
  function go(id: Section) {
    setSection(id);
    setQuery("");
    setFilter("all");
    setNotice("");
    if (id === "users")
      void run(async () => {
        const members = await platform.request<User[]>("/admin/users");
        setUsers(members);
      }, "");
  }
  function edit(plan: Plan) {
    setEditing({ ...plan, entitlements: { ...plan.entitlements } });
    setPrice((plan.price_cents / 100).toFixed(2));
    setPublishNow(true);
    setError("");
  }
  async function savePlan(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    await run(
      async () => {
        const cents = Math.round(Number(price) * 100);
        const result = await write<Plan>("/admin/plans", {
          name: editing.name.trim(),
          kind: editing.kind,
          price_cents: cents,
          credits: editing.credits,
          duration_days: editing.duration_days,
          entitlements: editing.entitlements,
        });
        // Keep a saved draft visible even if publishing fails, so it can be retried in the table.
        setEditing(null);
        await refresh();
        if (publishNow) {
          await write(`/admin/plans/${result.id}/publish`, { published: true });
          await refresh();
        }
      },
      publishNow ? "套餐已保存并上架，历史订单价格保持不变" : "套餐草稿已保存",
    );
  }
  async function logout() {
    try {
      await platform.request("/auth/logout", "POST");
    } finally {
      platform.setTokens(null);
    }
  }
  const current = nav.find((item) => item.id === section)!;
  const matchingOrders = orders.filter(
    (o) =>
      (filter === "all" || o.status === filter) &&
      `${o.id} ${o.email} ${o.snapshot.name}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const matchingPlans = plans.filter(
    (p) =>
      (filter === "all" || p.published === (filter === "published")) &&
      p.name.toLowerCase().includes(query.toLowerCase()),
  );
  const matchingUsers = users.filter((u) =>
    u.email.toLowerCase().includes(query.toLowerCase()),
  );
  const actionsDisabled = busy || loading || !overview;

  function orderTable(items: Order[], compact = false) {
    return !items.length ? (
      <Empty text="暂无符合条件的订单" />
    ) : (
      <div className="ad-table-wrap">
        <table>
          <thead>
            <tr>
              <th>订单 / 用户</th>
              <th>套餐</th>
              <th>金额</th>
              <th>支付方式</th>
              <th>状态</th>
              {!compact && <th>创建时间</th>}
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {items.map((o) => (
              <tr key={o.id}>
                <td>
                  <span className="ad-mono" title={o.id}>
                    {o.id.slice(0, 12)}…
                  </span>
                  <small>{o.email}</small>
                </td>
                <td>{o.snapshot.name}</td>
                <td className="ad-strong">{money(o.snapshot.price_cents)}</td>
                <td>
                  {o.checkout?.method === "alipay"
                    ? "支付宝"
                    : "微信 / 人工收款"}
                </td>
                <td>
                  <Badge value={o.status} />
                </td>
                {!compact && <td>{date(o.created_at)}</td>}
                <td>
                  <div className="ad-row-actions">
                    {["pending", "cancelled", "manual_review"].includes(
                      o.status,
                    ) && (
                      <button
                        disabled={actionsDisabled}
                        onClick={() => {
                          setOrderAction({ order: o, action: "confirm" });
                          setReference("");
                          setPaidAmount(
                            (o.snapshot.price_cents / 100).toFixed(2),
                          );
                        }}
                      >
                        核对到账
                      </button>
                    )}
                    {["paid_pending_grant", "manual_review"].includes(
                      o.status,
                    ) && (
                      <button
                        disabled={actionsDisabled}
                        onClick={() =>
                          void run(async () => {
                            await write(`/admin/orders/${o.id}/retry-grant`);
                            await refresh();
                          }, "权益已重新发放")
                        }
                      >
                        重试发放
                      </button>
                    )}
                    {["paid", "manual_review", "paid_pending_grant"].includes(
                      o.status,
                    ) && (
                      <button
                        className="ad-danger-text"
                        disabled={actionsDisabled}
                        onClick={() => {
                          setOrderAction({ order: o, action: "refund" });
                          setReference("");
                        }}
                      >
                        登记退款
                      </button>
                    )}
                    {o.status === "refunded" && (
                      <span className="ad-muted">已完成</span>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="ad-app">
      <aside className="ad-sidebar">
        <a className="ad-brand" href="/admin.html">
          <span className="ad-brand-mark">E</span>
          <span>
            Edge Switch<small>管理控制台</small>
          </span>
        </a>
        <div className="ad-nav-label">平台管理</div>
        <nav aria-label="后台导航">
          {nav.map((item) => (
            <button
              key={item.id}
              className={section === item.id ? "active" : ""}
              aria-current={section === item.id ? "page" : undefined}
              onClick={() => go(item.id)}
            >
              <span aria-hidden="true">{item.icon}</span>
              {item.title}
              {item.id === "orders" && !!overview?.pending_orders && (
                <b>{overview.pending_orders}</b>
              )}
            </button>
          ))}
        </nav>
        <div className="ad-sidebar-bottom">
          <span className="ad-online-dot" />{" "}
          {overview
            ? "平台服务在线"
            : loading
              ? "正在连接平台"
              : "平台连接失败"}
          <small>Edge Switch Enterprise</small>
        </div>
      </aside>
      <div className="ad-workspace">
        <header className="ad-topbar">
          <div>
            管理控制台 <span>/ {current.title}</span>
          </div>
          <div className="ad-account">
            <span className="ad-avatar">A</span>
            <span>{email || "管理员"}</span>
            <button onClick={() => void run(logout, "")}>退出登录</button>
          </div>
        </header>
        <main className="ad-main">
          <div className="ad-page-heading">
            <div>
              <h1>{current.title}</h1>
              <p>{current.description}</p>
            </div>
            <button
              disabled={busy || loading}
              onClick={() => void run(refresh, "数据已更新")}
            >
              ↻ 刷新数据
            </button>
          </div>
          {overview?.admin_mfa_required && (
            <label className="ad-mfa">
              此服务器启用了操作验证{" "}
              <input
                aria-label="操作动态验证码"
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={totp}
                onChange={(e) => setTotp(e.target.value)}
                placeholder="执行修改前输入验证码"
              />
            </label>
          )}
          {error && (
            <div className="ad-alert ad-alert-error" role="alert">
              <span>{error}</span>
              <button
                disabled={busy}
                onClick={() => void run(refresh, "数据已更新")}
              >
                重新加载
              </button>
            </div>
          )}
          {notice && (
            <div className="ad-alert ad-alert-success" role="status">
              ✓ {notice}
            </div>
          )}
          {loading ? (
            <div className="ad-loading" role="status">
              正在加载平台数据…
            </div>
          ) : !overview ? (
            <Empty text="数据加载失败，请点击重新加载" />
          ) : (
            <>
              {(section === "models" ||
                section === "billing" ||
                section === "egress") && (
                <GatewayAdmin section={section} totp={totp} />
              )}
              {section === "subscriptions" && (
                <section className="ad-panel">
                  <div className="ad-panel-heading">
                    <h2>用户订阅</h2>
                    <button onClick={() => go("orders")}>充值订单 →</button>
                  </div>
                  <p style={{ padding: "0 24px" }}>
                    当前采用人民币余额按 Token
                    计费。历史订阅保留查询；新的订阅商品与权益策略尚未开放。
                  </p>
                  <div className="ad-table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>用户</th>
                          <th>订阅</th>
                          <th>工作环境数</th>
                          <th>详情</th>
                        </tr>
                      </thead>
                      <tbody>
                        {users.map((user) => (
                          <tr key={user.id}>
                            <td>{user.email}</td>
                            <td>{user.subscription || "无有效订阅"}</td>
                            <td>{user.workspaces}</td>
                            <td>
                              <button
                                onClick={() =>
                                  void run(async () => {
                                    setUserDetail(
                                      await platform.request<UserDetail>(
                                        `/admin/users/${user.id}`,
                                      ),
                                    );
                                  }, "")
                                }
                              >
                                查看用户权益
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
              {section === "overview" && (
                <>
                  <div className="ad-stats">
                    {[
                      [
                        "注册用户",
                        overview.users.toLocaleString(),
                        "平台注册账号总数",
                      ],
                      [
                        "已发布模型",
                        String(overview.models || 0),
                        "前台可选择的模型版本",
                      ],
                      [
                        "工作环境",
                        String(overview.workspaces || 0),
                        "用户登记的工作空间",
                      ],
                      [
                        "模型请求",
                        String(overview.model_requests || 0),
                        "平台网关累计调用次数",
                      ],
                    ].map(([title, value, hint], i) => (
                      <article key={title} className="ad-stat">
                        <span
                          className={`ad-stat-icon ad-tone-${i}`}
                          aria-hidden="true"
                        >
                          {["♙", "◇", "▤", "¥"][i]}
                        </span>
                        <p>{title}</p>
                        <strong>{value}</strong>
                        <small>{hint}</small>
                        {i === 0 && (
                          <button
                            className="ad-stat-link"
                            onClick={() => go("users")}
                          >
                            查看注册用户 →
                          </button>
                        )}
                      </article>
                    ))}
                  </div>
                  <section className="ad-panel">
                    <div className="ad-panel-heading">
                      <h2>前台服务管理</h2>
                    </div>
                    <div className="ad-tips">
                      <h3>模型服务 → 平台网关 → 上游 API</h3>
                      <p>
                        在 API
                        配置中发布模型版本，前台对话窗口自动显示可用模型。需要外网的模型统一使用后台出口节点。
                      </p>
                      <button onClick={() => go("models")}>配置 API →</button>{" "}
                      <button onClick={() => go("egress")}>
                        配置出口节点 →
                      </button>{" "}
                      <button onClick={() => go("users")}>
                        管理前台用户 →
                      </button>
                      <hr />
                      <p>
                        工作环境、提示词与 Skill
                        目前由前台管理。后台的市场审核、公告与功能开关将在后续阶段接入。
                      </p>
                    </div>
                  </section>
                  <section className="ad-panel">
                    <div className="ad-panel-heading">
                      <h2>最近订单</h2>
                      <button onClick={() => go("orders")}>全部订单 →</button>
                    </div>
                    {orderTable(orders.slice(0, 5), true)}
                  </section>
                </>
              )}
              {section === "plans" && (
                <section className="ad-panel">
                  <div className="ad-toolbar">
                    <div className="ad-tabs">
                      {[
                        ["all", "全部版本"],
                        ["published", "销售中"],
                        ["draft", "未上架"],
                      ].map(([value, text]) => (
                        <button
                          key={value}
                          className={filter === value ? "active" : ""}
                          onClick={() => setFilter(value)}
                        >
                          {text}
                        </button>
                      ))}
                    </div>
                    <div className="ad-toolbar-actions">
                      <input
                        aria-label="搜索套餐"
                        placeholder="搜索套餐名称"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                      />
                      <button
                        className="ad-primary"
                        disabled={actionsDisabled}
                        onClick={() => edit(freshPlan())}
                      >
                        ＋ 新建套餐
                      </button>
                    </div>
                  </div>
                  {!matchingPlans.length ? (
                    <Empty text="暂无符合条件的套餐" />
                  ) : (
                    <div className="ad-table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>套餐名称</th>
                            <th>价格</th>
                            <th>API 积分</th>
                            <th>有效期</th>
                            <th>工作环境</th>
                            <th>状态</th>
                            <th>操作</th>
                          </tr>
                        </thead>
                        <tbody>
                          {matchingPlans.map((p) => (
                            <tr key={p.id}>
                              <td>
                                <strong>{p.name}</strong>
                                <small>
                                  {p.kind === "credits" ? "积分包" : "订阅套餐"}
                                </small>
                              </td>
                              <td className="ad-strong">
                                {money(p.price_cents)}
                              </td>
                              <td>{p.credits.toLocaleString()}</td>
                              <td>{p.duration_days} 天</td>
                              <td>{p.entitlements.workspaces} 个</td>
                              <td>
                                <Badge
                                  value={p.published ? "paid" : "cancelled"}
                                  text={p.published ? "销售中" : "未上架"}
                                />
                              </td>
                              <td>
                                <div className="ad-row-actions">
                                  <button
                                    disabled={actionsDisabled}
                                    onClick={() => edit(p)}
                                  >
                                    编辑套餐
                                  </button>
                                  <button
                                    disabled={actionsDisabled}
                                    onClick={() =>
                                      void run(
                                        async () => {
                                          await write(
                                            `/admin/plans/${p.id}/publish`,
                                            { published: !p.published },
                                          );
                                          await refresh();
                                        },
                                        p.published
                                          ? "套餐已下架"
                                          : "套餐已上架",
                                      )
                                    }
                                  >
                                    {p.published ? "下架" : "上架"}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <div className="ad-panel-foot">
                    共 {matchingPlans.length} 个版本 ·
                    编辑后创建新版本，历史订单权益和价格保持不变。
                  </div>
                </section>
              )}
              {section === "orders" && (
                <section className="ad-panel">
                  <div className="ad-toolbar">
                    <input
                      aria-label="搜索订单"
                      placeholder="搜索订单号、用户邮箱或套餐"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                    <select
                      aria-label="订单状态"
                      value={filter}
                      onChange={(e) => setFilter(e.target.value)}
                    >
                      <option value="all">全部状态</option>
                      {Object.entries(labels).map(([value, text]) => (
                        <option key={value} value={value}>
                          {text}
                        </option>
                      ))}
                    </select>
                  </div>
                  {orderTable(matchingOrders)}
                  <div className="ad-panel-foot">
                    最近 200 条订单 · 当前显示 {matchingOrders.length}{" "}
                    条。核对实际到账后再开通，登记退款前需先在支付渠道完成退款。
                  </div>
                </section>
              )}
              {section === "payments" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run(async () => {
                      const result = await write<Payment>(
                        "/admin/settings/payment",
                        payment,
                      );
                      setPayment(result);
                    }, "收款设置已保存，新订单将使用新设置");
                  }}
                >
                  <div className="ad-payment-intro">
                    <span>ⓘ</span>
                    <p>
                      已接入项目 image
                      文件夹中的微信、支付宝收款码。用户下单时选择支付方式，扫码后由管理员核对到账。
                    </p>
                  </div>
                  <div className="ad-payment-grid">
                    {(
                      [
                        ["微信支付", "wechat", "manual_qr_url"],
                        ["支付宝", "alipay", "alipay_qr_url"],
                      ] as const
                    ).map(([title, method, key]) => (
                      <section
                        className="ad-panel ad-payment-card"
                        key={method}
                      >
                        <div className="ad-panel-heading">
                          <h2>
                            <span className={`ad-pay-icon ${method}`}>
                              {method === "wechat" ? "微" : "支"}
                            </span>
                            {title}
                          </h2>
                          <Badge
                            value={payment[key] ? "paid" : "cancelled"}
                            text={payment[key] ? "已配置" : "已停用"}
                          />
                        </div>
                        <div className="ad-qr-preview">
                          {qrSource(payment[key]) ? (
                            <img
                              src={qrSource(payment[key])}
                              alt={`${title}收款码`}
                            />
                          ) : (
                            <Empty text="未配置收款码" />
                          )}
                        </div>
                        <div className="ad-payment-controls">
                          <button
                            type="button"
                            onClick={() =>
                              setPayment({
                                ...payment,
                                [key]: `payments/manual/qr/${method}`,
                              })
                            }
                          >
                            使用项目内置收款码
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPayment({ ...payment, [key]: "" })
                            }
                          >
                            停用
                          </button>
                          <details>
                            <summary>自定义收款码地址</summary>
                            <label>
                              {title}图片地址
                              <input
                                aria-label={`${title}图片地址`}
                                value={payment[key]}
                                onChange={(e) =>
                                  setPayment({
                                    ...payment,
                                    [key]: e.target.value,
                                  })
                                }
                                placeholder="https://你的图片地址"
                              />
                            </label>
                            <small>
                              支持 HTTPS 图片地址；留空并保存可停用该支付方式。
                            </small>
                          </details>
                        </div>
                      </section>
                    ))}
                  </div>
                  <section className="ad-panel ad-payment-instructions">
                    <h2>付款说明</h2>
                    <p>
                      在用户订单详情中显示，建议说明如何联系你以及核对到账所需信息。
                    </p>
                    <label
                      className="ad-sr-only"
                      htmlFor="payment-instructions"
                    >
                      付款说明
                    </label>
                    <textarea
                      id="payment-instructions"
                      required
                      maxLength={1000}
                      rows={3}
                      value={payment.manual_instructions}
                      onChange={(e) =>
                        setPayment({
                          ...payment,
                          manual_instructions: e.target.value,
                        })
                      }
                    />
                    <div className="ad-form-footer">
                      <span>静态收款码不会自动确认到账</span>
                      <button className="ad-primary" disabled={actionsDisabled}>
                        保存收款设置
                      </button>
                    </div>
                  </section>
                </form>
              )}
              {section === "users" && (
                <section className="ad-panel">
                  <div className="ad-toolbar">
                    <h2>注册用户</h2>
                    <input
                      aria-label="搜索用户"
                      placeholder="搜索邮箱"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </div>
                  {!matchingUsers.length ? (
                    <Empty text="暂无符合条件的用户" />
                  ) : (
                    <div className="ad-table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>用户邮箱</th>
                            <th>角色</th>
                            <th>当前订阅</th>
                            <th>工作环境</th>
                            <th>注册时间</th>
                            <th>操作</th>
                          </tr>
                        </thead>
                        <tbody>
                          {matchingUsers.map((u) => (
                            <tr key={u.id}>
                              <td className="ad-strong">
                                {u.email}
                                <small className="ad-mono">{u.id}</small>
                              </td>
                              <td>
                                <Badge
                                  value={
                                    u.role === "admin" ? "admin" : "member"
                                  }
                                  text={
                                    u.role === "admin" ? "管理员" : "普通用户"
                                  }
                                />
                              </td>
                              <td>{u.subscription || "未订阅"}</td>
                              <td>{u.workspaces} 个</td>
                              <td>{date(u.created_at)}</td>
                              <td>
                                <div className="ad-row-actions">
                                  <button
                                    disabled={actionsDisabled}
                                    onClick={() =>
                                      void run(async () => {
                                        setUserDetail(
                                          await platform.request<UserDetail>(
                                            `/admin/users/${u.id}`,
                                          ),
                                        );
                                      }, "")
                                    }
                                  >
                                    查看详情
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <div className="ad-panel-foot">
                    显示最近 200 位注册用户 · 共 {overview.users}{" "}
                    位用户。注册仅收集邮箱，未收集真实姓名或手机号。
                  </div>
                </section>
              )}
              {section === "audit" && (
                <section className="ad-panel">
                  <div className="ad-panel-heading">
                    <h2>最近操作</h2>
                    <span className="ad-muted">最近 200 条</span>
                  </div>
                  {!audit.length ? (
                    <Empty text="暂无管理员操作记录" />
                  ) : (
                    <div className="ad-table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>操作时间</th>
                            <th>管理员</th>
                            <th>操作</th>
                            <th>关联记录</th>
                          </tr>
                        </thead>
                        <tbody>
                          {audit.map((a) => (
                            <tr key={a.id}>
                              <td>{date(a.created_at)}</td>
                              <td>{a.email}</td>
                              <td>{auditLabels[a.action] || a.action}</td>
                              <td className="ad-mono">{a.target}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              )}
            </>
          )}
          <footer className="ad-footer">
            Edge Switch Enterprise · 平台管理控制台
          </footer>
        </main>
      </div>
      {userDetail && (
        <div className="ad-modal-backdrop">
          <section
            className="ad-modal ad-user-detail"
            role="dialog"
            aria-modal="true"
            aria-labelledby="user-detail-title"
          >
            <header>
              <div>
                <h2 id="user-detail-title">用户详情</h2>
                <p>{userDetail.user.email}</p>
              </div>
              <button
                aria-label="关闭用户详情"
                onClick={() => setUserDetail(null)}
              >
                ×
              </button>
            </header>
            <div className="ad-user-detail-body">
              <dl className="ad-user-fields">
                <div>
                  <dt>用户 ID</dt>
                  <dd className="ad-mono">{userDetail.user.id}</dd>
                </div>
                <div>
                  <dt>账号角色</dt>
                  <dd>
                    {userDetail.user.role === "admin" ? "管理员" : "普通用户"}
                  </dd>
                </div>
                <div>
                  <dt>注册时间</dt>
                  <dd>{date(userDetail.user.created_at)}</dd>
                </div>
                <div>
                  <dt>历史订阅</dt>
                  <dd>
                    {userDetail.subscription
                      ? `${userDetail.subscription.name} · ${date(userDetail.subscription.expires_at)} 到期`
                      : "未订阅"}
                  </dd>
                </div>
                <div>
                  <dt>账户余额</dt>
                  <dd>
                    {userDetail.balance_unit === "micros"
                      ? yuan(userDetail.balance)
                      : `${userDetail.balance.toLocaleString()} 历史积分`}
                  </dd>
                </div>
              </dl>
              <h3>购买订单（最近 100 条）</h3>
              {userDetail.orders.length ? (
                <div className="ad-table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>订单</th>
                        <th>套餐</th>
                        <th>金额</th>
                        <th>状态</th>
                      </tr>
                    </thead>
                    <tbody>
                      {userDetail.orders.map((order) => (
                        <tr key={order.id}>
                          <td className="ad-mono">
                            {order.id}
                            <small>{date(order.created_at)}</small>
                          </td>
                          <td>{order.snapshot.name}</td>
                          <td>{money(order.snapshot.price_cents)}</td>
                          <td>
                            <Badge value={order.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="ad-muted">该用户暂无订单</p>
              )}
              <h3>登录设备</h3>
              {userDetail.devices.length ? (
                <div className="ad-table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>设备名称</th>
                        <th>首次登记时间</th>
                        <th>状态</th>
                      </tr>
                    </thead>
                    <tbody>
                      {userDetail.devices.map((device) => (
                        <tr key={device.id}>
                          <td>{device.name}</td>
                          <td>{date(device.created_at)}</td>
                          <td>{device.revoked_at ? "已撤销" : "已授权"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="ad-muted">暂无登记设备</p>
              )}
              <h3>工作环境</h3>
              {userDetail.workspaces.length ? (
                <div className="ad-table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>环境名称</th>
                        <th>类型</th>
                        <th>登记时间</th>
                      </tr>
                    </thead>
                    <tbody>
                      {userDetail.workspaces.map((workspace) => (
                        <tr key={workspace.id}>
                          <td>{workspace.name}</td>
                          <td>
                            {workspace.kind === "ssh" ? "远程 SSH" : "本地"}
                          </td>
                          <td>{date(workspace.created_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="ad-muted">暂无登记工作环境</p>
              )}
            </div>
          </section>
        </div>
      )}
      {editing && (
        <div className="ad-modal-backdrop">
          <section
            className="ad-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="plan-dialog-title"
          >
            <header>
              <div>
                <h2 id="plan-dialog-title">
                  {editing.id ? `编辑 ${editing.name} 套餐` : "新建套餐"}
                </h2>
                <p>填写价格和权益，保存后可立即上架。</p>
              </div>
              <button
                aria-label="关闭套餐编辑"
                disabled={busy}
                onClick={() => setEditing(null)}
              >
                ×
              </button>
            </header>
            <form onSubmit={(e) => void savePlan(e)}>
              {error && (
                <p className="ad-dialog-error" role="alert">
                  {error}
                </p>
              )}
              <div className="ad-form-grid">
                <label>
                  套餐名称
                  <input
                    required
                    maxLength={100}
                    value={editing.name}
                    onChange={(e) =>
                      setEditing({ ...editing, name: e.target.value })
                    }
                  />
                </label>
                <label>
                  商品类型
                  <select
                    value={editing.kind}
                    onChange={(e) =>
                      setEditing({ ...editing, kind: e.target.value })
                    }
                  >
                    <option value="subscription">订阅套餐</option>
                    <option value="credits">积分包</option>
                  </select>
                </label>
                <label>
                  价格（元）
                  <input
                    type="number"
                    min="0.01"
                    max="1000000"
                    step="0.01"
                    required
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                  />
                </label>
                {(
                  [
                    ["API 积分", "credits", 1, 1000000000000],
                    ["有效天数", "duration_days", 1, 3660],
                  ] as const
                ).map(([label, key, min, max]) => (
                  <label key={key}>
                    {label}
                    <input
                      type="number"
                      min={min}
                      max={max}
                      step="1"
                      required
                      value={editing[key]}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          [key]: Number(e.target.value),
                        })
                      }
                    />
                  </label>
                ))}
                {(
                  [
                    ["工作环境上限", "workspaces", 1],
                    ["提示词组上限", "prompt_groups", 0],
                  ] as const
                ).map(([label, key, min]) => (
                  <label key={key}>
                    {label}
                    <input
                      type="number"
                      min={min}
                      max={10000}
                      step="1"
                      required
                      value={editing.entitlements[key]}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          entitlements: {
                            ...editing.entitlements,
                            [key]: Number(e.target.value),
                          },
                        })
                      }
                    />
                  </label>
                ))}
              </div>
              <label className="ad-checkbox">
                <input
                  type="checkbox"
                  checked={publishNow}
                  onChange={(e) => setPublishNow(e.target.checked)}
                />
                保存后立即上架
              </label>
              <p className="ad-muted">
                同名套餐上架新版本后，旧版本自动下架。已购买的订单和权益不变。
              </p>
              <div className="ad-modal-actions">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setEditing(null)}
                >
                  取消
                </button>
                <button className="ad-primary" disabled={actionsDisabled}>
                  {busy ? "正在保存…" : publishNow ? "保存并上架" : "保存草稿"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
      {orderAction && (
        <div className="ad-modal-backdrop">
          <section
            className="ad-modal ad-modal-small"
            role="dialog"
            aria-modal="true"
            aria-labelledby="order-dialog-title"
          >
            <header>
              <h2 id="order-dialog-title">
                {orderAction.action === "confirm"
                  ? "核对到账并入账"
                  : "登记已完成的退款"}
              </h2>
              <button
                aria-label="关闭订单处理"
                disabled={busy}
                onClick={() => setOrderAction(null)}
              >
                ×
              </button>
            </header>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run(
                  async () => {
                    const { order, action } = orderAction;
                    await write(
                      `/admin/orders/${order.id}/${action}`,
                      action === "confirm"
                        ? {
                            transaction_id: reference.trim(),
                            amount_cents: Math.round(Number(paidAmount) * 100),
                            currency: "CNY",
                          }
                        : { reference: reference.trim() },
                    );
                    setOrderAction(null);
                    await refresh();
                  },
                  orderAction.action === "confirm"
                    ? "到账已确认，充值余额已入账"
                    : "退款已登记，相关权益已收回",
                );
              }}
            >
              <p>
                {orderAction.order.email} · {orderAction.order.snapshot.name} ·{" "}
                {money(orderAction.order.snapshot.price_cents)}
              </p>
              <p className="ad-muted ad-mono">{orderAction.order.id}</p>
              <p className="ad-payment-intro">
                {orderAction.action === "confirm"
                  ? "请先在微信或支付宝核实实际到账，填写真实交易流水后入账。"
                  : "请先在原支付渠道完成退款。此操作只登记退款并收回权益，不会向用户转账。"}
              </p>
              {error && (
                <p role="alert" className="ad-dialog-error">
                  {error}
                </p>
              )}
              <label>
                {orderAction.action === "confirm"
                  ? "收款交易流水号"
                  : "退款流水号"}
                <input
                  required
                  maxLength={128}
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                />
              </label>
              {orderAction.action === "confirm" && (
                <label>
                  实际到账金额（元）
                  <input
                    required
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={paidAmount}
                    onChange={(e) => setPaidAmount(e.target.value)}
                  />
                </label>
              )}
              <div className="ad-modal-actions">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setOrderAction(null)}
                >
                  取消
                </button>
                <button className="ad-primary" disabled={actionsDisabled}>
                  {busy
                    ? "正在处理…"
                    : orderAction.action === "confirm"
                      ? "确认到账并入账"
                      : "确认登记退款"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
