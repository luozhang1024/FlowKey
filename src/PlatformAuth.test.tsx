import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { PlatformGate } from "./PlatformAuth";
import { configurePlatform, platform } from "./platformApi";

beforeEach(() => {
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

describe("启动账号入口", () => {
  it("管理入口只提供登录，不提供普通账号注册", async () => {
    render(
      <PlatformGate adminOnly>
        <p>管理后台内容</p>
      </PlatformGate>,
    );
    expect(
      screen.getByRole("heading", { name: "Edge Switch 管理后台" }),
    ).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "注册账号" })).toBeNull();
    expect(screen.getByRole("tab", { name: "登录账号" })).toBeTruthy();
    expect(screen.queryByLabelText("确认密码")).toBeNull();
    expect(await screen.findByRole("alert")).toBeTruthy();
  });
  it("服务离线也显示注册登录表单，未登录不挂载工作台", async () => {
    const mounted = vi.fn();
    function Workspace() {
      mounted();
      return <p>工作台已加载</p>;
    }
    render(
      <PlatformGate>
        <Workspace />
      </PlatformGate>,
    );
    expect(screen.getByRole("heading", { name: "创建你的账号" })).toBeTruthy();
    expect(screen.getByLabelText("邮箱")).toBeTruthy();
    expect(screen.getByLabelText("确认密码")).toBeTruthy();
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "无法连接账号服务，请检查网络或平台地址后重试。",
    );
    fireEvent.click(screen.getByRole("tab", { name: "登录账号" }));
    expect(
      screen.getByRole("button", { name: "登录并进入工作台" }),
    ).toBeTruthy();
    expect(mounted).not.toHaveBeenCalled();
  });

  it("退出账号或凭据失效时卸载工作台并返回账号入口", async () => {
    platform.setTokens({
      access_token: "valid",
      refresh_token: "refresh",
      expires_in: 900,
    });
    render(
      <PlatformGate>
        <p>工作台已加载</p>
      </PlatformGate>,
    );
    expect(screen.getByText("工作台已加载")).toBeTruthy();
    await act(async () => platform.setTokens(null));
    expect(screen.queryByText("工作台已加载")).toBeNull();
    expect(screen.getByRole("heading", { name: "创建你的账号" })).toBeTruthy();
  });

  it("密码确认不一致时不创建账号", async () => {
    render(
      <PlatformGate>
        <p>工作台</p>
      </PlatformGate>,
    );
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
});
