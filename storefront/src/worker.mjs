const encoder = new TextEncoder();
const ORDER_TTL = 15 * 60;
const COOKIE = "__Host-flowkey_admin";
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
const seconds = () => Math.floor(Date.now() / 1000);
const hex = (bytes) =>
  [...new Uint8Array(bytes)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
const random = () => hex(crypto.getRandomValues(new Uint8Array(24)));
const sha = async (text) =>
  hex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
async function hmac(secret, text) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(text)));
}
async function equal(a, b) {
  return (await sha(a)) === (await sha(b));
}
function required(env, name) {
  if (!env[name]) throw new HttpError(503, "商店尚未配置完成，请联系管理员");
  return env[name];
}
async function body(request) {
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    throw new HttpError(415, "请使用 JSON 请求");
  if (Number(request.headers.get("content-length") || 0) > 256000)
    throw new HttpError(413, "提交内容过大");
  const text = await request.text();
  if (text.length > 256000) throw new HttpError(413, "提交内容过大");
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error();
    return value;
  } catch {
    throw new HttpError(400, "请求格式不正确");
  }
}
function text(value, max) {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    throw new HttpError(400, "请检查输入内容");
  return value.trim();
}
async function inventoryKey(env) {
  const raw = required(env, "INVENTORY_KEY");
  if (!/^[0-9a-f]{64}$/i.test(raw))
    throw new HttpError(503, "库存加密配置无效");
  return crypto.subtle.importKey(
    "raw",
    Uint8Array.from(raw.match(/../g), (v) => parseInt(v, 16)),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
}
async function seal(env, product, plaintext) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(product) },
    await inventoryKey(env),
    encoder.encode(plaintext),
  );
  return hex(iv) + ":" + hex(data);
}
async function unseal(env, product, ciphertext) {
  const [iv, data] = ciphertext
    .split(":")
    .map((v) => Uint8Array.from(v.match(/../g), (s) => parseInt(s, 16)));
  return new TextDecoder().decode(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: encoder.encode(product) },
      await inventoryKey(env),
      data,
    ),
  );
}
async function expire(env) {
  await env.DB.prepare(
    "UPDATE orders SET status='expired' WHERE status='pending' AND expires_at <= ?",
  )
    .bind(seconds())
    .run();
}
async function limit(request, env, action, maximum, window) {
  const ip = request.headers.get("CF-Connecting-IP") || "local";
  const key = await hmac(required(env, "SESSION_SECRET"), action + ":" + ip);
  const now = seconds();
  const row = await env.DB.prepare(
    "INSERT INTO rate_limits(key,hits,expires_at) VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN expires_at<=? THEN 1 ELSE hits+1 END, expires_at=CASE WHEN expires_at<=? THEN ? ELSE expires_at END RETURNING hits",
  )
    .bind(key, now + window, now, now, now + window)
    .first();
  if (row.hits > maximum) throw new HttpError(429, "请求过于频繁，请稍后再试");
}
async function admin(request, env) {
  const cookie =
    request.headers
      .get("Cookie")
      ?.split(";")
      .map((v) => v.trim())
      .find((v) => v.startsWith(COOKIE + "="))
      ?.slice(COOKIE.length + 1) || "";
  const [expiry, signature] = cookie.split(".");
  if (
    !expiry ||
    !signature ||
    !/^\d+$/.test(expiry) ||
    Number(expiry) < seconds() ||
    !(await equal(
      signature,
      await hmac(required(env, "SESSION_SECRET"), "admin:" + expiry),
    ))
  )
    throw new HttpError(401, "请先登录管理后台");
}
function sameOrigin(request) {
  if (
    ["POST", "PUT", "DELETE", "PATCH"].includes(request.method) &&
    request.headers.get("Origin") !== new URL(request.url).origin
  )
    throw new HttpError(403, "请求来源不正确");
}
async function ownedOrder(request, env, id) {
  const token = request.headers.get("X-Order-Token") || "";
  if (!/^[0-9a-f]{48}$/.test(token))
    throw new HttpError(404, "订单或取卡凭证不正确");
  const row = await env.DB.prepare("SELECT * FROM orders WHERE id=?")
    .bind(id)
    .first();
  if (!row || !(await equal(row.token_hash, await sha(token))))
    throw new HttpError(404, "订单或取卡凭证不正确");
  return row;
}
function publicOrder(row) {
  return {
    id: row.id,
    productName: row.product_name,
    amountCents: row.amount_cents,
    currency: row.currency,
    status: row.status,
    expiresAt: row.expires_at,
  };
}
export async function paymentNotification(env, payload, signature) {
  if (env.PAYMENTS_MODE !== "test")
    throw new HttpError(503, "真实收款尚未开通");
  const expected = await hmac(
    required(env, "TEST_PAYMENT_SECRET"),
    JSON.stringify(payload),
  );
  if (!signature || !(await equal(signature, expected)))
    throw new HttpError(403, "支付签名无效");
  if (
    !Number.isInteger(payload.timestamp) ||
    Math.abs(seconds() - payload.timestamp) > 300
  )
    throw new HttpError(400, "支付通知已过期");
  if (!/^[a-zA-Z0-9_-]{10,100}$/.test(payload.reference || ""))
    throw new HttpError(400, "支付流水格式错误");
  const order = await env.DB.prepare("SELECT * FROM orders WHERE id=?")
    .bind(String(payload.orderId || ""))
    .first();
  if (
    !order ||
    payload.amountCents !== order.amount_cents ||
    payload.currency !== order.currency
  )
    throw new HttpError(400, "支付金额或订单不匹配");
  if (order.status === "paid") {
    if (order.payment_ref !== payload.reference)
      throw new HttpError(409, "订单已由其他支付流水完成");
    return { received: true };
  }
  if (order.status !== "pending" || order.expires_at <= seconds())
    throw new HttpError(409, "订单已过期，请勿继续付款");
  try {
    await env.DB.prepare(
      "UPDATE orders SET status='paid',payment_ref=?,paid_at=? WHERE id=? AND status='pending' AND expires_at>?",
    )
      .bind(payload.reference, seconds(), order.id, seconds())
      .run();
  } catch {
    throw new HttpError(409, "支付流水冲突，请联系管理员核对");
  }
  const result = await env.DB.prepare(
    "SELECT status,payment_ref FROM orders WHERE id=?",
  )
    .bind(order.id)
    .first();
  if (result.status !== "paid" || result.payment_ref !== payload.reference)
    throw new HttpError(409, "订单状态已变化，请重新查询");
  return { received: true };
}
async function api(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  if (path === "/api/payments/test/notify" && method === "POST")
    return json(
      await paymentNotification(
        env,
        await body(request),
        request.headers.get("X-Payment-Signature"),
      ),
    );
  sameOrigin(request);
  if (path === "/api/config" && method === "GET")
    return json({
      name: env.SHOP_NAME || "FlowKey 卡密商店",
      testMode: env.PAYMENTS_MODE === "test",
      paymentsEnabled: env.PAYMENTS_MODE === "test",
    });
  if (path === "/api/products" && method === "GET") {
    await expire(env);
    const { results } = await env.DB.prepare(
      "SELECT p.id,p.name,p.description,p.price_cents,COUNT(c.id) AS stock FROM products p LEFT JOIN cards c ON c.product_id=p.id AND c.order_id IS NULL AND c.sold=0 WHERE p.active=1 GROUP BY p.id ORDER BY p.created_at,p.id",
    ).all();
    return json({ products: results });
  }
  if (path === "/api/orders" && method === "POST") {
    if (env.PAYMENTS_MODE !== "test")
      throw new HttpError(503, "真实收款尚未开通，请勿付款");
    await limit(request, env, "order", 15, 900);
    await expire(env);
    const input = await body(request);
    const productId = text(input.productId, 64);
    if (
      !Number.isSafeInteger(input.amountCents) ||
      input.amountCents < 1 ||
      input.amountCents > 10000000
    )
      throw new HttpError(400, "商品价格无效");
    const token = random(),
      id = crypto.randomUUID(),
      now = seconds();
    // INSERT snapshots the currently published price; trigger reserves one card atomically.
    try {
      const result = await env.DB.prepare(
        "INSERT INTO orders(id,token_hash,product_id,product_name,amount_cents,status,created_at,expires_at) SELECT ?,?,id,name,price_cents,'pending',?,? FROM products WHERE id=? AND active=1 AND price_cents=?",
      )
        .bind(
          id,
          await sha(token),
          now,
          now + ORDER_TTL,
          productId,
          input.amountCents,
        )
        .run();
      if (!result.meta.changes)
        throw new HttpError(409, "商品已更新，请刷新后重试");
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(409, "库存不足，请选择其他商品");
    }
    return json({ order: { id, expiresAt: now + ORDER_TTL }, token }, 201);
  }
  const orderMatch = path.match(/^\/api\/orders\/([\w-]+)(?:\/(test-pay))?$/);
  if (orderMatch) {
    await expire(env);
    const order = await ownedOrder(request, env, orderMatch[1]);
    if (method === "GET" && !orderMatch[2]) {
      const result = publicOrder(order);
      if (order.status === "paid") {
        const card = await env.DB.prepare(
          "SELECT encrypted FROM cards WHERE order_id=? AND sold=1",
        )
          .bind(order.id)
          .first();
        if (!card) throw new HttpError(503, "发货记录异常，请联系管理员");
        result.card = await unseal(env, order.product_id, card.encrypted);
      }
      return json({ order: result });
    }
    if (method === "POST" && orderMatch[2] === "test-pay") {
      if (env.PAYMENTS_MODE !== "test")
        throw new HttpError(503, "测试支付已关闭");
      const payload = {
        orderId: order.id,
        amountCents: order.amount_cents,
        currency: order.currency,
        reference: "test_" + order.id.replaceAll("-", ""),
        timestamp: seconds(),
      };
      return json(
        await paymentNotification(
          env,
          payload,
          await hmac(
            required(env, "TEST_PAYMENT_SECRET"),
            JSON.stringify(payload),
          ),
        ),
      );
    }
  }
  if (path === "/api/admin/login" && method === "POST") {
    await limit(request, env, "login", 10, 900);
    const input = await body(request);
    if (
      !(await equal(text(input.password, 300), required(env, "ADMIN_PASSWORD")))
    )
      throw new HttpError(401, "管理密码不正确");
    const expiry = String(seconds() + 8 * 3600),
      signature = await hmac(
        required(env, "SESSION_SECRET"),
        "admin:" + expiry,
      );
    return json({ ok: true }, 200, {
      "Set-Cookie": `${COOKIE}=${expiry}.${signature}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=28800`,
    });
  }
  if (path.startsWith("/api/admin/")) {
    await admin(request, env);
    if (path === "/api/admin/logout" && method === "POST")
      return json({ ok: true }, 200, {
        "Set-Cookie": `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0`,
      });
    if (path === "/api/admin/session" && method === "GET")
      return json({ ok: true });
    if (path === "/api/admin/products" && method === "GET") {
      await expire(env);
      const { results } = await env.DB.prepare(
        "SELECT p.*,SUM(CASE WHEN c.id IS NOT NULL AND c.order_id IS NULL AND c.sold=0 THEN 1 ELSE 0 END) AS stock,SUM(CASE WHEN c.order_id IS NOT NULL AND c.sold=0 THEN 1 ELSE 0 END) AS reserved,SUM(CASE WHEN c.sold=1 THEN 1 ELSE 0 END) AS sold FROM products p LEFT JOIN cards c ON c.product_id=p.id GROUP BY p.id ORDER BY p.created_at DESC",
      ).all();
      return json({ products: results });
    }
    if (path === "/api/admin/products" && method === "POST") {
      const input = await body(request);
      const id = input.id ? text(input.id, 64) : crypto.randomUUID();
      if (
        !Number.isSafeInteger(input.priceCents) ||
        input.priceCents < 1 ||
        input.priceCents > 10000000 ||
        typeof input.active !== "boolean"
      )
        throw new HttpError(400, "价格或上架状态无效");
      const name = text(input.name, 100);
      const description =
        typeof input.description === "string" &&
        input.description.length <= 2000
          ? input.description.trim()
          : "";
      await env.DB.prepare(
        "INSERT INTO products(id,name,description,price_cents,active,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,price_cents=excluded.price_cents,active=excluded.active",
      )
        .bind(
          id,
          name,
          description,
          input.priceCents,
          Number(input.active),
          seconds(),
        )
        .run();
      return json({ id });
    }
    if (path === "/api/admin/cards" && method === "POST") {
      const input = await body(request);
      const productId = text(input.productId, 64);
      if (
        !(await env.DB.prepare("SELECT id FROM products WHERE id=?")
          .bind(productId)
          .first())
      )
        throw new HttpError(404, "商品不存在");
      if (
        !Array.isArray(input.cards) ||
        input.cards.length < 1 ||
        input.cards.length > 100
      )
        throw new HttpError(400, "每次导入 1–100 张卡密");
      const cards = input.cards.map((v) => text(v, 4096));
      if (cards.some((v) => !/^augenstern-[A-Za-z0-9_-]+$/.test(v)))
        throw new HttpError(400, "请输入完整的 FlowKey 卡密，每行一张");
      const statements = await Promise.all(
        cards.map(async (card) =>
          env.DB.prepare(
            "INSERT INTO cards(id,product_id,fingerprint,encrypted,created_at) VALUES(?,?,?,?,?)",
          ).bind(
            crypto.randomUUID(),
            productId,
            await sha(card),
            await seal(env, productId, card),
            seconds(),
          ),
        ),
      );
      try {
        await env.DB.batch(statements);
      } catch {
        throw new HttpError(409, "有重复卡密，整批未导入，请去重后重试");
      }
      return json({ imported: cards.length }, 201);
    }
    if (path === "/api/admin/orders" && method === "GET") {
      await expire(env);
      const { results } = await env.DB.prepare(
        "SELECT id,product_name,amount_cents,currency,status,created_at,expires_at,paid_at,payment_ref FROM orders ORDER BY created_at DESC,id DESC LIMIT 100",
      ).all();
      return json({ orders: results });
    }
  }
  throw new HttpError(404, "未找到该接口");
}
const securityHeaders = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};
export default {
  async fetch(request, env) {
    let response;
    try {
      const path = new URL(request.url).pathname;
      response = path.startsWith("/api/")
        ? await api(request, env)
        : await env.ASSETS.fetch(request);
    } catch (error) {
      response = json(
        {
          error:
            error instanceof HttpError
              ? error.message
              : "服务暂时不可用，请稍后重试",
        },
        error instanceof HttpError ? error.status : 503,
      );
    }
    const result = new Response(response.body, response);
    for (const [key, value] of Object.entries(securityHeaders))
      result.headers.set(key, value);
    if (!new URL(request.url).pathname.startsWith("/api/"))
      result.headers.set("Cache-Control", "no-cache");
    return result;
  },
  async scheduled(_event, env) {
    await expire(env);
    await env.DB.prepare("DELETE FROM rate_limits WHERE expires_at<?")
      .bind(seconds())
      .run();
  },
};
