import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { harness, secrets } from "./harness.mjs";
const signed = (payload) =>
  createHmac("sha256", secrets.TEST_PAYMENT_SECRET)
    .update(JSON.stringify(payload))
    .digest("hex");
const payment = (orderId, reference = "test_reference_123456") => ({
  orderId,
  reference,
  amountCents: 2990,
  currency: "CNY",
  timestamp: Math.floor(Date.now() / 1000),
});
test("authentication, origin isolation, encrypted inventory and atomic duplicate import", async () => {
  const h = await harness();
  try {
    assert.equal((await h.request("/api/admin/products")).status, 401);
    assert.equal(
      (
        await h.request("/api/admin/login", {
          method: "POST",
          data: { password: secrets.ADMIN_PASSWORD },
          headers: { Origin: "https://evil.example" },
        })
      ).status,
      403,
    );
    const login = await h.login();
    assert.equal(login.status, 200);
    assert.match(
      login.headers.get("set-cookie"),
      /Secure; HttpOnly; SameSite=Strict/,
    );
    const { id, cards } = await h.product(1);
    const stored = await h.db.prepare("SELECT encrypted FROM cards").first();
    assert.ok(!stored.encrypted.includes(cards[0]));
    const result = await h.request("/api/admin/cards", {
      authenticated: true,
      method: "POST",
      data: { productId: id, cards: ["augenstern-unique-test", cards[0]] },
    });
    assert.equal(result.status, 409);
    assert.equal(
      (await h.db.prepare("SELECT COUNT(*) n FROM cards").first()).n,
      1,
    );
    const summary = await h.request("/api/admin/products", {
      authenticated: true,
    });
    assert.ok(!JSON.stringify(summary).includes(cards[0]));
    const cookie = h.getCookie();
    const forged = await h.request("/api/admin/products", {
      headers: { Cookie: cookie.slice(0, -1) + "X" },
    });
    assert.equal(forged.status, 401);
  } finally {
    await h.close();
  }
});
test("two simultaneous customers cannot reserve or receive the same card", async () => {
  const h = await harness();
  try {
    await h.login();
    const { id, cards } = await h.product(1);
    const results = await Promise.all([h.order(id), h.order(id)]);
    assert.deepEqual(results.map((v) => v.status).sort(), [201, 409]);
    const created = results.find((v) => v.status === 201).data;
    const headers = { "X-Order-Token": created.token };
    const before = await h.request("/api/orders/" + created.order.id, {
      headers,
    });
    assert.equal(before.data.order.card, undefined);
    assert.equal(
      (await h.request("/api/orders/" + created.order.id)).status,
      404,
    );
    const pay = () =>
      h.request(`/api/orders/${created.order.id}/test-pay`, {
        method: "POST",
        headers,
        data: {},
      });
    assert.equal((await pay()).status, 200);
    assert.equal((await pay()).status, 200);
    const delivered = await h.request("/api/orders/" + created.order.id, {
      headers,
    });
    assert.equal(delivered.data.order.card, cards[0]);
    assert.equal(
      (await h.db.prepare("SELECT COUNT(*) n FROM cards WHERE sold=1").first())
        .n,
      1,
    );
    assert.equal(
      (await h.db.prepare("SELECT COUNT(*) n FROM orders").first()).n,
      1,
    );
  } finally {
    await h.close();
  }
});
test("signed callbacks require exact amount, currency, freshness, reference uniqueness and are idempotent", async () => {
  const h = await harness();
  try {
    await h.login();
    const { id } = await h.product(2);
    const a = (await h.order(id)).data;
    const b = (await h.order(id)).data;
    const notify = (payload, signature = signed(payload)) =>
      h.request("/api/payments/test/notify", {
        method: "POST",
        data: payload,
        headers: { "X-Payment-Signature": signature },
      });
    assert.equal((await notify(payment(a.order.id), "bad")).status, 403);
    assert.equal(
      (await notify({ ...payment(a.order.id), amountCents: 1 })).status,
      400,
    );
    assert.equal(
      (await notify({ ...payment(a.order.id), currency: "USD" })).status,
      400,
    );
    assert.equal(
      (await notify({ ...payment(a.order.id), timestamp: 0 })).status,
      400,
    );
    const good = payment(a.order.id);
    assert.equal((await notify(good)).status, 200);
    assert.equal((await notify(good)).status, 200);
    assert.equal((await notify(payment(b.order.id))).status, 409);
    assert.equal(
      (await notify(payment(a.order.id, "different_reference_1234"))).status,
      409,
    );
    assert.equal(
      (await h.db.prepare("SELECT COUNT(*) n FROM cards WHERE sold=1").first())
        .n,
      1,
    );
  } finally {
    await h.close();
  }
});
test("expired reservations release inventory and late payment cannot steal a later order", async () => {
  const h = await harness();
  try {
    await h.login();
    const { id } = await h.product(1);
    const a = (await h.order(id)).data;
    await h.db
      .prepare("UPDATE orders SET expires_at=0 WHERE id=?")
      .bind(a.order.id)
      .run();
    const b = await h.order(id);
    assert.equal(b.status, 201);
    assert.equal(
      (
        await h.request(`/api/orders/${a.order.id}/test-pay`, {
          method: "POST",
          headers: { "X-Order-Token": a.token },
          data: {},
        })
      ).status,
      409,
    );
    assert.equal(
      (await h.db.prepare("SELECT order_id FROM cards").first()).order_id,
      b.data.order.id,
    );
  } finally {
    await h.close();
  }
});
test("price changes reject stale checkout and existing orders retain their price snapshot", async () => {
  const h = await harness();
  try {
    await h.login();
    const { id } = await h.product(2);
    const a = (await h.order(id)).data;
    await h.request("/api/admin/products", {
      method: "POST",
      authenticated: true,
      data: {
        id,
        name: "新名字",
        priceCents: 5990,
        description: "",
        active: true,
      },
    });
    assert.equal((await h.order(id)).status, 409);
    const order = await h.request("/api/orders/" + a.order.id, {
      headers: { "X-Order-Token": a.token },
    });
    assert.equal(order.data.order.amountCents, 2990);
    assert.equal(order.data.order.productName, "FlowKey 测试卡");
  } finally {
    await h.close();
  }
});
test("disabled payment mode blocks both checkout and simulated payment; rate limit caps reservations", async () => {
  const disabled = await harness({ bindings: { PAYMENTS_MODE: "disabled" } });
  try {
    await disabled.login();
    const { id } = await disabled.product(1);
    assert.equal((await disabled.order(id)).status, 503);
    const p = payment("none");
    assert.equal(
      (
        await disabled.request("/api/payments/test/notify", {
          method: "POST",
          data: p,
          headers: { "X-Payment-Signature": signed(p) },
        })
      ).status,
      503,
    );
  } finally {
    await disabled.close();
  }
  const h = await harness();
  try {
    await h.login();
    const { id } = await h.product(20);
    for (let i = 0; i < 15; i++) assert.equal((await h.order(id)).status, 201);
    assert.equal((await h.order(id)).status, 429);
  } finally {
    await h.close();
  }
});
