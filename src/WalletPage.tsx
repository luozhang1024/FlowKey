import React, { useEffect, useState } from "react";
import { platform, paymentQrUrl } from "./platformApi";
import "./wallet.css";

export const yuan = (micros: number) => `¥${(micros / 1_000_000).toFixed(4)}`;
export interface WalletSummary {
  balance_micros: number;
  held_micros: number;
  available_micros: number;
  spent: number;
  requests: number;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
}
interface Order {
  id: string;
  status: string;
  expires_at: number;
  created_at: number;
  snapshot: { name: string; price_cents: number; kind: string };
  checkout: { qr_url: string; instructions: string; method?: string };
}
interface Usage {
  id: string;
  tool: string;
  model: string;
  state: string;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  cost: number;
  created_at: number;
}
const statuses: Record<string, string> = {
  pending: "待支付",
  paid: "已到账",
  paid_pending_grant: "到账处理中",
  cancelled: "已取消 / 超时",
  manual_review: "待核对",
  refunded: "已退款",
};
export const usageState: Record<string, string> = {
  running: "生成中",
  settled: "已结算",
  failed: "未扣费",
  review: "待对账（余额冻结）",
};
const time = (v: number) =>
  new Date(v * 1000).toLocaleString("zh-CN", { hour12: false });

