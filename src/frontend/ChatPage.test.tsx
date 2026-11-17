import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { ChatPage } from "./ChatPage";
import { emptyProfile } from "../shared/types";
const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  request: vi.fn(),
  auth: vi.fn(),
  open: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mocks.open }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.invoke,
  Channel: class {
    onmessage = (_: unknown) => {};
  },
}));
vi.mock("../shared/platformApi", () => ({
  platform: { request: mocks.request, nativeAuthorization: mocks.auth },
  paymentQrUrl: (v: string) => v,
}));
afterEach(() => {
  cleanup();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});
beforeEach(() => {
  vi.clearAllMocks();
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  mocks.auth.mockResolvedValue({
    baseUrl: "https://platform.example.test",
    accessToken: "fixture",
    clientId: "test",
  });
  mocks.request.mockImplementation(async (path: string) =>
    path === "/models"
      ? [
          {
            id: "route1",
            tool: "codex",
            name: "Code model",
            model: "test-model",
            input_rate: 10000000,
            output_rate: 20000000,
            max_output: 4096,
          },
        ]
      : { available_micros: 10000000 },
  );
  mocks.invoke.mockImplementation(
    async (name: string, args: Record<string, unknown>) => {
      if (name === "prepare_chat_tools")
        return { codex: "已安装", claude: "已安装" };
      if (name === "chat_turn") {
        const channel = args.onEvent as { onmessage: (v: unknown) => void };
        channel.onmessage({ kind: "delta", text: "CLI 回复" });
      }
    },
  );
});
const profile = {
  ...emptyProfile(),
  kind: "local" as const,
  project: "C:\\Project",
};
it("Codex 通过受管 IPC 显示回复，并携带平台授权与上下文", async () => {
  render(<ChatPage profile={profile} onWallet={() => {}} />);
  await screen.findByRole("button", { name: "选择工具和模型" });
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "选择工具和模型" }).textContent,
    ).toContain("Code model"),
  );
  fireEvent.change(screen.getByLabelText("发送消息"), {
    target: { value: "分析当前工程" },
  });
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  await screen.findByText("CLI 回复");
  expect(mocks.invoke).toHaveBeenCalledWith(
    "chat_turn",
    expect.objectContaining({
      profileId: profile.id,
      projectDir: "C:\\Project",
      routeId: "route1",
      platformAuth: expect.objectContaining({ accessToken: "fixture" }),
      messages: [{ role: "user", content: "分析当前工程" }],
    }),
  );
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: /新对话/ }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
});
it("选择工作空间文件夹后，将该目录交给 CLI 而不修改环境配置", async () => {
  mocks.open.mockResolvedValue("D:\\Workspace\\Demo");
  render(<ChatPage profile={profile} onWallet={() => {}} />);
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "选择工具和模型" }).textContent,
    ).toContain("Code model"),
  );
  fireEvent.click(screen.getByRole("button", { name: "选择工作空间文件夹" }));
  await screen.findByText(/Demo/);
  expect(mocks.open).toHaveBeenCalledWith(
    expect.objectContaining({ directory: true, multiple: false }),
  );
  fireEvent.change(screen.getByLabelText("发送消息"), {
    target: { value: "分析项目" },
  });
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith(
      "chat_turn",
      expect.objectContaining({
        projectDir: "D:\\Workspace\\Demo",
        profileId: profile.id,
      }),
    ),
  );
  expect(profile.project).toBe("C:\\Project");
});
it("悬停打开版本子菜单，未选择版本前不改变当前模型", async () => {
  render(<ChatPage profile={profile} onWallet={() => {}} />);
  await screen.findByRole("button", { name: "选择工具和模型" });
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "选择工具和模型" }).textContent,
    ).toContain("Code model"),
  );
  fireEvent.click(screen.getByRole("button", { name: "选择工具和模型" }));
  fireEvent.mouseEnter(screen.getByRole("menuitem", { name: /DeepSeek/ }));
  expect(screen.getByText("暂无可用模型")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("发送消息"), {
    target: { value: "你好" },
  });
  expect(
    (
      screen.getByRole("button", {
        name: "发送",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(false);
});
it("服务器拒绝余额时显示错误且不自动重试", async () => {
  mocks.invoke.mockImplementation(async (name: string) => {
    if (name === "chat_turn") throw new Error("余额不足，请充值");
    return {};
  });
  render(<ChatPage profile={profile} onWallet={() => {}} />);
  await screen.findByRole("button", { name: "选择工具和模型" });
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "选择工具和模型" }).textContent,
    ).toContain("Code model"),
  );
  fireEvent.change(screen.getByLabelText("发送消息"), {
    target: { value: "你好" },
  });
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  await screen.findByText("余额不足，请充值");
  expect(
    mocks.invoke.mock.calls.filter(([name]) => name === "chat_turn"),
  ).toHaveLength(1);
});
