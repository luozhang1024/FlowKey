import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { PlatformGate } from "./PlatformAuth";
import { configurePlatform, platform } from "./platformApi";
const memory = vi.hoisted(() => ({
  read: vi.fn(),
  save: vi.fn(),
  forget: vi.fn(),
}));
vi.mock("./loginMemory", () => ({
  readLoginMemory: memory.read,
  saveLoginMemory: memory.save,
  forgetLoginMemory: memory.forget,
}));
beforeEach(() => {
  vi.clearAllMocks();
  memory.read.mockResolvedValue({ email: "", password: "", remember: false });
  memory.save.mockResolvedValue(undefined);
  configurePlatform("http://127.0.0.1:8090");
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const gate = (adminOnly = false) =>
  render(
    <PlatformGate adminOnly={adminOnly}>
      <p>工作台内容</p>
    </PlatformGate>,
  );

describe("登录入口", () => {
  it("前后台默认登录，左侧只保留名言，点击后才显示注册", async () => {
    gate(true);
    expect(screen.getByRole("heading", { name: "欢迎回来" })).toBeTruthy();
    expect(screen.getByText("千里之行，始于足下。")).toBeTruthy();
    expect(
      document.querySelector(".platform-auth-intro")?.children,
    ).toHaveLength(1);
    expect(screen.queryByLabelText("确认密码")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "注册账号" }));
    expect(screen.getByLabelText("确认密码")).toBeTruthy();
    expect(
      screen.getByText("注册创建普通账号，管理员权限需由平台管理员分配。"),
    ).toBeTruthy();
    expect(screen.queryByText("工作台内容")).toBeNull();
    expect(await screen.findByRole("alert")).toBeTruthy();
  });
  it("退出或凭据失效后返回登录", async () => {
    platform.setTokens({
      access_token: "valid",
      refresh_token: "refresh",
      expires_in: 900,
    });
    gate();
    expect(screen.getByText("工作台内容")).toBeTruthy();
    await act(async () => platform.setTokens(null));
    expect(screen.queryByText("工作台内容")).toBeNull();
    expect(screen.getByRole("heading", { name: "欢迎回来" })).toBeTruthy();
  });
  it("注册密码确认不一致时不创建账号", async () => {
    gate();
    fireEvent.click(screen.getByRole("button", { name: "注册账号" }));
    fireEvent.change(screen.getByLabelText("邮箱"), {
      target: { value: "friend@example.test" },
    });
    fireEvent.change(screen.getByLabelText("密码（至少 12 位）"), {
      target: { value: "password-123456" },
    });
    fireEvent.change(screen.getByLabelText("确认密码"), {
      target: { value: "different-123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "注册账号" }));
    expect(await screen.findByText("两次输入的密码不一致。")).toBeTruthy();
    expect(
      vi
        .mocked(fetch)
        .mock.calls.every(([url]) => !String(url).endsWith("/auth/register")),
    ).toBe(true);
  });
  it("恢复已记住的账号密码，取消勾选立即清除记忆", async () => {
    memory.read.mockResolvedValue({
      email: "saved@example.test",
      password: "saved-password-1234",
      remember: true,
    });
    gate();
    await waitFor(() =>
      expect(screen.getByLabelText("邮箱")).toHaveProperty(
        "value",
        "saved@example.test",
      ),
    );
    expect(screen.getByLabelText("密码（至少 12 位）")).toHaveProperty(
      "value",
      "saved-password-1234",
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "记住账号和密码" }));
    expect(memory.forget).toHaveBeenCalledWith(platform.baseUrl, false);
  });
  it("普通用户不能进入后台，拒绝后不保存密码", async () => {
    vi.mocked(fetch).mockImplementation(
      async (url) =>
        new Response(
          JSON.stringify(
            String(url).endsWith("/auth/config")
              ? { local_auth: true }
              : String(url).endsWith("/auth/login")
                ? {
                    access_token: "valid",
                    refresh_token: "refresh",
                    expires_in: 900,
                  }
                : String(url).endsWith("/me")
                  ? { role: "member" }
                  : { ok: true },
          ),
        ),
    );
    gate(true);
    fireEvent.change(screen.getByLabelText("邮箱"), {
      target: { value: "member@example.test" },
    });
    fireEvent.change(screen.getByLabelText("密码（至少 12 位）"), {
      target: { value: "password-123456" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "记住账号和密码" }));
    fireEvent.click(screen.getByRole("button", { name: "登录并进入工作台" }));
    expect(
      await screen.findByText("此账号没有管理员权限，请使用管理员账号登录。"),
    ).toBeTruthy();
    expect(memory.save).not.toHaveBeenCalled();
    expect(screen.queryByText("工作台内容")).toBeNull();
  });
});
