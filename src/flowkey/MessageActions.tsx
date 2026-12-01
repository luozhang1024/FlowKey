import { useState } from "react";
import type { Message } from "./types";

export function retrySource(
  messages: Message[],
  index: number,
): Message | undefined {
  const reply = messages[index];
  if (
    reply?.role !== "assistant" ||
    (reply.status !== "interrupted" &&
      reply.status !== "failed" &&
      !reply.generatedImages?.some((image) => image.status === "failed"))
  )
    return;
  return messages
    .slice(0, index)
    .reverse()
    .find((message) => message.role === "user");
}

export function MessageActions({
  message,
  source,
  disabled,
  onSend,
  alternateModel,
}: {
  message: Message;
  source?: Message;
  disabled: boolean;
  onSend: (request: Message, model?: string) => void;
  alternateModel?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  if (message.role === "assistant")
    return source ? (
      <div className="fk-message-actions">
        <button
          disabled={disabled}
          onClick={() => onSend(structuredClone(source))}
        >
          重试这条消息
        </button>
        {alternateModel && (
          <button
            disabled={disabled}
            onClick={() => onSend(structuredClone(source), alternateModel)}
          >
            换用 {alternateModel} 重试
          </button>
        )}
      </div>
    ) : null;
  return (
    <div className="fk-message-actions">
      {editing ? (
        <form
          className="fk-message-editor"
          onSubmit={(event) => {
            event.preventDefault();
            if (
              disabled ||
              (!text.trim() &&
                !message.images?.length &&
                !message.files?.length)
            )
              return;
            onSend({ ...structuredClone(message), content: text });
            setEditing(false);
          }}
        >
          <textarea
            aria-label="编辑已发送消息"
            autoFocus
            value={text}
            disabled={disabled}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                setEditing(false);
              }
              if (
                (event.ctrlKey || event.metaKey) &&
                event.key === "Enter" &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <small>保留原附件，修改后作为新消息发送。</small>
          <div>
            <button type="button" onClick={() => setEditing(false)}>
              取消
            </button>
            <button
              type="submit"
              disabled={
                disabled ||
                (!text.trim() &&
                  !message.images?.length &&
                  !message.files?.length)
              }
            >
              发送修改
            </button>
          </div>
        </form>
      ) : (
        <button
          disabled={disabled}
          aria-label="编辑后重发"
          title="编辑后重发"
          onClick={() => {
            setText(message.content);
            setEditing(true);
          }}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15l-1 6Z" />
          </svg>
        </button>
      )}
    </div>
  );
}
