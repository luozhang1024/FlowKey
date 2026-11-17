import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { SubscriptionPage } from "./SubscriptionPage";
import { PlatformGate } from "../shared/PlatformAuth";
import {
  configurePlatform,
  platform,
  PlatformApi,
  platformUrl,
} from "../shared/platformApi";

const plan = {
  id: "plan-1",
  name: "Plus",
  kind: "subscription",
  price_cents: 2900,
  duration_days: 30,
  credits: 1000,
  published: true,
  entitlements: { workspaces: 1, prompt_groups: 3, tools: ["codex"] },
};
const purchase = {
  id: "order-1",
  user_id: "user-1",
  status: "pending",
  channel: "manual",
  expires_at: 2000000000,
  snapshot: plan,
  checkout: {
    qr_url: "https://example.test/qr.png",
    instructions: "付款后告知管理员订单号",
    automatic: false,
  },
};

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  configurePlatform("http://127.0.0.1:8090");
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("平台订阅", () => {
  it("订阅信息加载失败时不在我的订阅内显示注册或登录表单", async () => {
    vi.mocked(fetch).mockRejectedValue(new Error("订阅服务暂不可用"));
    render(<SubscriptionPage />);
    expect(await screen.findByText("订阅信息暂未加载，请重试。")).toBeTruthy();
    expect(screen.queryByLabelText("邮箱")).toBeNull();
    expect(screen.queryByLabelText("密码（至少 12 位）")).toBeNull();
    expect(screen.queryByRole("button", { name: "注册账号" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "登录账号" })).toBeNull();
  });

  it("注册登录后创建订单，由查询到的服务端状态刷新权益", async () => {
    let signedIn = false;
    let paid = false;
    let created = false;
    const calls: { path: string; body: Record<string, unknown> }[] = [];
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      calls.push({ path, body });
      let value: unknown;
      if (path === "/auth/config")
        value = { local_auth: true, oidc: false, channels: ["manual"] };
      else if (path === "/auth/register" || path === "/auth/login") {
        signedIn = true;
        value = {
          access_token: "access",
          refresh_token: "refresh",
          expires_in: 900,
        };
      } else if (path === "/me") {
        if (!signedIn)
          return new Response(JSON.stringify({ detail: "请重新登录" }), {
            status: 401,
          });
        value = {
          id: "user-1",
          email: "user@example.test",
          role: "member",
          device_id: "device-1",
        };
      } else if (path === "/plans") value = [plan];
      else if (path === "/subscription")
        value = {
          subscription: paid
            ? {
                name: "Plus",
                plan_id: "plan-1",
                expires_at: 2000000000,
                entitlements: plan.entitlements,
              }
            : null,
          balance: paid ? 1000 : 0,
          usage: { workspaces: 0 },
        };
      else if (path === "/orders" && init?.method === "POST") {
        created = true;
        value = purchase;
      } else if (path === "/orders")
        value = created
          ? [{ ...purchase, status: paid ? "paid" : "pending" }]
          : [];
      else if (path === "/orders/order-1")
        value = { ...purchase, status: paid ? "paid" : "pending" };
      else value = [];
      return new Response(JSON.stringify(value), { status: 200 });
    });
    render(
      <PlatformGate>
        <SubscriptionPage />
      </PlatformGate>,
    );
    expect(screen.queryByRole("heading", { name: "我的订阅" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "注册账号" }));
    fireEvent.change(screen.getByLabelText("邮箱"), {
      target: { value: "user@example.test" },
    });
    fireEvent.change(screen.getByLabelText("密码（至少 12 位）"), {
      target: { value: "test-password-1234" },
    });
    fireEvent.change(screen.getByLabelText("确认密码"), {
      target: { value: "test-password-1234" },
    });
    fireEvent.click(screen.getByRole("button", { name: "注册账号" }));
    expect(
      await screen.findByText("注册成功，请使用刚注册的账号登录。"),
    ).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "我的订阅" })).toBeNull();
    fireEvent.change(screen.getByLabelText("密码（至少 12 位）"), {
      target: { value: "test-password-1234" },
    });
    fireEvent.click(screen.getByRole("button", { name: "登录并进入工作台" }));
    expect(await screen.findByText("user@example.test")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "订阅 Plus" }));
    expect(await screen.findByAltText("收款二维码")).toBeTruthy();
    const creation = calls.find((c) => c.path === "/orders" && c.body.plan_id);
    expect(Object.keys(creation!.body).sort()).toEqual([
      "channel",
      "idempotency_key",
      "intent",
      "manual_method",
      "plan_id",
    ]);
    expect(screen.getByText("付款后告知管理员订单号")).toBeTruthy();
    paid = true;
    fireEvent.click(screen.getByRole("button", { name: "查询订单状态" }));
    await waitFor(() => expect(screen.getByText("1,000")).toBeTruthy());
    expect(
      (screen.getByRole("button", { name: "订阅 Plus" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(screen.getByText("已订阅", { exact: true })).toBeTruthy();
    const confirmation = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "续费当前套餐" }));
    await waitFor(() => expect(confirmation).toHaveBeenCalled());
    expect(
      calls.filter((call) => call.path === "/orders" && call.body.plan_id),
    ).toHaveLength(1);
    expect(screen.getByText(/平台积分暂不可用于模型调用/)).toBeTruthy();
    expect(window.localStorage.getItem("edge-platform-url")).toBe(
      "http://127.0.0.1:8090",
    );
    expect(JSON.stringify(window.localStorage)).not.toContain("refresh_token");
  });

  it("拒绝不安全的平台地址，同时允许本机联调", () => {
    expect(platformUrl("http://127.0.0.1:8090/")).toBe("http://127.0.0.1:8090");
    expect(platformUrl("https://platform.example.test/api/")).toBe(
      "https://platform.example.test/api",
    );
    for (const value of [
      "http://platform.example.test",
      "https://user:secret@example.test",
      "javascript:alert(1)",
      "https://example.test?secret=x",
    ]) {
      expect(() => platformUrl(value)).toThrow();
    }
  });

  it("多个并发请求遇到过期令牌时只刷新一次", async () => {
    const client = new PlatformApi("https://example.test");
    client.setTokens({
      access_token: "old",
      refresh_token: "refresh",
      expires_in: 900,
    });
    let refreshCount = 0;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(url).endsWith("/auth/refresh")) {
        refreshCount++;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return new Response(
          JSON.stringify({
            access_token: "new",
            refresh_token: "rotated",
            expires_in: 900,
          }),
        );
      }
      const fresh =
        (init!.headers as Record<string, string>).Authorization ===
        "Bearer new";
      return new Response(
        JSON.stringify(fresh ? { ok: true } : { detail: "expired" }),
        { status: fresh ? 200 : 401 },
      );
    });
    expect(
      await Promise.all([
        client.request("/me"),
        client.request("/orders"),
        client.request("/ledger"),
      ]),
    ).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(refreshCount).toBe(1);
  });

  it("切换平台会清除旧平台的访问凭据", async () => {
    platform.setTokens({
      access_token: "private-access",
      refresh_token: "private-refresh",
      expires_in: 900,
    });
    configurePlatform("https://second.example.test");
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({})));
    await platform.request("/me");
    expect(vi.mocked(fetch).mock.calls[0][1]?.headers).not.toHaveProperty(
      "Authorization",
    );
  });

  it("迟到的旧令牌响应复用已经刷新的令牌", async () => {
    const client = new PlatformApi("https://example.test");
    client.setTokens({
      access_token: "old",
      refresh_token: "refresh",
      expires_in: 900,
    });
    let refreshCount = 0;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(url).endsWith("/auth/refresh")) {
        refreshCount++;
        return new Response(
          JSON.stringify({
            access_token: "new",
            refresh_token: "rotated",
            expires_in: 900,
          }),
        );
      }
      const fresh =
        (init!.headers as Record<string, string>).Authorization ===
        "Bearer new";
      if (!fresh && String(url).endsWith("/orders"))
        await new Promise((resolve) => setTimeout(resolve, 30));
      return new Response(
        JSON.stringify(fresh ? { ok: true } : { detail: "expired" }),
        { status: fresh ? 200 : 401 },
      );
    });
    await Promise.all([client.request("/me"), client.request("/orders")]);
    expect(refreshCount).toBe(1);
  });

  it("刷新中的用户退出不会被迟到的刷新响应重新登录", async () => {
    const client = new PlatformApi("https://example.test");
    client.setTokens({
      access_token: "old",
      refresh_token: "refresh",
      expires_in: 900,
    });
    let release: () => void = () => {};
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (String(url).endsWith("/auth/refresh")) {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return new Response(
          JSON.stringify({
            access_token: "new",
            refresh_token: "rotated",
            expires_in: 900,
          }),
        );
      }
      return new Response(JSON.stringify({ detail: "expired" }), {
        status: 401,
      });
    });
    const pending = client.request("/me").catch(() => {});
    await waitFor(() =>
      expect(
        vi
          .mocked(fetch)
          .mock.calls.some(([url]) => String(url).endsWith("/auth/refresh")),
      ).toBe(true),
    );
    client.setTokens(null);
    release();
    await pending;
    const retry = vi.mocked(fetch).mock.calls.at(-1)![1]!.headers;
    expect(retry).not.toHaveProperty("Authorization");
  });
});
