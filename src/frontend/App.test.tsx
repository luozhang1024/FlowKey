import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { App } from "./App";
import { version } from "../../package.json";
import { defaultPreferences, emptyProfile, Snapshot } from "../shared/types";
import { setLanguage } from "../shared/i18n";
const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  confirm: vi.fn(),
  open: vi.fn(),
  events: {} as Record<string, (e: { payload: unknown }) => void>,
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(
    async (name: string, listener: (e: { payload: unknown }) => void) => {
      mocks.events[name] = listener;
      return () => {};
    },
  ),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  confirm: mocks.confirm,
  open: mocks.open,
}));
let data: Snapshot;
beforeEach(() => {
  setLanguage("zh");
  vi.clearAllMocks();
  const p = {
    ...emptyProfile(),
    host: "board.local",
    name: "测试板卡",
    model: "test-model",
    active_api: "b".repeat(32),
  };
  data = {
    profiles: [p],
    selected_profile: p.id,
    services: {
      [p.id]: [
        {
          id: p.active_api,
          name: "测试 API",
          base_url: p.base_url,
          model: p.model,
          protocol: "responses",
        },
      ],
    },
    official: {},
    saved_keys: [],
    tasks: [],
    version,
  };
  mocks.invoke.mockImplementation(async (name: string) =>
    name === "snapshot"
      ? structuredClone(data)
      : name === "connection_status"
        ? {}
        : null,
  );
  mocks.confirm.mockResolvedValue(true);
  mocks.open.mockResolvedValue(null);
});
afterEach(cleanup);
async function models() {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "打开导航" }));
  fireEvent.click(await screen.findByText("模型服务", { selector: "button" }));
}
async function refreshSnapshot() {
  await act(async () => {
    mocks.events["task-finished"]({ payload: {} });
  });
}
describe("桌面工作流", () => {
  it("快速启动拖动排序持久化，隐藏工具的顺序也保留", async () => {
    data.preferences = {
      ...defaultPreferences,
      home_tools: ["codex", "claude"],
    };
    const original = mocks.invoke.getMockImplementation()!;
    mocks.invoke.mockImplementation(async (name, args) => {
      if (name === "reorder_items") {
        data.list_order = { quick_launch: args.ids };
        return null;
      }
      return original(name, args);
    });
    render(<App />);
    const codex = await screen.findByRole("button", { name: "打开 Codex" });
    const claude = screen.getByRole("button", { name: "打开 Claude Code" });
    const transfer = { setData: vi.fn(), effectAllowed: "" };
    fireEvent.dragStart(claude, { dataTransfer: transfer });
    fireEvent.drop(codex, { dataTransfer: transfer });
    await waitFor(() =>
      expect(
        document
          .querySelector(".launch-tracks button")
          ?.getAttribute("aria-label"),
      ).toBe("打开 Claude Code"),
    );
    expect(data.list_order?.quick_launch).toHaveLength(7);
    expect(data.list_order?.quick_launch).toContain("harness");
    await refreshSnapshot();
    expect(
      document
        .querySelector(".launch-tracks button")
        ?.getAttribute("aria-label"),
    ).toBe("打开 Claude Code");
  });
  it("本机 Windows 环境无需 SSH，保留内置环境并提供本机编辑入口", async () => {
    data.profiles[0] = {
      ...data.profiles[0],
      kind: "local",
      name: "本机 Windows",
      project: "C:\\Users\\Developer",
    };
    render(<App />);
    expect(
      await screen.findByRole("button", { name: "打开 本机终端" }),
    ).toBeTruthy();
    expect(screen.queryByText("SSH 终端按需连接")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "配置工作环境" }));
    expect(screen.queryByRole("button", { name: "配置 SSH 登录" })).toBeNull();
    expect(
      (screen.getByRole("button", { name: "删除" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "编辑" }));
    expect(screen.getByLabelText("工程绝对路径")).toBeTruthy();
    expect(screen.queryByLabelText("主机地址")).toBeNull();
  });
  it("通用设置保存窗口行为，界面语言即时切换并保留环境名称", async () => {
    const original = mocks.invoke.getMockImplementation()!;
    mocks.invoke.mockImplementation(async (name, args) => {
      if (name === "save_preferences") {
        data.preferences = structuredClone(args.preferences);
        return null;
      }
      if (name === "autostart_status") return false;
      return original(name, args);
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "设置" }));
    const autostart = screen.getByRole("switch", { name: "开机自启" });
    expect((autostart as HTMLInputElement).checked).toBe(false);
    fireEvent.click(autostart);
    await waitFor(() => expect(data.preferences?.autostart).toBe(true));
    fireEvent.click(screen.getByRole("switch", { name: "关闭时最小化到托盘" }));
    await waitFor(() => expect(data.preferences?.close_to_tray).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "English" }));
    expect(await screen.findByRole("tab", { name: "General" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Start at login" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Logs" })).toBeTruthy();
    expect(document.documentElement.lang).toBe("en");
    await waitFor(() => expect(data.preferences?.language).toBe("en"));
    fireEvent.click(screen.getByRole("button", { name: "← Back to studio" }));
    expect(
      screen.getByRole("button", { name: "Configure workspace" }),
    ).toBeTruthy();
    expect(screen.getByText("测试板卡", { selector: "h3" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("button", { name: "中文" }));
    expect(await screen.findByRole("tab", { name: "通用" })).toBeTruthy();
  });
  it("保存语言失败时回滚语言和选中状态", async () => {
    const original = mocks.invoke.getMockImplementation()!;
    mocks.invoke.mockImplementation(async (name, args) => {
      if (name === "save_preferences") throw new Error("磁盘不可写");
      return original(name, args);
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "设置" }));
    fireEvent.click(screen.getByRole("button", { name: "English" }));
    expect(
      await screen.findByRole("dialog", { name: "操作未完成" }),
    ).toBeTruthy();
    expect(document.documentElement.lang).toBe("zh-CN");
  });
  it("检查设备直接打开进度弹窗，任务结束后显示结果", async () => {
    const original = mocks.invoke.getMockImplementation()!;
    mocks.invoke.mockImplementation(async (name, args) => {
      if (name === "start_task") {
        const task = {
          id: "diagnose-task",
          profile_id: data.selected_profile,
          label: "检查设备",
          state: "运行中",
          message: "正在连接板卡",
          result: null,
          started_at: 1,
        };
        data.tasks.push(task);
        return structuredClone(task);
      }
      return original(name, args);
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "检查设备" }));
    const progress = await screen.findByRole("dialog", { name: "检查设备" });
    expect(
      await within(progress).findByText("运行中 · 正在连接板卡"),
    ).toBeTruthy();
    expect(
      within(progress).getByRole("progressbar").hasAttribute("value"),
    ).toBe(false);
    await act(async () => {
      mocks.events["task-progress"]({
        payload: { id: "diagnose-task", message: "正在准备依赖" },
      });
    });
    expect(within(progress).getByText("正在准备依赖")).toBeTruthy();
    data.tasks[0] = {
      ...data.tasks[0],
      state: "已完成",
      message: "设备正常",
      result: { arch: "aarch64" },
    };
    await refreshSnapshot();
    expect(within(progress).getByText("已完成 · 设备正常")).toBeTruthy();
    expect(within(progress).queryByRole("progressbar")).toBeNull();
    expect(within(progress).getByText(/aarch64/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "刷新" })).toBeNull();
  });
  it("提交失败立即显示错误，GitHub 波浪调用项目入口", async () => {
    const original = mocks.invoke.getMockImplementation()!;
    mocks.invoke.mockImplementation(async (name, args) => {
      if (name === "start_task") throw new Error("SSH 无法连接");
      return original(name, args);
    });
    render(<App />);
    fireEvent.click(
      await screen.findByRole("button", { name: "打开 GitHub 项目" }),
    );
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith("open_project_page", {}),
    );
    fireEvent.click(screen.getByRole("button", { name: "检查设备" }));
    expect(
      await screen.findByRole("dialog", { name: "操作未完成" }),
    ).toBeTruthy();
    expect(screen.getByText(/SSH 无法连接/)).toBeTruthy();
    expect(document.querySelector(".studio-status")).toBeNull();
  });
  it("工具安装直接操作当前已保存环境", async () => {
    mocks.invoke.mockImplementation(async (name: string) =>
      name === "snapshot"
        ? structuredClone(data)
        : name === "connection_status"
          ? {}
          : name === "tool_inventory"
            ? {
                tools: [
                  {
                    id: "codex",
                    installed: false,
                    version: "",
                    path: "",
                    managed: false,
                    can_remove: false,
                    can_upgrade: true,
                  },
                ],
              }
            : null,
    );
    render(<App />);
    fireEvent.click(
      await screen.findByRole("button", { name: "配置工作环境" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "工具安装" }));
    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: "一键安装" })[0],
      ).not.toHaveProperty("disabled", true),
    );
    fireEvent.click(screen.getAllByRole("button", { name: "一键安装" })[0]);
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith("start_task", {
        profileId: data.selected_profile,
        action: "manage_tool",
        payload: { tool: "codex", operation: "install" },
      }),
    );
    expect(
      mocks.invoke.mock.calls.some(([name]) => name === "save_profile"),
    ).toBe(false);
  });
  it("设置持久化主题、首页工具与唱片动画偏好", async () => {
    data.preferences = structuredClone(defaultPreferences);
    mocks.invoke.mockImplementation(async (name: string, args: any) => {
      if (name === "save_preferences") {
        data.preferences = args.preferences;
        return null;
      }
      return name === "snapshot"
        ? structuredClone(data)
        : name === "connection_status"
          ? {}
          : null;
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "设置" }));
    fireEvent.click(screen.getByRole("button", { name: "☾ 深色" }));
    await waitFor(() =>
      expect(document.documentElement.dataset.theme).toBe("dark"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Claude Code" }));
    await waitFor(() =>
      expect(data.preferences?.home_tools.includes("claude")).toBe(false),
    );
    fireEvent.click(screen.getByLabelText("自动旋转唱片"));
    await waitFor(() => expect(data.preferences?.motion).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "← 返回唱片台" }));
    expect(
      screen.queryByRole("button", { name: "打开 Claude Code" }),
    ).toBeNull();
    expect(document.querySelector(".vinyl.is-spinning")).toBeNull();
  });
  it("任务显示进度且可以取消", async () => {
    data.tasks = [
      {
        id: "task-1",
        profile_id: data.selected_profile,
        label: "安装工具",
        state: "运行中",
        message: "正在上传",
        result: null,
        started_at: 1,
      },
    ];
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "设置" }));
    fireEvent.click(screen.getByRole("tab", { name: "日志" }));
    expect(await screen.findByText("正在上传")).toBeTruthy();
    fireEvent.click(screen.getByText("取消任务"));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith("cancel_task", {
        taskId: "task-1",
      }),
    );
  });

  it("模型服务只提供对话与平台模型选择，不再展示个人供应商设置", async () => {
    await models();
    expect(screen.getByLabelText("发送消息")).toBeTruthy();
    expect(screen.getByRole("button", { name: "选择工具和模型" })).toBeTruthy();
    expect(screen.queryByText(/高级：个人 API/)).toBeNull();
    expect(screen.queryByRole("button", { name: "添加服务" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "选择工具和模型" }));
    expect(screen.getByRole("menuitem", { name: /Codex/ })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /DeepSeek/ })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /Claude Code/ })).toBeTruthy();
  });
});
