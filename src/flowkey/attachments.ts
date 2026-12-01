import type { Message } from "./types";

export function orderedAttachments(
  message: Pick<Message, "images" | "files" | "attachmentOrder">,
) {
  const items = [
    ...(message.files || []).map((file) => ({
      type: "file" as const,
      id: file.id,
    })),
    ...(message.images || []).map((id) => ({ type: "image" as const, id })),
  ];
  const seen = new Set<string>();
  return [...(message.attachmentOrder || []), ...items].filter((item) => {
    const key = `${item.type}:${item.id}`;
    if (
      seen.has(key) ||
      !items.some((entry) => entry.type === item.type && entry.id === item.id)
    )
      return false;
    seen.add(key);
    return true;
  });
}
