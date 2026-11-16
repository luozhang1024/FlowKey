import React, { useEffect, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { platform } from "./platformApi";
import { Profile } from "./types";
import { WalletSummary, yuan } from "./WalletPage";
import "./chat.css";
import codexIcon from "../image/providers/openai.svg";
import deepseekIcon from "../image/providers/deepseek-color.svg";
import claudeIcon from "../image/providers/claude-color.svg";

export interface ModelRoute {
  id: string;
  name: string;
  tool: string;
  model: string;
  input_rate: number;
  output_rate: number;
  cache_read_rate: number;
  cache_write_rate: number;
  max_output: number;
  version: number;
}
interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  reasoning?: string;
}
const names: Record<string, string> = {
  codex: "Codex",
  deepseek: "DeepSeek",
  claude: "Claude Code",
};
const icons: Record<string, string> = {
  codex: codexIcon,
  deepseek: deepseekIcon,
  claude: claudeIcon,
};
export function ChatPage({
  profile,
  profiles = [profile],
  onWallet,
}: {
  profile: Profile;
  profiles?: Profile[];
  onWallet: () => void;
}) {
  const [routes, setRoutes] = useState<ModelRoute[]>([]);
  const [tool, setTool] = useState("codex");
  const [routeId, setRouteId] = useState("");
  const [wallet, setWallet] = useState<WalletSummary | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [picker, setPicker] = useState(false);
  const [hoveredTool, setHoveredTool] = useState<string | null>(null);
  const [folder, setFolder] = useState(() =>
    profile.kind === "local"
      ? profile.project
      : profiles.find((p) => p.kind === "local")?.project || "",
  );
  const localProfile = profiles.find((p) => p.kind === "local") || profile;
  const [installation, setInstallation] = useState<Record<string, string>>({});
  const active = useRef("");
  const bottom = useRef<HTMLDivElement>(null);
  async function refresh() {
    const [models, balance] = await Promise.all([
      platform.request<ModelRoute[]>("/models"),
      platform.request<WalletSummary>("/wallet"),
    ]);
    setRoutes(models);
    setWallet(balance);
  }
  useEffect(() => {
    void refresh().catch((e) => setError(e.message));
    if ("__TAURI_INTERNALS__" in window)
      void invoke<Record<string, string>>("prepare_chat_tools")
        .then(setInstallation)
        .catch(() =>
          setInstallation({
            codex: "安装失败，请在工具安装页重试",
            claude: "安装失败，请在工具安装页重试",
          }),
        );
    return () => {
      if (active.current) void invoke("cancel_chat", { runId: active.current });
    };
  }, []);
  useEffect(() => {
    bottom.current?.scrollIntoView?.({ block: "end", behavior: "smooth" });
  }, [messages, status]);
  const available = routes.filter((r) => r.tool === tool);
  const selected = available.find((r) => r.id === routeId) || available[0];
  async function send() {
    if (busy || !draft.trim() || !selected) return;
    if (!("__TAURI_INTERNALS__" in window)) {
      setError("内嵌 CLI 对话请使用 Windows 桌面客户端。");
      return;
    }
    const context: ChatMessage[] = [
      ...messages,
      { role: "user", content: draft.trim() },
    ];
    const id = crypto.randomUUID().replaceAll("-", "");
    active.current = id;
    setBusy(true);
    setError("");
    setStatus("正在校验余额…");
    setDraft("");
    setMessages([...context, { role: "assistant", content: "" }]);
    try {
      const onEvent = new Channel<{ kind: string; text: string }>();
      onEvent.onmessage = (event) => {
        if (active.current !== id) return;
        if (event.kind === "status") setStatus(event.text);
        if (event.kind === "delta" || event.kind === "reasoning")
          setMessages((previous) =>
            previous.map((m, i) =>
              i === previous.length - 1
                ? {
                    ...m,
                    ...(event.kind === "delta"
                      ? { content: m.content + event.text }
                      : { reasoning: (m.reasoning || "") + event.text }),
                  }
                : m,
            ),
          );
      };
      await invoke("chat_turn", {
        runId: id,
        profileId: localProfile.id,
        projectDir: folder || null,
        routeId: selected.id,
        messages: context.map(({ role, content }) => ({ role, content })),
        platformAuth: await platform.nativeAuthorization(),
        onEvent,
      });
      setStatus("回复完成，费用以服务器用量账单为准");
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
      setStatus("");
    } finally {
      active.current = "";
      setBusy(false);
      await refresh().catch(() => {});
    }
  }
  return (
    <section className="chat-page">
      <header className="chat-topbar">
        <span className="chat-eyebrow">AI WORKSPACE</span>
        <div>
          <button
            disabled={busy}
            onClick={() => {
              setMessages([]);
              setError("");
              setStatus("");
            }}
          >
            ＋ 新对话
          </button>
          <button onClick={onWallet}>
            {wallet ? yuan(wallet.available_micros) : "我的余额"} ↗
          </button>
        </div>
      </header>
      <div
        className={`chat-transcript ${messages.length ? "has-messages" : ""}`}
        aria-live="polite"
        aria-label="对话内容"
      >
        {!messages.length && (
          <div className="chat-welcome">
            <h1>Edge Switch</h1>
            <p>今天想一起完成什么？</p>
            <div className="chat-suggestions">
              {["梳理项目结构", "解释代码", "设计实现方案"].map((text) => (
                <button key={text} onClick={() => setDraft(text)}>
                  {text}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <article key={i} className={`chat-message chat-${m.role}`}>
            <span>{m.role === "user" ? "你" : names[tool]}</span>
            <div>
              {m.reasoning && (
                <details>
                  <summary>思考过程</summary>
                  <pre>{m.reasoning}</pre>
                </details>
              )}
              <pre>
                {m.content ||
                  (busy && i === messages.length - 1
                    ? "正在思考…"
                    : "本次未生成回复")}
              </pre>
            </div>
          </article>
        ))}
        <div ref={bottom} />
      </div>
      {error && (
        <p role="alert" className="chat-error">
          {error}
        </p>
      )}
      <form
        className="chat-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <textarea
          aria-label="发送消息"
          placeholder="今天帮你做些什么？"
          value={draft}
          maxLength={100000}
          disabled={busy}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <footer>
          <span className="chat-compose-hint">
            {busy ? "正在生成…" : "Shift+Enter 换行"}
          </span>
          <div>
            <div className="chat-model-picker">
              <button
                type="button"
                className="chat-model-trigger"
                aria-label="选择工具和模型"
                aria-expanded={picker}
                disabled={busy}
                onClick={() => {
                  setPicker(!picker);
                  setHoveredTool(null);
                }}
              >
                <img className="chat-provider-icon" src={icons[tool]} alt="" />
                {selected?.name || names[tool]} <span>⌃</span>
              </button>
              {picker && (
                <>
                  <button
                    className="chat-picker-dismiss"
                    type="button"
                    aria-label="关闭模型选择"
                    onClick={() => setPicker(false)}
                  />
                  <div
                    className="chat-model-menu"
                    role="dialog"
                    aria-label="工具和模型"
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setPicker(false);
                    }}
                  >
                    <div
                      className="chat-menu-tools"
                      role="menu"
                      aria-label="对话工具"
                    >
                      {["codex", "deepseek", "claude"].map((id) => (
                        <button
                          type="button"
                          role="menuitem"
                          key={id}
                          aria-haspopup="menu"
                          aria-expanded={hoveredTool === id}
                          onMouseEnter={() => setHoveredTool(id)}
                          onFocus={() => setHoveredTool(id)}
                          onClick={() => setHoveredTool(id)}
                        >
                          <img
                            className="chat-provider-icon"
                            src={icons[id]}
                            alt=""
                          />
                          <span>{names[id]}</span>
                          <span className="chat-menu-check">
                            {tool === id ? "✓" : ""}
                          </span>
                          <span>›</span>
                        </button>
                      ))}
                    </div>
                    {hoveredTool && (
                      <div
                        className="chat-menu-models chat-version-submenu"
                        role="menu"
                        aria-label={`${names[hoveredTool]} 版本`}
                      >
                        <div className="chat-version-heading">
                          <img
                            className="chat-provider-icon"
                            src={icons[hoveredTool]}
                            alt=""
                          />
                          {names[hoveredTool]}
                          <span>选择版本</span>
                        </div>
                        {routes
                          .filter((r) => r.tool === hoveredTool)
                          .map((r) => (
                            <button
                              type="button"
                              role="menuitemradio"
                              aria-checked={selected?.id === r.id}
                              key={r.id}
                              onClick={() => {
                                setRouteId(r.id);
                                if (tool !== r.tool) {
                                  setMessages([]);
                                  setError("");
                                  setStatus("");
                                }
                                setTool(r.tool);
                                setPicker(false);
                              }}
                            >
                              <span>
                                <b>{r.name}</b>
                                <small>{r.model}</small>
                                <small>
                                  输入 {yuan(r.input_rate)} · 输出{" "}
                                  {yuan(r.output_rate)} / 百万 Token
                                </small>
                              </span>
                              <span>{selected?.id === r.id ? "✓" : ""}</span>
                            </button>
                          ))}
                        {!routes.some((r) => r.tool === hoveredTool) && (
                          <p>暂无可用模型</p>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
            {busy ? (
              <button
                type="button"
                onClick={() =>
                  void invoke("cancel_chat", { runId: active.current })
                }
              >
                停止生成
              </button>
            ) : (
              <button
                type="submit"
                className="chat-send"
                disabled={
                  !selected ||
                  !draft.trim() ||
                  (wallet?.available_micros ?? 0) <= 0 ||
                  (!folder && tool !== "deepseek")
                }
                aria-label="发送"
              >
                ↑
              </button>
            )}
          </div>
        </footer>
      </form>
      <div className="chat-bottom">
        <div className="chat-workspace-controls">
          <button
            type="button"
            className="chat-folder-button"
            aria-label="选择工作空间文件夹"
            title={folder || "选择本机文件夹"}
            disabled={busy}
            onClick={() => {
              void open({
                directory: true,
                multiple: false,
                title: "选择工作空间",
                defaultPath: folder || undefined,
              })
                .then((value) => {
                  if (typeof value === "string") {
                    setFolder(value);
                    setMessages([]);
                    setError("");
                    setStatus("");
                  }
                })
                .catch((e) => setError(String(e)));
            }}
          >
            ▱{" "}
            {folder
              ? folder.split(/[\\/]/).filter(Boolean).at(-1) || folder
              : "选择工作空间"}
            ⌄
          </button>
          <span title={folder}>
            ♧ {tool === "deepseek" ? "文本对话" : "只读权限"}
          </span>
        </div>
        <span>
          {status ||
            (tool !== "deepseek" && installation[tool]?.includes("失败")
              ? installation[tool]
              : "")}
        </span>
      </div>
    </section>
  );
}
