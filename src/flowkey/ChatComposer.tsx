import { useEffect, useRef, useState, type ReactNode } from "react";
import type { PermissionMode, ReasoningEffort } from "./types";

const efforts: [ReasoningEffort, string][] = [
  ["minimal", "极低"],
  ["low", "低"],
  ["medium", "中"],
  ["high", "高"],
  ["xhigh", "极高"],
];
const permissions: [PermissionMode, string, string][] = [
  ["ask", "请求批准", "默认只读，执行命令或修改文件时请求批准"],
  ["auto", "帮我批准", "自动处理工作文件夹内的操作，越界或联网时请求批准"],
  ["full", "完全访问权限", "可访问互联网和电脑上的文件，不再请求操作批准"],
];

export function ChatComposer(props: {
  draft: string;
  busy: boolean;
  model: string;
  models: string[];
  effort: ReasoningEffort;
  permission: PermissionMode;
  onPermission: (value: PermissionMode) => void;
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
  const slider = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState<
    "tools" | "model" | "models" | "permissions" | ""
  >("");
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
    if (menu === "model") slider.current?.focus();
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
            className={`fk-permission-badge ${props.permission === "full" ? "is-full" : ""}`}
            disabled={props.busy}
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
            {permissions.find(([value]) => value === props.permission)?.[1]}
          </button>
        </div>
        <div className="fk-composer-right">
          <button
            className="fk-composer-model"
            aria-label="模型与推理强度"
            aria-expanded={menu === "model" || menu === "models"}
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
          <strong>应如何批准 FlowKey 操作？</strong>
          {permissions.map(([value, title, description]) => (
            <button
              key={value}
              className={`fk-permission-option ${value === "full" ? "full" : ""}`}
              aria-pressed={props.permission === value}
              onClick={() => choose(() => props.onPermission(value))}
            >
              <span>
                <b>{title}</b>
                <small>{description}</small>
              </span>
              <span aria-hidden="true">
                {props.permission === value ? "✓" : ""}
              </span>
            </button>
          ))}
        </div>
      )}
      {(menu === "model" || menu === "models") && (
        <div
          className="fk-composer-popover fk-composer-model-panel"
          id="fk-composer-model-panel"
        >
          <div className="fk-effort-heading">
            <strong>
              {efforts.find(([value]) => value === props.effort)?.[1]}
            </strong>
            <button
              aria-label="重置推理强度"
              title="恢复中等强度"
              onClick={() => props.onEffort("medium")}
            >
              ↶
            </button>
          </div>
          <button
            className="fk-effort-model"
            aria-label="选择模型"
            aria-expanded={menu === "models"}
            onClick={() =>
              setMenu((v) => (v === "models" ? "model" : "models"))
            }
          >
            {props.model || "选择模型"} <span aria-hidden="true">›</span>
          </button>
          {menu === "models" ? (
            <div
              className="fk-model-options"
              role="group"
              aria-label="可用模型"
            >
              {props.models.map((id) => (
                <button
                  key={id}
                  aria-pressed={props.model === id}
                  onClick={() => {
                    props.onModel(id);
                    setMenu("model");
                  }}
                >
                  {id}
                  <span aria-hidden="true">
                    {props.model === id ? "✓" : ""}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <>
              <div
                className="fk-effort-track"
                style={
                  {
                    "--effort-fill": `${
                      (Math.max(
                        0,
                        efforts.findIndex(([value]) => value === props.effort),
                      ) /
                        (efforts.length - 1)) *
                      100
                    }%`,
                  } as React.CSSProperties
                }
              >
                <div className="fk-effort-dots" aria-hidden="true">
                  {efforts.map(([value]) => (
                    <i key={value} />
                  ))}
                </div>
                <input
                  ref={slider}
                  type="range"
                  min="0"
                  max={efforts.length - 1}
                  step="1"
                  value={Math.max(
                    0,
                    efforts.findIndex(([value]) => value === props.effort),
                  )}
                  aria-label="推理强度"
                  aria-valuetext={
                    efforts.find(([value]) => value === props.effort)?.[1]
                  }
                  onChange={(e) =>
                    props.onEffort(efforts[Number(e.target.value)][0])
                  }
                />
              </div>
              <p className="fk-effort-hint">
                强度越高通常耗时越长，支持情况以模型为准。
              </p>
            </>
          )}
        </div>
      )}
      {props.children}
    </div>
  );
}
