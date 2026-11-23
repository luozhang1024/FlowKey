import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { RichText } from "./RichText";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue(undefined),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("result links", () => {
  it("copies the resolved native path from the file menu", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    vi.mocked(invoke).mockResolvedValueOnce("D:/Test/演示.pptx");
    render(<RichText text="[演示](演示.pptx:2)" cwd="D:/Test" />);
    fireEvent.contextMenu(screen.getByRole("link"));
    fireEvent.click(screen.getByRole("menuitem", { name: "复制路径" }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith("D:/Test/演示.pptx"),
    );
  });
  it("replaces the browser menu with native file actions", async () => {
    render(<RichText text="[演示](演示.pptx)" cwd="D:/Test" />);
    fireEvent.contextMenu(screen.getByRole("link"), {
      clientX: 100,
      clientY: 120,
    });
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("menuitem", { name: "在资源管理器中打开" }),
    );
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("flow_open_result", {
        target: "演示.pptx",
        cwd: "D:/Test",
        action: "reveal",
      }),
    );
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("renders local Markdown images through the native image reader", async () => {
    vi.mocked(invoke).mockResolvedValueOnce("data:image/png;base64,fixture");
    render(<RichText text="![小狗](<D:/Test/My Dog.png>)" cwd="D:/Test" />);
    const image = await screen.findByRole("img", { name: "小狗" });
    expect(image.getAttribute("src")).toBe("data:image/png;base64,fixture");
    expect(invoke).toHaveBeenCalledWith("flow_result_image", {
      target: "D:/Test/My Dog.png",
      cwd: "D:/Test",
    });
    fireEvent.error(image);
    expect(screen.getByRole("alert").textContent).toContain("图片加载失败");
  });
  it("opens the screenshot's inline Windows path with its conversation directory", async () => {
    render(
      <RichText
        text={"直接双击 `D:\\Test\\index.html:1`，用浏览器打开即可游玩。"}
        cwd={"D:\\Test"}
      />,
    );
    fireEvent.click(
      screen.getByRole("link", { name: "D:\\Test\\index.html:1" }),
    );
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("flow_open_result", {
        target: "D:\\Test\\index.html:1",
        cwd: "D:\\Test",
      }),
    );
  });

  it("renders Markdown, spaces, file URIs, relative paths, and web links", () => {
    render(
      <RichText
        text={
          "[游戏](<D:/我的 游戏/index.html>) [源码](src/main.rs:12:3) [文件](file:///D:/Test/index.html) **[网站](https://example.com)**"
        }
      />,
    );
    expect(
      screen.getAllByRole("link").map((a) => a.getAttribute("href")),
    ).toEqual([
      "D:/我的 游戏/index.html",
      "src/main.rs:12:3",
      "file:///D:/Test/index.html",
      "https://example.com",
    ]);
  });

  it("links plain paths and URLs without swallowing sentence punctuation", () => {
    render(
      <RichText
        text={"结果 D:\\Test\\index.html:1。查看 https://example.com。"}
      />,
    );
    expect(
      screen.getAllByRole("link").map((a) => a.getAttribute("href")),
    ).toEqual(["D:\\Test\\index.html:1", "https://example.com"]);
  });

  it("keeps code blocks and ordinary inline code inert and rejects unsafe schemes", () => {
    render(
      <RichText
        text={
          "[危险](javascript:alert(1)) [命令](cmd:run) `WASD`\n\n```text\nD:\\Test\\index.html\n```"
        }
      />,
    );
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("shows native open failures beside the clicked link", async () => {
    vi.mocked(invoke).mockRejectedValueOnce("文件不存在");
    render(<RichText text="[游戏](index.html)" />);
    fireEvent.click(screen.getByRole("link", { name: "游戏" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "文件不存在",
    );
  });
});
