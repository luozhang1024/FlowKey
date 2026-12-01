import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { GeneratedImagePreview } from "./GeneratedImage";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue("data:image/png;base64,fixture"),
}));
afterEach(cleanup);

it("shows preparation until the engine actually starts generating", () => {
  const view = render(
    <GeneratedImagePreview
      image={{ id: "pending-image", status: "running" }}
      active
    />,
  );
  expect(screen.getByRole("status").textContent).toContain("正在准备图片素材");
  expect(screen.getByRole("status").textContent).not.toContain("正在生成图片");
  view.rerender(
    <GeneratedImagePreview
      image={{ id: "generation", status: "running" }}
      active
    />,
  );
  expect(screen.getByRole("status").textContent).toContain("正在生成图片");
});

it("replaces the generating placeholder with the stored image", async () => {
  const view = render(
    <GeneratedImagePreview
      image={{ id: "generation", status: "running" }}
      active
    />,
  );
  const frame = view.container.querySelector(".fk-image-frame");
  expect(screen.getByRole("status").textContent).toContain("正在生成图片");
  view.rerender(
    <GeneratedImagePreview
      image={{ id: "generation", status: "completed", imageId: "saved-image" }}
      active={false}
    />,
  );
  expect((await screen.findByRole("img")).getAttribute("src")).toContain(
    "data:image/png",
  );
  expect(view.container.querySelector(".fk-image-frame")).toBe(frame);
  expect(screen.getByRole("status").textContent).toContain("正在加载图片");
  fireEvent.load(screen.getByRole("img"));
  expect(screen.queryByRole("status")).toBeNull();
});

it("stops the placeholder when generation is interrupted or fails", () => {
  const view = render(
    <GeneratedImagePreview
      image={{ id: "generation", status: "running" }}
      active={false}
    />,
  );
  expect(screen.getByRole("alert").textContent).toContain("中断");
  view.rerender(
    <GeneratedImagePreview
      image={{ id: "generation", status: "failed", error: "服务不可用" }}
      active={false}
    />,
  );
  expect(screen.getByRole("alert").textContent).toContain("服务不可用");
});
