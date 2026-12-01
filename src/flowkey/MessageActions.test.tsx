import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MessageActions, retrySource } from "./MessageActions";
import type { Message } from "./types";

afterEach(cleanup);

it("retries with the chosen alternative and preserves the original attachments", () => {
  const onSend = vi.fn();
  render(
    <MessageActions
      message={{ role: "assistant", content: "", status: "interrupted" }}
      source={source}
      alternateModel="gpt-image-2"
      disabled={false}
      onSend={onSend}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "换用 gpt-image-2 重试" }),
  );
  expect(onSend).toHaveBeenCalledExactlyOnceWith(source, "gpt-image-2");
});
const source: Message = {
  role: "user",
  content: "根据附件生成图片",
  images: ["original-image"],
  files: [{ id: "original-file", name: "设计.md", size: 100 }],
};

it("edits and resends the original text and attachments without mutating history", () => {
  const onSend = vi.fn();
  render(<MessageActions message={source} disabled={false} onSend={onSend} />);
  fireEvent.click(screen.getByRole("button", { name: "编辑后重发" }));
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(
    source.content,
  );
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "改成横版图片" },
  });
  fireEvent.click(screen.getByRole("button", { name: "发送修改" }));
  expect(onSend).toHaveBeenCalledExactlyOnceWith({
    ...source,
    content: "改成横版图片",
  });
  onSend.mock.calls[0][0].images.push("changed");
  expect(source.content).toBe("根据附件生成图片");
  expect(source.images).toEqual(["original-image"]);
  expect(screen.queryByRole("textbox")).toBeNull();
});

it("cancels edits and reopens with the original content", () => {
  const onSend = vi.fn();
  render(<MessageActions message={source} disabled={false} onSend={onSend} />);
  fireEvent.click(screen.getByRole("button", { name: "编辑后重发" }));
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "取消的内容" },
  });
  fireEvent.click(screen.getByText("取消"));
  expect(onSend).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "编辑后重发" }));
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(
    source.content,
  );
});

it("retries the user message belonging to the failed reply with its attachments", () => {
  const reply: Message = {
    role: "assistant",
    content: "",
    status: "interrupted",
  };
  const history: Message[] = [
    { role: "user", content: "更早的内容" },
    { role: "assistant", content: "完成", status: "completed" },
    source,
    reply,
    { role: "user", content: "后续消息" },
  ];
  const onSend = vi.fn();
  render(
    <MessageActions
      message={reply}
      source={retrySource(history, 3)}
      disabled={false}
      onSend={onSend}
    />,
  );
  fireEvent.click(screen.getByText("重试这条消息"));
  expect(onSend).toHaveBeenCalledExactlyOnceWith(source);
  expect(retrySource(history, 1)).toBeUndefined();
  expect(retrySource([reply], 0)).toBeUndefined();
  expect(
    retrySource(
      [
        source,
        {
          ...reply,
          status: "completed",
          generatedImages: [{ id: "failed-image", status: "failed" }],
        },
      ],
      1,
    ),
  ).toBe(source);
});

it("blocks edits and retries while another request is active", () => {
  const onSend = vi.fn();
  const view = render(
    <MessageActions message={source} disabled onSend={onSend} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "编辑后重发" }));
  expect(screen.queryByRole("textbox")).toBeNull();
  view.rerender(
    <MessageActions
      message={{ role: "assistant", content: "", status: "interrupted" }}
      source={source}
      disabled
      onSend={onSend}
    />,
  );
  fireEvent.click(screen.getByText("重试这条消息"));
  expect(onSend).not.toHaveBeenCalled();
});

it("allows attachment-only requests and prevents empty text-only requests", () => {
  const onSend = vi.fn();
  const view = render(
    <MessageActions
      message={{ role: "user", content: "文字" }}
      disabled={false}
      onSend={onSend}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "编辑后重发" }));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: " " } });
  fireEvent.click(screen.getByText("发送修改"));
  expect(onSend).not.toHaveBeenCalled();
  view.rerender(
    <MessageActions message={source} disabled={false} onSend={onSend} />,
  );
  fireEvent.click(screen.getByText("发送修改"));
  expect(onSend).toHaveBeenCalledExactlyOnceWith({ ...source, content: " " });
});
