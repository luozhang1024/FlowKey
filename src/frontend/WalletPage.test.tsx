import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { WalletPage } from "./WalletPage";
const mock = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../shared/platformApi", () => ({
  platform: { request: mock.request },
  paymentQrUrl: (v: string) => v,
}));
afterEach(cleanup);
beforeEach(() => {
  mock.request.mockReset();
  mock.request.mockImplementation(async (path: string) => {
    if (path === "/wallet")
      return {
        available_micros: 12345678,
        balance_micros: 12345678,
        held_micros: 0,
        spent: 250000,
        requests: 4,
        input_tokens: 200,
        output_tokens: 50,
        cached_tokens: 0,
      };
    if (path === "/me") return { email: "member@example.test" };
    if (path === "/wallet/recharge")
      return {
        id: "order-1",
        status: "pending",
        expires_at: 2000000000,
        created_at: 100,
        snapshot: { name: "余额充值", kind: "wallet", price_cents: 1234 },
        checkout: {
          qr_url: "https://example.test/qr",
          instructions: "核对到账",
          method: "alipay",
        },
      };
    return [];
  });
});
describe("余额充值", () => {
  it("展示服务器余额，自定义充值按分创建订单且不销售套餐", async () => {
    render(<WalletPage />);
    await screen.findByText("¥12.3457");
    expect(screen.queryByText("Plus")).toBeNull();
    fireEvent.change(screen.getByLabelText("自定义金额（元）"), {
      target: { value: "12.34" },
    });
    fireEvent.click(screen.getByRole("button", { name: "立即充值" }));
    await screen.findByRole("dialog", { name: "充值订单" });
    expect(mock.request).toHaveBeenCalledWith("/wallet/recharge", "POST", {
      amount_cents: 1234,
      method: "alipay",
      idempotency_key: expect.any(String),
    });
    expect(screen.getByText(/当前为收款码人工核对/)).toBeTruthy();
  });
  it("拒绝负数、超精度和超出范围金额", async () => {
    render(<WalletPage />);
    await screen.findByText("¥12.3457");
    for (const value of ["-1", "0", "1.001", "100001", "NaN"]) {
      fireEvent.change(screen.getByLabelText("自定义金额（元）"), {
        target: { value },
      });
      expect(
        (screen.getByRole("button", { name: "立即充值" }) as HTMLButtonElement)
          .disabled,
      ).toBe(true);
    }
  });
  it("余额请求失败显示错误，账单独立展示", async () => {
    mock.request.mockImplementation(async (path: string) => {
      if (path === "/wallet") throw new Error("余额服务不可用");
      return [];
    });
    render(<WalletPage />);
    await screen.findByRole("alert");
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("余额服务不可用"),
    );
    fireEvent.click(screen.getByRole("tab", { name: "用量账单" }));
    expect(screen.getByText("服务器用量账单")).toBeTruthy();
  });
});
