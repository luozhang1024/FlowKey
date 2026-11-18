import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ReasoningEffort } from "./types";

const efforts: [ReasoningEffort, string][] = [
  ["low", "低"],
  ["medium", "中"],
  ["high", "高"],
];

export function ChatComposer(props: {
  draft: string;
  busy: boolean;
  model: string;
  models: string[];
  effort: ReasoningEffort;
  instruction: boolean;
  children?: ReactNode;
  onDraft: (value: string) => void;
  onModel: (value: string) => void;
  onEffort: (value: ReasoningEffort) => void;
  onSend: () => void;
  onStop: () => void;
  onAttach: () => void;
  onPrompts: () => void;
  onSkills: () => void;
  onRemoveInstruction: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const modelInput = useRef<HTMLSelectElement>(null);
  const [menu, setMenu] = useState<"tools" | "model" | "permissions" | "">("");
  useEffect(() => {
    const area = input.current!;
    area.style.height = "0px";
    area.style.height = `${Math.min(180, Math.max(50, area.scrollHeight))}px`;
  }, [props.draft]);
  useEffect(() => {
    const pointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setMenu("");
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu("");
      if (
        event.ctrlKey &&
        event.shiftKey &&
        event.key.toLowerCase() === "m" &&
        !props.busy
      ) {
        event.preventDefault();
        setMenu((v) => (v === "model" ? "" : "model"));
      }
    };
    document.addEventListener("pointerdown", pointer);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", pointer);
      document.removeEventListener("keydown", key);
    };
  }, [props.busy]);
  useEffect(() => {
    if (menu === "model") modelInput.current?.focus();
  }, [menu]);
  const choose = (action: () => void) => {
    setMenu("");
    action();
  };
  return (
    <div className="fk-composer fk-compact-composer" ref={root}>
      <textarea
        ref={input}
        aria-label="输入消息"
        placeholder="和 FlowKey 一起工作"
        rows={1}
        value={props.draft}
        onChange={(e) => props.onDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            props.onSend();
          }
        }}
        disabled={props.busy}
      />
      {props.instruction && (
        <div className="fk-active-instruction">
          已应用提示词
          <button
            aria-label="移除提示词"
            disabled={props.busy}
            onClick={props.onRemoveInstruction}
          >
            ×
          </button>
        </div>
      )}
      <div className="fk-composer-tools">
        <div className="fk-composer-left">
          <button
            className="fk-composer-plus"
            aria-label="添加内容"
            aria-expanded={menu === "tools"}
            aria-controls="fk-composer-tools-menu"
            title="附件、提示词与 Skills"
            disabled={props.busy}
            onClick={() => setMenu((v) => (v === "tools" ? "" : "tools"))}
          >
            <span aria-hidden="true">+</span>
          </button>
          <button
            className="fk-permission-badge"
            aria-expanded={menu === "permissions"}
            aria-controls="fk-permission-panel"
            onClick={() =>
              setMenu((v) => (v === "permissions" ? "" : "permissions"))
            }
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              aria-hidden="true"
            >
              <path d="m12 3 8 3v6c0 4-5 7-8 9-3-2-8-5-8-9V6l8-3Z" />
              <path d="m8 12 3 3 5-6" />
            </svg>
            逐次确认
          </button>
        </div>
        <div className="fk-composer-right">
          <button
            className="fk-composer-model"
            aria-label="模型与推理强度"
            aria-expanded={menu === "model"}
            aria-controls="fk-composer-model-panel"
            aria-keyshortcuts="Control+Shift+M"
            title="选择模型与推理强度 · Ctrl+Shift+M"
            disabled={props.busy}
            onClick={() => setMenu((v) => (v === "model" ? "" : "model"))}
          >
            <span>{props.model || "选择模型"}</span>
            <small>{efforts.find(([v]) => v === props.effort)?.[1]}</small>
            <span aria-hidden="true" className="fk-model-caret">
              ⌄
            </span>
          </button>
          <button
            className="fk-send"
            aria-label={props.busy ? "停止任务" : "发送消息"}
            disabled={!props.busy && (!props.draft.trim() || !props.model)}
            onClick={props.busy ? props.onStop : props.onSend}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
            >
              {props.busy ? (
                <rect x="6" y="6" width="12" height="12" rx="2" />
              ) : (
                <path d="M8 5v14l11-7L8 5Z" />
              )}
            </svg>
          </button>
        </div>
      </div>
      {menu === "tools" && (
        <div
          className="fk-composer-popover fk-tools-menu"
          id="fk-composer-tools-menu"
        >
          <button onClick={() => choose(props.onAttach)}>
            添加文本文件<span>文本 / 代码</span>
          </button>
          <button onClick={() => choose(props.onPrompts)}>
            选择提示词<span>常用工作指令</span>
          </button>
          <button onClick={() => choose(props.onSkills)}>
            管理 Skills<span>扩展工作能力</span>
          </button>
        </div>
      )}
      {menu === "permissions" && (
        <div
          className="fk-composer-popover fk-permission-panel"
          id="fk-permission-panel"
        >
          <strong>操作前由你确认</strong>
          <p>
            默认只读运行。超出默认权限的命令或文件修改会请求你授权；允许仅对该次请求生效。
          </p>
        </div>
      )}
      {menu === "model" && (
        <div
          className="fk-composer-popover fk-composer-model-panel"
          id="fk-composer-model-panel"
        >
          <label htmlFor="fk-composer-model">模型</label>
          <select
            ref={modelInput}
            id="fk-composer-model"
            aria-label="选择模型"
            value={props.model}
            onChange={(e) => props.onModel(e.target.value)}
          >
            {props.models.map((id) => (
              <option key={id}>{id}</option>
            ))}
          </select>
          <label htmlFor="fk-composer-effort">推理强度</label>
          <select
            id="fk-composer-effort"
            aria-label="推理强度"
            value={props.effort}
            onChange={(e) => props.onEffort(e.target.value as ReasoningEffort)}
          >
            {efforts.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <p>更高强度通常需要更长时间，实际支持以所选模型为准。</p>
          <button
            className="fk-primary"
            onClick={() => {
              setMenu("");
              input.current?.focus();
            }}
          >
            完成
          </button>
        </div>
      )}
      {props.children}
    </div>
  );
}
