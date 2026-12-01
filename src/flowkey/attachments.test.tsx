import { expect, it } from "vitest";
import { orderedAttachments } from "./attachments";

it("preserves mixed upload order and ignores removed or duplicate attachments", () => {
  expect(
    orderedAttachments({
      images: ["first", "last"],
      files: [{ id: "middle", name: "brief.md", size: 1 }],
      attachmentOrder: [
        { type: "image", id: "first" },
        { type: "file", id: "middle" },
        { type: "image", id: "removed" },
        { type: "image", id: "last" },
        { type: "image", id: "first" },
      ],
    }),
  ).toEqual([
    { type: "image", id: "first" },
    { type: "file", id: "middle" },
    { type: "image", id: "last" },
  ]);
});

it("displays legacy messages without order metadata", () => {
  expect(
    orderedAttachments({
      images: ["image"],
      files: [{ id: "file", name: "brief.md", size: 1 }],
    }),
  ).toEqual([
    { type: "file", id: "file" },
    { type: "image", id: "image" },
  ]);
});
