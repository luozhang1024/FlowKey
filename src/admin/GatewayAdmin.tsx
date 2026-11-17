import React, { useEffect, useState } from "react";
import { platform } from "../shared/platformApi";
import { ModelRoute } from "../shared/gatewayContracts";
import { WalletSummary, usageState, yuan } from "../shared/gatewayContracts";
interface Pricing {
  currency: "CNY" | "USD";
  exchange_rate_micros: number;
  discount_bps: number;
  input_rate: number;
  output_rate: number;
  cache_read_rate: number;
  cache_write_rate: number;
  source_url: string;
  source_note: string;
  verified_on: string;
}
interface Route extends ModelRoute {
  base_url: string;
  enabled: boolean;
  has_key: boolean;
  has_proxy: boolean;
  use_platform_proxy: boolean;
  pricing: Pricing | null;
}
interface Usage {
  id: string;
  email: string;
  tool: string;
  model: string;
  state: string;
  reserved: number;
  cost: number;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  created_at: number;
}
const names: Record<string, string> = {
  codex: "Codex · Responses",
  claude: "Claude Code · Messages",
  deepseek: "DeepSeek · Chat Completions",
};
const empty = () => ({
  id: "",
  name: "",
  tool: "codex",
  base_url: "",
  model: "",
  api_key: "",
  proxy_url: "",
  input_rate: 10,
  output_rate: 30,
  cache_read_rate: 1,
  cache_write_rate: 12,
  enabled: false,
  max_output: 4096,
  proxy_mode: "platform",
  use_platform_proxy: true,
  pricing: null as Pricing | null,
});
export function GatewayAdmin({
  section,
  totp,
}: {
  section: "models" | "billing" | "egress";
  totp: string;
}) {
  const [routes, setRoutes] = useState<Route[]>([]);
  const [usage, setUsage] = useState<Usage[]>([]);
  const [wallets, setWallets] = useState<
    (WalletSummary & { id: string; email: string })[]
  >([]);
  const [editing, setEditing] = useState<ReturnType<typeof empty> | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [reconcile, setReconcile] = useState<Usage | null>(null);
  const [cost, setCost] = useState("0");
  const [reason, setReason] = useState("");
  const [query, setQuery] = useState("");
  const [node, setNode] = useState("");
  const [configured, setConfigured] = useState(false);
  async function refresh() {
    if (section === "egress") {
      const result = await platform.request<{ configured: boolean }>(
        "/admin/settings/egress",
      );
      setConfigured(result.configured);
      return;
    }
    const [r, u, w] = await Promise.all([
      platform.request<Route[]>("/admin/models"),
      platform.request<Usage[]>("/admin/usage"),
      platform.request<(WalletSummary & { id: string; email: string })[]>(
        "/admin/wallets",
      ),
    ]);
    setRoutes(r);
    setUsage(u);
    setWallets(w);
  }
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void run(refresh);
  }, [section]);
  return (
    <div className="gateway-admin">
      {error && (
        <p className="ad-alert ad-alert-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="ad-alert ad-alert-success" role="status">
          {notice}
        </p>
      )}
      {section === "egress" ? (
        <form
          className="ad-panel"
          style={{ padding: 24 }}
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await platform.request(
                "/admin/settings/egress",
                "POST",
                { proxy_url: node || null },
                totp,
              );
              setNode("");
              await refresh();
              setNotice("出口节点已保存，使用平台节点的模型将在新请求中生效");
            });
          }}
        >
          <h2>统一模型出口节点</h2>
          <p>
            状态：{configured ? "已配置" : "未配置"}。需要外网的模型在 API
            配置中选择“平台统一节点”。
          </p>
          <label>
            HTTP(S) / SOCKS5 节点地址
            <input
              type="password"
              autoComplete="new-password"
              placeholder="socks5://user:password@host:1080（留空保留）"
              value={node}
              onChange={(e) => setNode(e.target.value)}
            />
          </label>
          <p className="gateway-admin-note">
            节点凭据仅加密保存在服务端。节点不可用时请求失败，不自动回退直连。已有独立代理可逐个迁移。
          </p>
          <button disabled={busy || !node} type="submit">
            保存节点
          </button>
        </form>
      ) : (
        <div className="ad-toolbar">
          <input
            aria-label="搜索模型或用户"
            placeholder="搜索模型或用户邮箱"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="ad-toolbar-actions">
            <button disabled={busy} onClick={() => void run(refresh)}>
              刷新
            </button>
            {section === "models" && (
              <button onClick={() => setEditing(empty())}>
                ＋ 添加模型 API
              </button>
            )}
          </div>
        </div>
      )}
      {section === "models" && (
        <>
          <p className="gateway-admin-note">
            上游密钥与代理凭据加密保存在服务器。代理仅用于模型 API
            出口，配置后连接失败不会回退直连。销售单价单位：元 / 百万 Token。
            同一工具可添加多个版本，显示名称会出现在前台的版本子菜单中。
          </p>
          <div className="ad-panel ad-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>名称 / 工具</th>
                  <th>上游模型</th>
                  <th>输入 / 输出单价</th>
                  <th>缓存读 / 写单价</th>
                  <th>出口</th>
                  <th>状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {routes
                  .filter((r) =>
                    `${r.name} ${r.model}`
                      .toLowerCase()
                      .includes(query.toLowerCase()),
                  )
                  .map((r) => (
                    <tr key={r.id}>
                      <td>
                        {r.name}
                        <small>{names[r.tool]}</small>
                      </td>
                      <td>{r.model}</td>
                      <td>
                        {yuan(r.input_rate)} / {yuan(r.output_rate)}
                        {r.pricing && (
                          <small>
                            参考基准价 × {r.pricing.discount_bps / 1000} 折
                          </small>
                        )}
                      </td>
                      <td>
                        {yuan(r.cache_read_rate)} / {yuan(r.cache_write_rate)}
                      </td>
                      <td>
                        {r.use_platform_proxy
                          ? "平台统一节点"
                          : r.has_proxy
                            ? "独立代理"
                            : "直连"}
                      </td>
                      <td>{r.enabled ? "已发布" : "已停用"}</td>
                      <td>
                        <button
                          onClick={() =>
                            setEditing({
                              ...empty(),
                              ...r,
                              input_rate: r.input_rate / 1e6,
                              output_rate: r.output_rate / 1e6,
                              cache_read_rate: r.cache_read_rate / 1e6,
                              cache_write_rate: r.cache_write_rate / 1e6,
                              api_key: "",
                              proxy_url: "",
                              proxy_mode: r.use_platform_proxy
                                ? "platform"
                                : r.has_proxy
                                  ? "keep"
                                  : "direct",
                            })
                          }
                        >
                          编辑
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
            {!routes.length && (
              <p className="gateway-admin-note">
                还没有模型，请添加 API
                地址、密钥、模型名称和销售单价，再启用发布。
              </p>
            )}
          </div>
        </>
      )}
      {section === "billing" && (
        <>
          <h3>用户余额与消费</h3>
          <div className="ad-panel ad-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>用户</th>
                  <th>余额</th>
                  <th>冻结</th>
                  <th>累计消费</th>
                  <th>输入 / 输出 Token</th>
                  <th>请求数</th>
                </tr>
              </thead>
              <tbody>
                {wallets
                  .filter((w) =>
                    w.email.toLowerCase().includes(query.toLowerCase()),
                  )
                  .map((w) => (
                    <tr key={w.id}>
                      <td>{w.email}</td>
                      <td>{yuan(w.balance_micros)}</td>
                      <td>{yuan(w.held_micros)}</td>
                      <td>{yuan(w.spent)}</td>
                      <td>
                        {w.input_tokens} / {w.output_tokens}
                      </td>
                      <td>{w.requests}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <h3>模型用量与对账</h3>
          <p className="gateway-admin-note">
            异常断线、进程中断或上游缺失用量会冻结该用户余额。先核对上游实际账单，再填写扣款金额完成结算；不得按客户端截图直接释放。
          </p>
          <div className="ad-panel ad-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>用户 / 请求</th>
                  <th>模型 / 工具</th>
                  <th>输入 / 输出 / 缓存</th>
                  <th>费用</th>
                  <th>状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {usage
                  .filter((u) =>
                    `${u.email} ${u.model}`
                      .toLowerCase()
                      .includes(query.toLowerCase()),
                  )
                  .map((u) => (
                    <tr key={u.id}>
                      <td>
                        {u.email}
                        <small title={u.id}>{u.id.slice(0, 12)}…</small>
                      </td>
                      <td>
                        {u.model}
                        <small>{u.tool}</small>
                      </td>
                      <td>
                        {u.input_tokens} / {u.output_tokens} / {u.cached_tokens}
                      </td>
                      <td>{yuan(u.cost)}</td>
                      <td>{usageState[u.state] || u.state}</td>
                      <td>
                        {u.state === "review" && (
                          <button
                            onClick={() => {
                              setReconcile(u);
                              setCost("0");
                              setReason("");
                            }}
                          >
                            核对结算
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
            {!usage.length && (
              <p className="gateway-admin-note">暂无调用记录</p>
            )}
          </div>
        </>
      )}
      {editing && (
        <div className="ad-modal-backdrop">
          <form
            className="ad-modal gateway-model-modal"
            role="dialog"
            aria-modal="true"
            aria-label="模型 API 配置"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const { proxy_mode, ...body } = editing;
                const allowed = Object.fromEntries(
                  Object.keys(empty())
                    .filter((k) => k !== "proxy_mode")
                    .map((k) => [k, body[k as keyof typeof body]]),
                );
                await platform.request(
                  "/admin/models",
                  "POST",
                  {
                    ...allowed,
                    use_platform_proxy: proxy_mode === "platform",
                    proxy_url:
                      proxy_mode === "keep"
                        ? null
                        : proxy_mode === "direct" || proxy_mode === "platform"
                          ? ""
                          : body.proxy_url,
                    ...Object.fromEntries(
                      [
                        "input_rate",
                        "output_rate",
                        "cache_read_rate",
                        "cache_write_rate",
                      ].map((k) => [
                        k,
                        Math.round(Number(body[k as keyof typeof body]) * 1e6),
                      ]),
                    ),
                  },
                  totp,
                );
                setEditing(null);
                await refresh();
                setNotice("模型配置已保存，新请求使用新配置，历史账单单价不变");
              });
            }}
          >
            <header>
              <h2>{editing.id ? "编辑模型 API" : "添加模型 API"}</h2>
              <button
                type="button"
                disabled={busy}
                onClick={() => setEditing(null)}
              >
                关闭
              </button>
            </header>
            <div className="ad-form-grid">
              <label>
                显示名称
                <input
                  required
                  placeholder="前台版本名称，例如 6.1 sol、6 Astra"
                  value={editing.name}
                  onChange={(e) =>
                    setEditing({ ...editing, name: e.target.value })
                  }
                />
              </label>
              <label>
                对话工具
                <select
                  aria-label="对话工具"
                  value={editing.tool}
                  onChange={(e) =>
                    setEditing({ ...editing, tool: e.target.value })
                  }
                >
                  {Object.entries(names).map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                API 基址（含 /v1）
                <input
                  required
                  type="url"
                  placeholder="https://api.example.com/v1"
                  value={editing.base_url}
                  onChange={(e) =>
                    setEditing({ ...editing, base_url: e.target.value })
                  }
                />
              </label>
              <label>
                上游模型名称
                <input
                  required
                  placeholder="填写上游 API 实际支持的模型 ID"
                  value={editing.model}
                  onChange={(e) =>
                    setEditing({ ...editing, model: e.target.value })
                  }
                />
              </label>
              <label>
                API 密钥（留空保留原值）
                <input
                  type="password"
                  autoComplete="new-password"
                  required={!editing.id}
                  value={editing.api_key}
                  onChange={(e) =>
                    setEditing({ ...editing, api_key: e.target.value })
                  }
                />
              </label>
              <label>
                计价方式
                <select
                  aria-label="计价方式"
                  value={editing.pricing ? "discount" : "manual"}
                  onChange={(event) =>
                    setEditing({
                      ...editing,
                      pricing:
                        event.target.value === "discount"
                          ? {
                              currency: "CNY",
                              exchange_rate_micros: 1000000,
                              discount_bps: 5000,
                              input_rate: 0,
                              output_rate: 0,
                              cache_read_rate: 0,
                              cache_write_rate: 0,
                              source_url: "",
                              source_note: "",
                              verified_on: "",
                            }
                          : null,
                    })
                  }
                >
                  <option value="manual">手动设置销售单价</option>
                  <option value="discount">参考基准价 × 折扣</option>
                </select>
              </label>
              {editing.pricing && (
                <>
                  <label>
                    基准价格币种
                    <select
                      aria-label="基准价格币种"
                      value={editing.pricing.currency}
                      onChange={(event) =>
                        setEditing({
                          ...editing,
                          pricing: {
                            ...editing.pricing!,
                            currency: event.target.value as "CNY" | "USD",
                            exchange_rate_micros:
                              event.target.value === "CNY"
                                ? 1000000
                                : editing.pricing!.exchange_rate_micros,
                          },
                        })
                      }
                    >
                      <option value="CNY">人民币 CNY</option>
                      <option value="USD">美元 USD</option>
                    </select>
                  </label>
                  <label>
                    换算汇率（1 单位外币兑人民币）
                    <input
                      required
                      type="number"
                      min="0.000001"
                      max="1000"
                      step="0.000001"
                      disabled={editing.pricing.currency === "CNY"}
                      value={editing.pricing.exchange_rate_micros / 1e6}
                      onChange={(event) =>
                        setEditing({
                          ...editing,
                          pricing: {
                            ...editing.pricing!,
                            exchange_rate_micros: Math.round(
                              Number(event.target.value) * 1e6,
                            ),
                          },
                        })
                      }
                    />
                  </label>
                  <label>
                    销售折扣（折，5 表示五折）
                    <input
                      required
                      type="number"
                      min="0.001"
                      max="10"
                      step="0.001"
                      value={editing.pricing.discount_bps / 1000}
                      onChange={(event) =>
                        setEditing({
                          ...editing,
                          pricing: {
                            ...editing.pricing!,
                            discount_bps: Math.round(
                              Number(event.target.value) * 1000,
                            ),
                          },
                        })
                      }
                    />
                  </label>
                  <label>
                    参考价格来源
                    <input
                      type="url"
                      required={
                        editing.enabled && !editing.pricing.source_note.trim()
                      }
                      placeholder="https://参考价格页面"
                      value={editing.pricing.source_url}
                      onChange={(event) =>
                        setEditing({
                          ...editing,
                          pricing: {
                            ...editing.pricing!,
                            source_url: event.target.value,
                          },
                        })
                      }
                    />
                  </label>
                  <label>
                    价格来源说明
                    <input
                      maxLength={500}
                      placeholder="可填写人工核对的报价或截图来源"
                      value={editing.pricing.source_note}
                      onChange={(event) =>
                        setEditing({
                          ...editing,
                          pricing: {
                            ...editing.pricing!,
                            source_note: event.target.value,
                          },
                        })
                      }
                    />
                  </label>
                  <button
                    type="button"
                    disabled={busy || !editing.model}
                    onClick={() =>
                      void run(async () => {
                        const { has_tiers, ...reference } =
                          await platform.request<
                            Pricing & { has_tiers: boolean }
                          >(
                            `/admin/pricing/reference?tool=${encodeURIComponent(editing.tool)}&model=${encodeURIComponent(editing.model)}`,
                          );
                        setEditing({
                          ...editing,
                          pricing: {
                            ...reference,
                            discount_bps: editing.pricing!.discount_bps,
                            exchange_rate_micros:
                              editing.pricing!.currency === "USD"
                                ? editing.pricing!.exchange_rate_micros
                                : reference.exchange_rate_micros,
                          },
                        });
                        setNotice(
                          has_tiers
                            ? "已读取标准参考价；该模型另有分档价格，本平台按当前固定单价计费。请核对后保存。"
                            : "已读取 models.dev 参考价，请核对币种、汇率及价格后保存。",
                        );
                      })
                    }
                  >
                    读取模型参考价
                  </button>
                  <label>
                    价格核对日期
                    <input
                      type="date"
                      required={editing.enabled}
                      value={editing.pricing.verified_on}
                      onChange={(event) =>
                        setEditing({
                          ...editing,
                          pricing: {
                            ...editing.pricing!,
                            verified_on: event.target.value,
                          },
                        })
                      }
                    />
                  </label>
                </>
              )}
              <label>
                出口策略
                <select
                  aria-label="出口策略"
                  value={editing.proxy_mode}
                  onChange={(e) =>
                    setEditing({ ...editing, proxy_mode: e.target.value })
                  }
                >
                  <option value="platform">平台统一节点（需要外网）</option>
                  <option value="direct">直接连接（无需外网节点）</option>
                  <option value="set">设置 HTTP / SOCKS5 代理</option>
                  {editing.id && <option value="keep">保留原代理配置</option>}
                </select>
              </label>
              {editing.proxy_mode === "set" && (
                <label>
                  代理地址（可含用户名和密码）
                  <input
                    type="password"
                    required
                    autoComplete="new-password"
                    placeholder="socks5://user:password@host:1080"
                    value={editing.proxy_url}
                    onChange={(e) =>
                      setEditing({ ...editing, proxy_url: e.target.value })
                    }
                  />
                </label>
              )}
              {(
                [
                  ["input_rate", "输入单价"],
                  ["output_rate", "输出单价"],
                  ["cache_read_rate", "缓存读取单价"],
                  ["cache_write_rate", "缓存写入单价"],
                ] as const
              ).map(([key, label]) => (
                <label key={key}>
                  {editing.pricing
                    ? `基准${label}（${editing.pricing.currency} / 百万 Token）`
                    : `${label}（元 / 百万 Token）`}
                  <input
                    type="number"
                    aria-label={
                      editing.pricing
                        ? `基准${label}（${editing.pricing.currency} / 百万 Token）`
                        : `${label}（元 / 百万 Token）`
                    }
                    min={
                      key === "input_rate" || key === "output_rate"
                        ? "0.000001"
                        : "0"
                    }
                    step="0.000001"
                    required
                    value={
                      editing.pricing
                        ? editing.pricing[key] / 1e6
                        : editing[key]
                    }
                    onChange={(e) =>
                      setEditing(
                        editing.pricing
                          ? {
                              ...editing,
                              pricing: {
                                ...editing.pricing,
                                [key]: Math.round(Number(e.target.value) * 1e6),
                              },
                            }
                          : { ...editing, [key]: Number(e.target.value) },
                      )
                    }
                  />
                  {editing.pricing && (
                    <small>
                      折后售价：¥
                      {(
                        ((((editing.pricing[key] / 1e6) *
                          editing.pricing.exchange_rate_micros) /
                          1e6) *
                          editing.pricing.discount_bps) /
                        10000
                      ).toFixed(6)}{" "}
                      / 百万 Token
                    </small>
                  )}
                </label>
              ))}
              <label>
                单次最大输出 Token
                <input
                  required
                  type="number"
                  min="64"
                  max="32768"
                  value={editing.max_output}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      max_output: Number(e.target.value),
                    })
                  }
                />
              </label>
              <label>
                发布状态
                <select
                  aria-label="发布状态"
                  value={String(editing.enabled)}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      enabled: e.target.value === "true",
                    })
                  }
                >
                  <option value="false">停用</option>
                  <option value="true">启用并发布到前台</option>
                </select>
              </label>
            </div>
            <p className="gateway-admin-note">
              {editing.pricing &&
                "参考价格与汇率由管理员核对更新；修改折扣仅影响新请求，历史账单使用原价格快照。"}
              Codex 上游必须支持 Responses，Claude Code 必须支持 Anthropic
              Messages，DeepSeek 使用 Chat
              Completions。密钥和代理密码不会回传前台。
            </p>
            <footer className="ad-form-footer">
              <span>销售价格独立设置；未配置 API 时不产生真实模型调用。</span>
              <button disabled={busy} type="submit">
                保存配置
              </button>
            </footer>
          </form>
        </div>
      )}
      {reconcile && (
        <div className="ad-modal-backdrop">
          <form
            className="ad-modal gateway-model-modal"
            role="dialog"
            aria-modal="true"
            aria-label="用量对账"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await platform.request(
                  `/admin/usage/${reconcile.id}/reconcile`,
                  "POST",
                  { cost_micros: Math.round(Number(cost) * 1e6), reason },
                  totp,
                );
                setReconcile(null);
                await refresh();
                setNotice("请求已结算，差额冻结金额已释放");
              });
            }}
          >
            <header>
              <h2>核对上游账单</h2>
              <button
                type="button"
                disabled={busy}
                onClick={() => setReconcile(null)}
              >
                关闭
              </button>
            </header>
            <p>
              {reconcile.email} · {reconcile.model}
            </p>
            <p>请求：{reconcile.id}</p>
            <div className="ad-form-grid">
              <label>
                实际应扣金额（元）
                <input
                  required
                  type="number"
                  min="0"
                  step="0.000001"
                  value={cost}
                  onChange={(e) => setCost(e.target.value)}
                />
              </label>
              <label>
                对账依据
                <input
                  required
                  minLength={5}
                  maxLength={200}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
            </div>
            <button type="submit" disabled={busy}>
              确认扣款并结算
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
