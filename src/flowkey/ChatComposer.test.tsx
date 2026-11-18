import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatComposer } from "./ChatComposer";

afterEach(cleanup);

function composer(overrides: Partial<Parameters<typeof ChatComposer>[0]> = {}) {
  const props = {
    draft: "",
    busy: false,
    locked: false,
    model: "fixture-model",
    models: ["fixture-model"],
    effort: "medium" as const,
    permission: "ask" as const,
    hasImages: false,
    onPermission: vi.fn(),
    onPaste: vi.fn(),
    onDraft: vi.fn(),
    onModel: vi.fn(),
    onEffort: vi.fn(),
    onSend: vi.fn(),
    onStop: vi.fn(),
    onAttach: vi.fn(),
    ...overrides,
  };
  render(<ChatComposer {...props} />);
  return props;
}

describe("FlowKey composer", () => {
  it("opens the attachment picker directly without showing prompt or Skill menus", () => {
    const props = composer();
    fireEvent.click(screen.getByRole("button", { name: "添加文件" }));
    expect(props.onAttach).toHaveBeenCalledOnce();
    expect(screen.queryByText("选择提示词")).toBeNull();
    expect(screen.queryByText("管理 Skills")).toBeNull();
  });

  it("allows sending an image with no text", () => {
    const props = composer({ hasImages: true });
    fireEvent.click(screen.getByRole("button", { name: "发送消息" }));
    expect(props.onSend).toHaveBeenCalledOnce();
  });

  it("does not send an empty message", () => {
    const props = composer();
    fireEvent.click(screen.getByRole("button", { name: "发送消息" }));
    expect(props.onSend).not.toHaveBeenCalled();
  });

  it("passes pasted images to the attachment handler", () => {
    const props = composer();
    const file = new File(["fixture"], "image.png", { type: "image/png" });
    const clipboardData = { files: [file] };
    fireEvent.paste(screen.getByRole("textbox"), { clipboardData });
    expect(
      vi.mocked(props.onPaste).mock.calls[0][0].clipboardData.files[0],
    ).toBe(file);
  });

  it("blocks sends and file selection while attachments are being imported", () => {
    const props = composer({ locked: true, hasImages: true });
    fireEvent.click(screen.getByRole("button", { name: "发送消息" }));
    fireEvent.click(screen.getByRole("button", { name: "添加文件" }));
    expect(props.onSend).not.toHaveBeenCalled();
    expect(props.onAttach).not.toHaveBeenCalled();
  });

  it("stops an active task", () => {
    const props = composer({ busy: true });
    fireEvent.click(screen.getByRole("button", { name: "停止任务" }));
    expect(props.onStop).toHaveBeenCalledOnce();
  });
});