export function WalletPage({
  initialTab = "recharge",
}: { initialTab?: string } = {}) {
  const [wallet, setWallet] = useState<WalletSummary | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [usage, setUsage] = useState<Usage[]>([]);
  const [entries, setEntries] = useState<
    {
      id: number;
      kind: string;
      amount: number;
      reference: string;
      created_at: number;
    }[]
  >([]);
  const [amount, setAmount] = useState("50");
  const [method, setMethod] = useState("alipay");
  const [selected, setSelected] = useState<Order | null>(null);
  const [tab, setTab] = useState(initialTab);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  async function refresh() {
    const [w, o, u, me, ledger] = await Promise.all([
      platform.request<WalletSummary>("/wallet"),
      platform.request<Order[]>("/orders"),
      platform.request<Usage[]>("/usage"),
      platform.request<{ email: string }>("/me"),
      platform.request<typeof entries>("/wallet/ledger"),
    ]);
    setWallet(w);
    setOrders(o);
    setUsage(u);
    setEmail(me.email);
    setEntries(ledger);
  }
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    let live = true;
    void refresh().catch((e) => {
      if (live) setError(String(e.message || e));
    });
    const timer = setInterval(() => {
      void refresh().catch(() => {});
    }, 15000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  useEffect(() => {
    if (
      !selected ||
      !["pending", "paid_pending_grant"].includes(selected.status)
    )
      return;
    let live = true;
    const timer = setInterval(() => {
      void platform
        .request<Order>(`/orders/${selected.id}`)
        .then(async (order) => {
          if (live) {
            setSelected(order);
            if (order.status !== "pending") await refresh();
          }
        })
        .catch(() => {});
    }, 3000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [selected?.id, selected?.status]);
  const cents = Math.round(Number(amount) * 100);
  const valid =
    /^\d+(\.\d{1,2})?$/.test(amount) && cents >= 1 && cents <= 10000000;
  return (
    <section className="wallet-page">
      <header className="wallet-heading">
        <div>
          <span className="wallet-eyebrow">ACCOUNT / 账户</span>
          <h2>我的余额</h2>
          <p>按模型实际 Token 用量计费，充值余额长期有效。</p>
        </div>
        <button disabled={busy} onClick={() => void run(refresh)}>
          刷新余额
        </button>
      </header>
      {error && (
        <p className="wallet-error" role="alert">
          {error}
        </p>
      )}
      <div className="wallet-stats">
        <article>
          <span>当前可用余额</span>
          <strong>{wallet ? yuan(wallet.available_micros) : "—"}</strong>
          <small>
            {wallet?.held_micros
              ? `冻结 ${yuan(wallet.held_micros)}，结算后释放差额`
              : "余额不足时停止模型调用"}
          </small>
        </article>
        <article>
          <span>累计消费</span>
          <strong>{wallet ? yuan(wallet.spent) : "—"}</strong>
          <small>以服务器结算账单为准</small>
        </article>
        <article>
          <span>API 请求</span>
          <strong>{wallet?.requests.toLocaleString() ?? "—"}</strong>
          <small>
            输入 {wallet?.input_tokens.toLocaleString() ?? 0} / 输出{" "}
            {wallet?.output_tokens.toLocaleString() ?? 0} Token
          </small>
        </article>
      </div>
      <div className="wallet-tabs" role="tablist" aria-label="账户页面">
        {[
          ["recharge", "余额充值"],
          ["orders", "订单历史"],
          ["usage", "用量账单"],
          ["ledger", "资金明细"],
        ].map(([id, label]) => (
          <button
            role="tab"
            aria-selected={tab === id}
            key={id}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "recharge" && (
        <form
          className="wallet-card"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid) return;
            void run(async () => {
              const order = await platform.request<Order>(
                "/wallet/recharge",
                "POST",
                {
                  amount_cents: cents,
                  method,
                  idempotency_key: crypto.randomUUID(),
                },
              );
              setSelected(order);
              await refresh();
            });
          }}
        >
          <header>
            <div>
              <h3>添加资金</h3>
              <p>选择金额和支付方式</p>
            </div>
            <span>{email}</span>
          </header>
          <label>充值金额</label>
          <div className="wallet-amounts">
            {[50, 100, 200, 500, 1000, 2000].map((value) => (
              <button
                type="button"
                key={value}
                className={Number(amount) === value ? "selected" : ""}
                onClick={() => setAmount(String(value))}
              >
                <b>¥{value.toLocaleString()}</b>
                <small>到账 ¥{value.toLocaleString()}</small>
              </button>
            ))}
          </div>
          <label htmlFor="recharge-amount">自定义金额（元）</label>
          <div className="wallet-custom">
            <input
              id="recharge-amount"
              value={amount}
              inputMode="decimal"
              onChange={(e) => setAmount(e.target.value)}
              placeholder="最低 0.01 元"
            />
            <span>
              待支付 <b>¥{valid ? (cents / 100).toFixed(2) : "—"}</b>
            </span>
          </div>
          <label>付款方式</label>
          <div className="wallet-methods">
            {[
              ["alipay", "支付宝"],
              ["wechat", "微信支付"],
            ].map(([id, label]) => (
              <button
                type="button"
                key={id}
                aria-pressed={method === id}
                className={method === id ? "selected" : ""}
                onClick={() => setMethod(id)}
              >
                {id === "alipay" ? "支" : "微"}　{label}
              </button>
            ))}
          </div>
          <footer>
            <p>
              按后台公布的各模型输入、输出和缓存 Token
              单价扣费。不同模型的同一金额可用 Token 数不同。
            </p>
            <button
              className="wallet-primary"
              disabled={busy || !valid}
              type="submit"
            >
              {busy ? "正在创建订单…" : "立即充值"}
            </button>
          </footer>
        </form>
      )}
      {tab === "orders" && (
        <div className="wallet-card wallet-table">
          <h3>订单历史</h3>
          <table>
            <thead>
              <tr>
                <th>订单</th>
                <th>商品</th>
                <th>金额</th>
                <th>状态</th>
                <th>时间</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id}>
                  <td title={o.id}>{o.id.slice(0, 12)}…</td>
                  <td>{o.snapshot.name}</td>
                  <td>¥{(o.snapshot.price_cents / 100).toFixed(2)}</td>
                  <td>{statuses[o.status] || o.status}</td>
                  <td>{time(o.created_at)}</td>
                  <td>
                    <button onClick={() => setSelected(o)}>查看</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!orders.length && <p>暂无订单</p>}
        </div>
      )}
      {tab === "usage" && (
        <div className="wallet-card wallet-table">
          <h3>服务器用量账单</h3>
          <p>
            Token
            由上游返回，客户端日志不作为扣费依据。异常请求冻结余额，管理员对账后结算。
          </p>
          <table>
            <thead>
              <tr>
                <th>模型 / 工具</th>
                <th>输入 / 输出</th>
                <th>缓存读取</th>
                <th>费用</th>
                <th>状态</th>
                <th>时间</th>
              </tr>
            </thead>
            <tbody>
              {usage.map((u) => (
                <tr key={u.id}>
                  <td>
                    {u.model}
                    <small>{u.tool}</small>
                  </td>
                  <td>
                    {u.input_tokens.toLocaleString()} /{" "}
                    {u.output_tokens.toLocaleString()}
                  </td>
                  <td>{u.cached_tokens.toLocaleString()}</td>
                  <td>{yuan(u.cost)}</td>
                  <td>{usageState[u.state] || u.state}</td>
                  <td>{time(u.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!usage.length && <p>暂无模型调用记录</p>}
        </div>
      )}
      {tab === "ledger" && (
        <div className="wallet-card wallet-table">
          <h3>资金明细</h3>
          <table>
            <thead>
              <tr>
                <th>类型</th>
                <th>金额变动</th>
                <th>关联流水</th>
                <th>时间</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id}>
                  <td>
                    {(
                      {
                        recharge: "充值到账",
                        usage: "模型消费",
                        refund: "退款扣回",
                        legacy_conversion: "历史套餐折算",
                      } as Record<string, string>
                    )[e.kind] || e.kind}
                  </td>
                  <td>
                    {e.amount > 0 ? "+" : ""}
                    {yuan(e.amount)}
                  </td>
                  <td title={e.reference}>{e.reference.slice(0, 28)}…</td>
                  <td>{time(e.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!entries.length && <p>暂无资金变动</p>}
        </div>
      )}
      {selected && (
        <div className="wallet-overlay">
          <section
            className="wallet-checkout"
            role="dialog"
            aria-modal="true"
            aria-label="充值订单"
          >
            <header>
              <h3>{statuses[selected.status] || selected.status}</h3>
              <button aria-label="关闭订单" onClick={() => setSelected(null)}>
                ×
              </button>
            </header>
            <strong>¥{(selected.snapshot.price_cents / 100).toFixed(2)}</strong>
            <p>订单号：{selected.id}</p>
            {selected.status === "pending" && (
              <>
                <img
                  src={paymentQrUrl(selected.checkout.qr_url)}
                  alt={`${selected.checkout.method === "alipay" ? "支付宝" : "微信"}收款码`}
                />
                <p>{selected.checkout.instructions}</p>
                <p>
                  当前为收款码人工核对：付款后提供订单号，管理员确认实际到账后余额自动入账。
                </p>
                <p>支付截止：{time(selected.expires_at)}</p>
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await platform.request(
                        `/orders/${selected.id}/cancel`,
                        "POST",
                      );
                      setSelected(null);
                      await refresh();
                    })
                  }
                >
                  取消订单
                </button>
              </>
            )}
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  setSelected(
                    await platform.request<Order>(`/orders/${selected.id}`),
                  );
                  await refresh();
                })
              }
            >
              刷新到账状态
            </button>
          </section>
        </div>
      )}
    </section>
  );
}
