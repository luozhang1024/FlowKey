import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
export const secrets = {
  ADMIN_PASSWORD: "local-test-admin-password",
  SESSION_SECRET: "local-test-session-" + "s".repeat(40),
  INVENTORY_KEY: "12".repeat(32),
  TEST_PAYMENT_SECRET: "local-test-payment-" + "p".repeat(40),
  PAYMENTS_MODE: "test",
  SHOP_NAME: "FlowKey 测试商店",
};
export async function harness(options = {}) {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      name: "store",
      modules: true,
      scriptPath: fileURLToPath(new URL("../src/worker.mjs", import.meta.url)),
      compatibilityDate: "2026-08-06",
      d1Databases: ["DB"],
      bindings: { ...secrets, ...options.bindings },
      assets: {
        directory: fileURLToPath(new URL("../public", import.meta.url)),
        binding: "ASSETS",
        routerConfig: {
          invoke_user_worker_ahead_of_assets: true,
          has_user_worker: true,
        },
      },
      ...options.runtime,
    }),
  );
  const db = await mf.getD1Database("DB");
  const sql = await readFile(
    new URL("../migrations/0001_store.sql", import.meta.url),
    "utf8",
  );
  // D1 exec accepts SQL batches; preserve multi-line trigger bodies.
  await db.exec(sql.replaceAll(/\r?\n/g, " "));
  let cookie = "";
  const request = async (
    path,
    { method = "GET", data, headers = {}, authenticated = false } = {},
  ) => {
    const response = await mf.dispatchFetch("https://store.example" + path, {
      method,
      headers: {
        Origin: "https://store.example",
        "Content-Type": "application/json",
        ...(authenticated ? { Cookie: cookie } : {}),
        ...headers,
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    if (response.headers.get("set-cookie"))
      cookie = response.headers.get("set-cookie").split(";")[0];
    const raw = await response.text();
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw Error(raw);
    }
    return { status: response.status, data: parsed, headers: response.headers };
  };
  const login = () =>
    request("/api/admin/login", {
      method: "POST",
      data: { password: secrets.ADMIN_PASSWORD },
    });
  const product = async (count = 1) => {
    const created = await request("/api/admin/products", {
      authenticated: true,
      method: "POST",
      data: {
        name: "FlowKey 测试卡",
        description: "仅测试用",
        priceCents: 2990,
        active: true,
      },
    });
    const id = created.data.id;
    const cards = Array.from(
      { length: count },
      (_, i) => `augenstern-fixture-${crypto.randomUUID()}-${i}`,
    );
    if (count)
      await request("/api/admin/cards", {
        authenticated: true,
        method: "POST",
        data: { productId: id, cards },
      });
    return { id, cards };
  };
  const order = async (id) =>
    request("/api/orders", {
      method: "POST",
      data: { productId: id, amountCents: 2990 },
    });
  return {
    mf,
    db,
    request,
    login,
    product,
    order,
    getCookie: () => cookie,
    close: () => mf.dispose(),
  };
}
