import React, { lazy, Suspense, useEffect, useRef, useState } from "react";
import { RichText } from "./RichText";
import { GeneratedImagePreview } from "./GeneratedImage";
import {
  alternateImageModel,
  expectsGeneratedImage,
  modelForTurn,
} from "./imageIntent";
import { ChatComposer } from "./ChatComposer";
import { MessageActions, retrySource } from "./MessageActions";
import { orderedAttachments } from "./attachments";
import { legacySteps, WorkSummary, RunProgress } from "./WorkStep";
import { Channel, invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { confirm, open, save as saveFile } from "@tauri-apps/plugin-dialog";
import type {
  Conversation,
  CardEntry,
  FileAttachment,
  FlowEvent,
  Message,
  Prompt,
  ReasoningEffort,
  PermissionMode,
  Skill,
  Snapshot,
  Usage,
} from "./types";

const cardImages = [
  new URL("../../image/1.png", import.meta.url).href,
  new URL("../../image/2.png", import.meta.url).href,
  new URL("../../image/3.png", import.meta.url).href,
  new URL("../../image/4.png", import.meta.url).href,
  new URL("../../image/5.png", import.meta.url).href,
  new URL("../../image/6.png", import.meta.url).href,
];
const uid = () => crypto.randomUUID();
const defaultModel = (models: string[]) =>
  models.includes("gpt-6.1-sol") ? "gpt-6.1-sol" : models[0] || "";
const native = () => "__TAURI_INTERNALS__" in window;
const RobotScene = lazy(() => import("./RobotScene"));

function RobotStage({ onboarding = false }: { onboarding?: boolean }) {
  return (
    <div className={`fk-robot-stage ${onboarding ? "onboarding" : ""}`}>
      <span className="fk-stage-index">01 / FLOW COMPANION</span>
      <Suspense
        fallback={
          <div className="fk-robot-scene" aria-hidden="true">
            <div className="fk-robot-fallback">
              <div className="fk-robot-face">
                <i />
                <i />
              </div>
              <span>F</span>
            </div>
          </div>
        }
      >
        <RobotScene />
      </Suspense>
      <span className="fk-stage-caption">
        <i /> 从想法出发，向完成靠近。
      </span>
      {onboarding && (
        <div className="fk-stage-headline">
          <span>YOUR IDEAS.</span>
          <strong>
            灵感就位。
            <br />
            <em>即刻心流。</em>
          </strong>
          <p>对话 · 创作 · 本机协作</p>
        </div>
      )}
    </div>
  );
}
function operationText(detail: string) {
  try {
    const value = JSON.parse(detail);
    const lines = [
      value.command,
      value.cwd && `工作目录：${value.cwd}`,
      value.reason,
      value.aggregatedOutput,
    ];
    if (Array.isArray(value.changes))
      for (const change of value.changes) lines.push(change.path, change.diff);
    if (value.status)
      lines.push(
        `状态：${({ completed: "已完成", inProgress: "进行中", failed: "失败", declined: "已拒绝" } as Record<string, string>)[value.status] || value.status}`,
      );
    return (
      lines
        .filter(Boolean)
        .map((v) => (typeof v === "string" ? v : JSON.stringify(v)))
        .join("\n") || "文件操作请求，请核对工作目录后决定是否允许。"
    );
  } catch {
    return detail;
  }
}
function Mark({ small = false }: { small?: boolean }) {
  return (
    <svg
      width={small ? 24 : 40}
      height={small ? 24 : 40}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
    >
      <rect width="40" height="40" rx="13" fill="#c15f3c" />
      <path d="M12 12h17v5H17v4h9v5h-9v7h-5V12Z" fill="#fff8ed" />
      <circle cx="29" cy="29" r="3" fill="#fff8ed" />
    </svg>
  );
}
function Icon({ name }: { name: string }) {
  const paths: Record<string, React.ReactNode> = {
    shop: (
      <>
        <path d="M3 9h18l-2-6H5L3 9ZM5 9v12h14V9M9 21v-7h6v7" />
      </>
    ),
    plus: <path d="M12 5v14M5 12h14" />,
    search: (
      <>
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="m16 16 4 4" />
      </>
    ),
    settings: (
      <>
        <path d="m9 3-1 3-3 1-2 4 2 2v4l4 2 3-1 3 1 4-2v-4l2-2-2-4-3-1-1-3H9Z" />
        <circle cx="12" cy="11" r="3" />
      </>
    ),
    folder: <path d="M3 6h7l2 3h9v11H3V6Z" />,
    send: <path d="M12 20V4m-6 6 6-6 6 6" />,
    stop: <rect x="6" y="6" width="12" height="12" rx="2" />,
    attach: (
      <path d="m8 16 8-8a3 3 0 0 1 4 4L9 22a5 5 0 0 1-7-7L13 4a3 3 0 0 1 4 4L6 19" />
    ),
    close: <path d="m6 6 12 12M6 18 18 6" />,
    chevron: <path d="m7 10 5 5 5-5" />,
    panel: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="3" />
        <path d="M9 4v16" />
      </>
    ),
    check: <path d="m5 12 4 4L19 6" />,
    trash: (
      <>
        <path d="M4 6h16M9 6V3h6v3M7 6l1 15h8l1-15" />
      </>
    ),
    copy: (
      <>
        <rect x="8" y="8" width="12" height="13" rx="2" />
        <path d="M15 8V3H3v13h5" />
      </>
    ),
  };
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name] || paths.plus}
    </svg>
  );
}

function AttachedImage({ id }: { id: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let alive = true;
    void invoke<string>("flow_image_read", { id })
      .then((value) => {
        if (alive) setUrl(value);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [id]);
  return url ? (
    <img className="fk-attached-image" src={url} alt="图片附件" />
  ) : (
    <span>图片附件</span>
  );
}

export function FlowKey() {
  const [phase, setPhase] = useState<"boot" | "chat">("boot");
  const [progress, setProgress] = useState(0),
    [bootText, setBootText] = useState("检查运行组件"),
    [bootError, setBootError] = useState("");
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null),
    [conversations, setConversations] = useState<Conversation[]>([]),
    [prompts, setPrompts] = useState<Prompt[]>([]);
  const [selected, setSelected] = useState(""),
    [model, setModel] = useState(""),
    [cwd, setCwd] = useState(""),
    [draft, setDraft] = useState(""),
    [query, setQuery] = useState("");
  const [effort, setEffort] = useState<ReasoningEffort>(() => {
    const saved = localStorage.getItem("flowkey-reasoning-effort");
    return saved === "minimal" ||
      saved === "low" ||
      saved === "high" ||
      saved === "xhigh"
      ? saved
      : "medium";
  });
  const [permission, setPermission] = useState<PermissionMode>("ask");
  async function changePermission(value: PermissionMode) {
    if (
      value === "full" &&
      !(await confirm(
        "完全访问允许 FlowKey 访问互联网、修改工作文件夹外的文件并执行命令，且不再逐次请求批准。仅对本次应用运行有效。是否开启？",
        { title: "开启完全访问权限", kind: "warning" },
      ))
    )
      return;
    setPermission(value);
  }
  useEffect(() => {
    localStorage.setItem("flowkey-reasoning-effort", effort);
  }, [effort]);
  const [runs, setRuns] = useState<
    Record<
      string,
      {
        id: string;
        status: string;
        approval: FlowEvent | null;
        error?: string;
        active: boolean;
      }
    >
  >({});
  const runsRef = useRef(runs);
  const activeRun = runs[selected];
  const busy = !!activeRun?.active;
  const anyBusy = Object.values(runs).some((run) => run.active);
  const status = activeRun?.status || "";
  const approval = activeRun?.approval || null;
  const [globalError, setError] = useState("");
  const error = activeRun?.error || globalError;
  const setApproval = (value: FlowEvent | null) =>
    setRun(selected, { approval: value });
  const [notice, setNotice] = useState("");
  const [settings, setSettings] = useState(""),
    [sidebar, setSidebar] = useState(true),
    [instruction, setInstruction] = useState(
      () => localStorage.getItem("flowkey-instruction") || "",
    );
  const [images, setImages] = useState<string[]>([]);
  const [files, setFiles] = useState<FileAttachment[]>([]);
  const [attachmentOrder, setAttachmentOrder] = useState<
    NonNullable<Message["attachmentOrder"]>
  >([]);
  const conversationDrafts = useRef(
    new Map<
      string,
      {
        text: string;
        images: string[];
        files: FileAttachment[];
        attachmentOrder: NonNullable<Message["attachmentOrder"]>;
      }
    >(),
  );
  const [windowPreferences, setWindowPreferences] = useState<{
    autostart: boolean;
    closeToTray: boolean;
  } | null>(null);
  const [release, setRelease] = useState<{
    available: boolean;
    version: string;
    notes: string;
  } | null>(null);
  useEffect(() => {
    localStorage.setItem("flowkey-instruction", instruction);
  }, [instruction]);
  const [card, setCard] = useState(""),
    [activating, setActivating] = useState(false);
  const [cardEditor, setCardEditor] = useState(false),
    [editingCard, setEditingCard] = useState<string | null>(null),
    [cardImage, setCardImage] = useState(1),
    [showCard, setShowCard] = useState(false);
  function closeCardEditor() {
    setCardEditor(false);
    setEditingCard(null);
    setCard("");
    setShowCard(false);
  }
  function applyCards(data: { models: string[]; cards: CardEntry[] }) {
    setSnapshot((prev) =>
      prev ? { ...prev, ...data, activated: !!data.cards.length } : prev,
    );
    setModel(defaultModel(data.models));
  }
  const [usage, setUsage] = useState<Usage[]>([]),
    [days, setDays] = useState(7),
    [skills, setSkills] = useState<Skill[]>([]),
    [working, setWorking] = useState(false);
  const [promptEdit, setPromptEdit] = useState<Prompt | null>(null),
    [repo, setRepo] = useState("openai/skills"),
    [discovery, setDiscovery] = useState<{
      repo: string;
      sha: string;
      paths: string[];
    } | null>(null);
  const [theme, setTheme] = useState(
    () => localStorage.getItem("flowkey-theme") || "light",
  );
  const current = conversations.find((c) => c.id === selected);
  const liveConversations = useRef(new Map<string, Conversation>()),
    bottom = useRef<HTMLDivElement>(null),
    started = useRef(false);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("flowkey-theme", theme);
  }, [theme]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [current?.messages, status, approval]);
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      void initialize();
    }
  }, []);
  useEffect(() => {
    if (settings === "通用与关于")
      void invoke<{ autostart: boolean; closeToTray: boolean }>(
        "flow_window_preferences",
      )
        .then(setWindowPreferences)
        .catch((e) => setError(String(e)));
    if (settings === "使用统计")
      void invoke<Usage[]>("flow_usage", { days })
        .then(setUsage)
        .catch((e) => setError(String(e)));
    if (settings === "Skill 市场")
      void invoke<Skill[]>("flow_skills")
        .then(setSkills)
        .catch((e) => setError(String(e)));
  }, [settings, days]);
  useEffect(() => {
    if (!anyBusy) return;
    const timer = window.setInterval(() => {
      for (const [id, conversation] of liveConversations.current) {
        if (runsRef.current[id]?.active)
          void save(conversation).catch(() => {});
      }
    }, 1500);
    return () => window.clearInterval(timer);
  }, [anyBusy]);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (
        event.ctrlKey &&
        event.key.toLowerCase() === "n" &&
        phase === "chat"
      ) {
        event.preventDefault();
        fresh();
      }
      if (event.key === "Escape") {
        if (cardEditor) closeCardEditor();
        else setSettings("");
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [busy, phase, cardEditor]);
  async function initialize() {
    setBootError("");
    setPhase("boot");
    setProgress(0);
    if (!native()) {
      setBootError(
        "请使用 FlowKey Windows 客户端。本页面预览不会安装组件或读取本机文件。",
      );
      return;
    }
    try {
      const onEvent = new Channel<{ progress: number; text: string }>();
      onEvent.onmessage = (e) => {
        setProgress(e.progress);
        setBootText(e.text);
      };
      await invoke("flow_initialize", { onEvent });
      setProgress(100);
      const data = await invoke<Snapshot>("flow_snapshot");
      setSnapshot(data);
      setConversations(data.conversations);
      setPrompts(data.prompts);
      setModel(defaultModel(data.models));
      setPhase("chat");
    } catch (e) {
      setBootError(String(e));
    }
  }
  async function activate() {
    if (!card.trim()) return;
    setActivating(true);
    setError("");
    try {
      const data = await invoke<{ models: string[]; cards: CardEntry[] }>(
        "flow_activate",
        {
          card,
          id: editingCard,
          image: cardImage,
        },
      );
      applyCards(data);
      closeCardEditor();
      setPhase("chat");
      setNotice("卡密验证成功，可以开始使用");
    } catch (e) {
      setError(String(e));
    } finally {
      setActivating(false);
    }
  }
  async function action(fn: () => Promise<void>) {
    setWorking(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setError(String(e));
    } finally {
      setWorking(false);
    }
  }
  function update(c: Conversation) {
    liveConversations.current.set(c.id, c);
    setConversations((prev) => [c, ...prev.filter((v) => v.id !== c.id)]);
  }
  function setRun(id: string, changes: Partial<(typeof runs)[string]>) {
    const previous = runsRef.current[id] || {
      id: "",
      status: "",
      approval: null,
      active: false,
    };
    runsRef.current = { ...runsRef.current, [id]: { ...previous, ...changes } };
    setRuns(runsRef.current);
  }
  async function save(c: Conversation) {
    await invoke("flow_save", { kind: "conversation", value: c });
  }
  function fresh() {
    if (selected)
      conversationDrafts.current.set(selected, {
        text: draft,
        images,
        files,
        attachmentOrder,
      });
    setSelected("");
    setDraft("");
    setError("");
    setCwd("");
    setImages([]);
    setFiles([]);
    setAttachmentOrder([]);
  }
  function selectConversation(c: Conversation) {
    if (selected === c.id) return;
    conversationDrafts.current.set(selected, {
      text: draft,
      images,
      files,
      attachmentOrder,
    });
    const saved = conversationDrafts.current.get(c.id);
    setSelected(c.id);
    setDraft(saved?.text || "");
    setImages(saved?.images || []);
    setFiles(saved?.files || []);
    setAttachmentOrder(saved?.attachmentOrder || []);
    setModel(c.model);
    setCwd(c.cwd);
    if (c.reasoningEffort) setEffort(c.reasoningEffort);
    setError("");
  }
  async function chooseFolder() {
    const result = await open({
      directory: true,
      multiple: false,
      title: "选择 FlowKey 可以工作的文件夹",
    });
    if (typeof result === "string") {
      setCwd(result);
      if (current) {
        const next = { ...current, cwd: result, threadId: undefined };
        update(next);
        await save(next);
      }
    }
  }
  async function send(request?: Message, overrideModel?: string) {
    if (runsRef.current[selected]?.active || working || phase === "boot")
      return;
    if (!snapshot?.activated) {
      setSettings("卡密兑换");
      setCardEditor(true);
      return;
    }
    const sentImages = [...(request ? request.images || [] : images)];
    const sentFiles = structuredClone(request ? request.files || [] : files);
    const sentText = request?.content ?? draft;
    if ((!sentText.trim() && !sentImages.length && !sentFiles.length) || !model)
      return;
    const text =
      sentText.trim() ||
      (sentFiles.length ? "请查看这些文件。" : "请查看这些图片。");
    const turnModel =
      overrideModel && snapshot.models.includes(overrideModel)
        ? overrideModel
        : modelForTurn(model, snapshot.models, text, current?.messages);
    let c: Conversation = current
      ? { ...current, messages: [...current.messages] }
      : {
          id: uid(),
          title: text.slice(0, 32),
          model,
          cwd,
          updated: Date.now(),
          messages: [],
          instructions: instruction,
        };
    c = {
      ...c,
      model,
      reasoningEffort: effort,
      updated: Date.now(),
      messages: [
        ...c.messages,
        {
          role: "user",
          content: text,
          images: sentImages,
          files: sentFiles,
          attachmentOrder: orderedAttachments(
            request || {
              images: sentImages,
              files: sentFiles,
              attachmentOrder,
            },
          ),
        },
        {
          role: "assistant",
          model: turnModel,
          content: "",
          status: "running",
          parts: [],
          generatedImages: expectsGeneratedImage(text, c.messages)
            ? [{ id: "pending-image", status: "running" }]
            : [],
          startedAt: Date.now(),
        },
      ],
    };
    setSelected(c.id);
    update(c);
    if (!request) {
      conversationDrafts.current.delete(c.id);
      setDraft("");
      setImages([]);
      setFiles([]);
      setAttachmentOrder([]);
    }
    setError("");
    const id = uid();
    const conversationId = c.id;
    setRun(conversationId, {
      id,
      active: true,
      status: "正在启动任务…",
      approval: null,
      error: "",
    });
    const setStatus = (status: string) => setRun(conversationId, { status });
    const setApproval = (approval: FlowEvent | null) =>
      setRun(conversationId, { approval });
    const mutate = (fn: (c: Conversation, m: Message) => void) => {
      const next = structuredClone(c);
      fn(next, next.messages[next.messages.length - 1]);
      c = next;
      update(next);
    };
    try {
      await save(c);
      const onEvent = new Channel<FlowEvent>();
      onEvent.onmessage = (e) => {
        if (e.kind === "thread")
          mutate((next) => {
            next.threadId = e.id;
            setStatus("正在思考…");
            void save(next).catch(() => {});
          });
        if ((e.kind === "delta" || e.kind === "message") && e.text)
          mutate((_, m) => {
            const parts = (m.parts ??= []);
            const id = e.id ?? "";
            const index = parts.findIndex(
              (part) => part.kind === "text" && part.id === id,
            );
            const previous = parts[index];
            const text =
              (e.kind === "delta" && previous?.kind === "text"
                ? previous.text
                : "") + e.text;
            const part = { kind: "text" as const, id, text };
            if (index < 0) parts.push(part);
            else parts[index] = part;
            m.content = parts
              .flatMap((part) => (part.kind === "text" ? [part.text] : []))
              .join("\n\n");
            setStatus("正在回复…");
          });
        if (e.kind === "status") setStatus(e.text || "");
        if (e.kind === "image" && e.image) {
          const image = e.image;
          mutate((_, m) => {
            const images = (m.generatedImages ??= []);
            const pending = images.findIndex(
              (entry) => entry.id === "pending-image",
            );
            if (pending >= 0) images.splice(pending, 1);
            const index = images.findIndex((entry) => entry.id === image.id);
            if (index < 0) images.push(image);
            else images[index] = image;
            setStatus(
              image.status === "running" ? "正在生成图片…" : "正在回复…",
            );
          });
        }
        if (e.kind === "approval") setApproval(e);
        if (e.kind === "approval_done") setApproval(null);
        if (e.kind === "work" && e.step) {
          const step = e.step;
          mutate((_, m) => {
            const parts = (m.parts ??= []);
            const index = parts.findIndex(
              (part) => part.kind === "work" && part.step.id === step.id,
            );
            if (index < 0) parts.push({ kind: "work", step });
            else parts[index] = { kind: "work", step };
            setStatus("正在思考…");
          });
        }
        if (e.kind === "diff")
          mutate((_, m) => {
            m.diff = e.text;
          });
      };
      const result = await invoke<{ threadId: string; text: string }>(
        "flow_run",
        {
          run: {
            id,
            conversationId,
            threadId: c.threadId || null,
            model: turnModel,
            cwd: c.cwd || null,
            text,
            images: sentImages,
            files: sentFiles.map((file) => file.id),
            instructions: c.instructions || null,
            reasoningEffort: effort,
            permissionMode: permission,
          },
          onEvent,
        },
      );
      mutate((next, m) => {
        next.threadId = result.threadId;
        m.content = result.text || m.content;
        m.status = "completed";
        m.finishedAt = Date.now();
        for (const image of m.generatedImages || []) {
          if (image.status === "running") {
            image.status = "failed";
            image.error =
              "本次回复未收到图片结果，请重试或检查模型是否支持图片生成。";
          }
        }
      });
      setStatus("");
    } catch (e) {
      setRun(conversationId, { error: String(e) });
      mutate((_, m) => {
        m.status = "interrupted";
        m.error = String(e);
        m.finishedAt = Date.now();
        for (const image of m.generatedImages || []) {
          if (image.status === "running") {
            image.status = "failed";
            image.error = String(e);
          }
        }
      });
      setStatus("");
    } finally {
      setApproval(null);
      await save(c).catch((e) =>
        setRun(conversationId, { error: "保存对话失败：" + String(e) }),
      );
      setRun(conversationId, { active: false });
    }
  }
  async function remove(c: Conversation) {
    if (anyBusy) return;
    if (
      !(await confirm("删除这条对话？工作文件夹中的文件不会被删除。", {
        title: "删除对话",
        kind: "warning",
      }))
    )
      return;
    await invoke("flow_delete", { kind: "conversation", id: c.id });
    setConversations((v) => v.filter((x) => x.id !== c.id));
    if (c.id === selected) fresh();
  }
  async function rename(c: Conversation) {
    const title = window.prompt("对话名称", c.title)?.trim();
    if (title) {
      const next = { ...c, title: title.slice(0, 100) };
      update(next);
      await save(next);
    }
  }
  async function savePrompt() {
    if (!promptEdit?.title.trim() || !promptEdit.content.trim()) return;
    await invoke("flow_save", { kind: "prompt", value: promptEdit });
    setPrompts((p) => [promptEdit, ...p.filter((x) => x.id !== promptEdit.id)]);
    setPromptEdit(null);
  }
  async function importSkill() {
    const path = await open({
      multiple: false,
      filters: [{ name: "Skill ZIP", extensions: ["zip"] }],
    });
    if (typeof path === "string") {
      const result = await invoke<{ skills: Skill[]; installed: string[] }>(
        "flow_skill_import",
        { path },
      );
      setSkills(result.skills);
      setNotice(
        result.installed.length
          ? "技能已导入，请启用后使用"
          : "同名技能已保留，没有覆盖现有内容",
      );
    }
  }
  async function attach() {
    const path = await open({
      multiple: false,
      filters: [
        {
          name: "文本文件与图片",
          extensions: [
            "png",
            "jpg",
            "jpeg",
            "webp",
            "gif",
            "txt",
            "md",
            "json",
            "csv",
            "py",
            "js",
            "ts",
            "tsx",
            "rs",
            "toml",
            "yaml",
            "yml",
            "html",
            "css",
            "log",
          ],
        },
      ],
    });
    if (typeof path === "string") {
      if (/\.(png|jpe?g|webp|gif)$/i.test(path)) {
        if (images.length >= 4) throw new Error("每次最多添加 4 张图片");
        const id = await invoke<string>("flow_image_import", { path });
        setImages((v) => [...v, id]);
        setAttachmentOrder((items) => [...items, { type: "image", id }]);
        return;
      }
      if (files.length >= 8) throw new Error("每次最多添加 8 个文件");
      const file = await invoke<FileAttachment>("flow_file_import", { path });
      setFiles((items) => [...items, file]);
      setAttachmentOrder((items) => [...items, { type: "file", id: file.id }]);
    }
  }
  const activationForm = (
    <form
      className="fk-activation"
      onSubmit={(e) => {
        e.preventDefault();
        void activate();
      }}
    >
      <label htmlFor="flow-card">卡密</label>
      <input
        id="flow-card"
        autoFocus
        autoComplete="off"
        type={showCard ? "text" : "password"}
        spellCheck={false}
        placeholder="粘贴你收到的卡密"
        value={card}
        onChange={(e) => setCard(e.target.value)}
        disabled={activating || anyBusy || working}
      />
      <button type="button" onClick={() => setShowCard(!showCard)}>
        {showCard ? "隐藏卡密" : "查看卡密"}
      </button>
      <fieldset
        className="fk-card-images"
        disabled={activating || anyBusy || working}
      >
        <legend>选择卡面</legend>
        {cardImages.map((src, index) => (
          <button
            type="button"
            key={src}
            aria-label={`卡面 ${index + 1}`}
            aria-pressed={cardImage === index + 1}
            onClick={() => setCardImage(index + 1)}
          >
            <img src={src} alt="" />
            {cardImage === index + 1 && <Icon name="check" />}
          </button>
        ))}
      </fieldset>
      <button
        className="fk-primary"
        disabled={!card.trim() || activating || anyBusy || working}
      >
        {activating ? "正在验证…" : editingCard ? "保存更新" : "验证并开始使用"}
      </button>
      <p>卡密加密保存在本机，各卡密额度独立。</p>
      {cardEditor && (
        <button type="button" disabled={activating} onClick={closeCardEditor}>
          取消
        </button>
      )}
    </form>
  );
  const alert = (
    <>
      {error && (
        <div role="alert" className="fk-alert error">
          {error}
          <button
            aria-label="关闭错误"
            onClick={() => {
              setError("");
              setRun(selected, { error: "" });
            }}
          >
            ×
          </button>
        </div>
      )}
      {notice && (
        <div role="status" className="fk-alert">
          {notice}
          <button aria-label="关闭提示" onClick={() => setNotice("")}>
            ×
          </button>
        </div>
      )}
    </>
  );
  return (
    <div className="fk-app">
      <div className="fk-titlebar" data-tauri-drag-region>
        <span data-tauri-drag-region>FlowKey</span>
        <div>
          {["minimize", "toggleMaximize", "close"].map((method, i) => (
            <button
              key={method}
              aria-label={["最小化", "最大化", "关闭窗口"][i]}
              onClick={() => {
                if (native())
                  void (
                    getCurrentWindow()[method as "close"] as () => Promise<void>
                  )();
              }}
            >
              {["−", "□", "×"][i]}
            </button>
          ))}
        </div>
      </div>
      <div
        className="fk-workspace"
        inert={!!settings || cardEditor || undefined}
      >
        {sidebar && (
          <aside className="fk-sidebar">
            <div className="fk-side-brand">
              <Mark small />
              <strong>FlowKey</strong>
              <button
                className="fk-icon"
                aria-label="收起侧栏"
                onClick={() => setSidebar(false)}
              >
                <Icon name="panel" />
              </button>
            </div>
            <button className="fk-new" onClick={fresh}>
              <Icon name="plus" />
              新建对话<span>Ctrl N</span>
            </button>
            <label className="fk-search">
              <Icon name="search" />
              <input
                aria-label="搜索对话"
                placeholder="搜索对话"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <div className="fk-history">
              <p className="fk-section-label">对话记录</p>
              {conversations
                .filter((c) =>
                  (c.title + " " + c.messages.map((m) => m.content).join(" "))
                    .toLowerCase()
                    .includes(query.toLowerCase()),
                )
                .map((c) => (
                  <div
                    key={c.id}
                    className={`fk-history-row ${selected === c.id ? "selected" : ""}`}
                  >
                    <button
                      onClick={() => selectConversation(c)}
                      title={c.title}
                    >
                      {c.title}
                      {runs[c.id]?.active && (
                        <span className="fk-history-running" aria-hidden="true">
                          {runs[c.id].approval ? "待确认" : "回复中"}
                        </span>
                      )}
                    </button>
                    <div>
                      <button
                        aria-label={`重命名 ${c.title}`}
                        onClick={() => void action(() => rename(c))}
                        disabled={!!runs[c.id]?.active}
                      >
                        ✎
                      </button>
                      <button
                        aria-label={`删除 ${c.title}`}
                        onClick={() => void action(() => remove(c))}
                        disabled={anyBusy}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                ))}
              {!conversations.length && (
                <p className="fk-empty-history">
                  你的灵感与工作，
                  <br />
                  从第一条对话开始。
                </p>
              )}
            </div>
            <button
              className="fk-settings-button"
              onClick={() => {
                setSettings("使用统计");
                setError("");
                setNotice("");
              }}
            >
              <Icon name="settings" />
              <strong>FlowKey</strong>
              <span>设置</span>
            </button>
          </aside>
        )}
        <main className="fk-main">
          <header className="fk-chat-header">
            <div>
              {!sidebar && (
                <button
                  className="fk-icon"
                  aria-label="展开侧栏"
                  onClick={() => setSidebar(true)}
                >
                  <Icon name="panel" />
                </button>
              )}
              <span className="fk-chat-title">
                {current?.title || "新对话"}
              </span>
            </div>
            <button
              className="fk-folder"
              disabled={busy}
              onClick={() => void action(chooseFolder)}
              title={current?.cwd || cwd || "选择工作文件夹"}
            >
              <Icon name="folder" />
              <span>
                {(current?.cwd || cwd).split(/[\\/]/).filter(Boolean).at(-1) ||
                  "选择工作文件夹"}
              </span>
            </button>
          </header>
          <div className="fk-scroll">
            <div
              className={`fk-transcript ${current?.messages.length ? "" : "welcome"}`}
            >
              {!current?.messages.length ? (
                <section className="fk-welcome">
                  <div className="fk-welcome-hero">
                    <div className="fk-welcome-copy">
                      <span className="fk-eyebrow">
                        A LITTLE SPARK. A NEW FLOW.
                      </span>
                      <h1>今天，我们一起完成什么？</h1>
                      <p>
                        把灵感交给对话，
                        <br />
                        让下一步，自然发生。
                      </p>
                      <div className="fk-capabilities">
                        <span>01 / 对话</span>
                        <span>02 / 创作</span>
                        <span>03 / 文件协作</span>
                      </div>
                    </div>
                    <RobotStage />
                  </div>
                  <div className="fk-suggestions">
                    {[
                      {
                        title: "梳理项目",
                        text: "帮我梳理这个项目的结构与运行方式",
                        icon: "folder",
                      },
                      {
                        title: "写点东西",
                        text: "帮我起草一份清晰的工作计划",
                        icon: "plus",
                      },
                      {
                        title: "处理文件",
                        text: "帮我分析工作文件夹里的文件，并提出整理建议",
                        icon: "attach",
                      },
                    ].map((s) => (
                      <button key={s.title} onClick={() => setDraft(s.text)}>
                        <Icon name={s.icon} />
                        <strong>{s.title}</strong>
                        <span>{s.text}</span>
                      </button>
                    ))}
                  </div>
                </section>
              ) : (
                current.messages.map((m, i) => {
                  const parts =
                    m.parts ??
                    legacySteps(m.tools || []).map((step) => ({
                      kind: "work" as const,
                      step,
                    }));
                  const running = m.status === "running";
                  const hasLiveStep = parts.some(
                    (part) =>
                      part.kind === "work" && part.step.status === "running",
                  );
                  const hasText = parts.some((part) => part.kind === "text");
                  return (
                    <article key={i} className={`fk-message ${m.role}`}>
                      <div className="fk-message-label">
                        {m.role === "assistant" ? (
                          <>
                            <Mark small />
                            <strong>FlowKey</strong>
                          </>
                        ) : (
                          "你"
                        )}
                      </div>
                      {!!(m.files?.length || m.images?.length) && (
                        <div
                          className="fk-message-attachments"
                          aria-label="消息附件"
                        >
                          {orderedAttachments(m).map((attachment) => {
                            if (attachment.type === "image")
                              return (
                                <AttachedImage
                                  key={attachment.id}
                                  id={attachment.id}
                                />
                              );
                            const file = m.files!.find(
                              (file) => file.id === attachment.id,
                            )!;
                            return (
                              <div className="fk-file-chip" key={file.id}>
                                <Icon name="attach" />
                                <span>
                                  {file.name}
                                  <small>
                                    {Math.ceil(file.size / 1024)} KB
                                  </small>
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                      <div className="fk-message-body">
                        {m.role === "assistant" &&
                          !running &&
                          m.startedAt &&
                          m.finishedAt && (
                            <div className="fk-work-duration">
                              用时{" "}
                              {Math.max(
                                1,
                                Math.round((m.finishedAt - m.startedAt) / 1000),
                              )}{" "}
                              秒
                            </div>
                          )}
                        {parts.map((part, index) =>
                          part.kind === "text" ? (
                            <RichText
                              key={`text-${part.id}`}
                              text={part.text}
                              cwd={current?.cwd || cwd}
                            />
                          ) : index > 0 &&
                            parts[index - 1].kind === "work" ? null : (
                            <WorkSummary
                              key={`work-${part.step.id}`}
                              steps={parts
                                .slice(
                                  index,
                                  parts.findIndex(
                                    (p, j) => j > index && p.kind === "text",
                                  ) < 0
                                    ? parts.length
                                    : parts.findIndex(
                                        (p, j) =>
                                          j > index && p.kind === "text",
                                      ),
                                )
                                .flatMap((p) =>
                                  p.kind === "work" ? [p.step] : [],
                                )}
                              active={running}
                            />
                          ),
                        )}
                        {m.content && !hasText && (
                          <RichText
                            text={m.content}
                            cwd={current?.cwd || cwd}
                          />
                        )}
                        {m.generatedImages?.map((image, index) => (
                          <GeneratedImagePreview
                            key={`image-slot-${index}`}
                            image={image}
                            active={running}
                            startedAt={m.startedAt}
                            status={
                              status === "正在启动任务…" ||
                              status === "正在思考…" ||
                              status === "正在回复…"
                                ? "正在准备图片素材…"
                                : status
                            }
                          />
                        ))}
                        {running &&
                          !hasLiveStep &&
                          !m.generatedImages?.some(
                            (image) => image.status === "running",
                          ) && (
                            <RunProgress
                              startedAt={m.startedAt}
                              text={
                                approval
                                  ? "等待你确认操作…"
                                  : status || "正在思考…"
                              }
                            />
                          )}
                        {m.role === "assistant" &&
                          !m.content &&
                          !parts.length &&
                          !m.diff &&
                          !m.generatedImages?.length &&
                          m.status === "completed" && (
                            <span className="fk-note">
                              本次任务没有返回文本回复。
                            </span>
                          )}
                        {m.diff && (
                          <details className="fk-tools">
                            <summary>查看文件改动</summary>
                            <pre>{m.diff}</pre>
                          </details>
                        )}
                        {m.status === "interrupted" && (
                          <small className="fk-interrupted">任务已中断</small>
                        )}
                        <MessageActions
                          message={m}
                          source={retrySource(current.messages, i)}
                          alternateModel={alternateImageModel(
                            m,
                            snapshot?.models || [],
                            model,
                          )}
                          disabled={busy || working || phase === "boot"}
                          onSend={(request, overrideModel) =>
                            void send(request, overrideModel)
                          }
                        />
                        {m.content && m.role === "assistant" && (
                          <button
                            className="fk-copy"
                            aria-label="复制回复"
                            onClick={() =>
                              void navigator.clipboard.writeText(m.content)
                            }
                          >
                            <Icon name="copy" />
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })
              )}
              <div ref={bottom} />
            </div>
          </div>
          <div className="fk-composer-wrap">
            {!settings && alert}
            {approval && (
              <div
                className="fk-approval"
                role="alertdialog"
                aria-label="操作授权"
              >
                <strong>需要你确认：{approval.operation}</strong>
                <pre>{operationText(approval.detail || "")}</pre>
                <div>
                  <button
                    onClick={() =>
                      void action(async () => {
                        await invoke("flow_control", {
                          runId: activeRun?.id,
                          message: { id: approval.id, allow: false },
                        });
                        setApproval(null);
                      })
                    }
                  >
                    拒绝
                  </button>
                  <button
                    className="fk-primary"
                    onClick={() =>
                      void action(async () => {
                        await invoke("flow_control", {
                          runId: activeRun?.id,
                          message: { id: approval.id, allow: true },
                        });
                        setApproval(null);
                      })
                    }
                  >
                    仅允许这一次
                  </button>
                </div>
              </div>
            )}
            {phase === "boot" && (
              <div className="fk-home-notice" role="status">
                {bootText} · {progress}%
              </div>
            )}
            {bootError && (
              <div className="fk-alert error" role="alert">
                {bootError}
                <button onClick={() => void initialize()}>重新检查</button>
              </div>
            )}
            {phase === "chat" && !snapshot?.activated && (
              <div className="fk-home-notice">
                添加卡密后即可开始对话，你也可以先浏览主页和设置。
                <button
                  onClick={() => {
                    setSettings("卡密兑换");
                    setCardEditor(true);
                  }}
                >
                  兑换卡密
                </button>
              </div>
            )}
            <ChatComposer
              draft={draft}
              busy={busy}
              locked={working || phase === "boot"}
              model={model}
              models={snapshot?.models || []}
              effort={effort}
              permission={permission}
              onPermission={(value) =>
                void action(() => changePermission(value))
              }
              hasImages={!!images.length || !!files.length}
              onPaste={(event) => {
                const items = Array.from(event.clipboardData.items || [])
                  .filter((item) => item.type.startsWith("image/"))
                  .map((item) => item.getAsFile())
                  .filter((file): file is File => !!file);
                const files = items.length
                  ? items
                  : Array.from(event.clipboardData.files || []).filter((file) =>
                      file.type.startsWith("image/"),
                    );
                if (!files.length) return;
                event.preventDefault();
                void action(async () => {
                  if (images.length + files.length > 4)
                    throw new Error("每次最多添加 4 张图片");
                  const ids: string[] = [];
                  for (const file of files) {
                    if (file.size > 10 * 1024 * 1024)
                      throw new Error("单张图片不能超过 10 MiB");
                    const data = await new Promise<string>(
                      (resolve, reject) => {
                        const reader = new FileReader();
                        reader.onload = () => resolve(String(reader.result));
                        reader.onerror = reject;
                        reader.readAsDataURL(file);
                      },
                    );
                    ids.push(
                      await invoke<string>("flow_image_paste", { data }),
                    );
                  }
                  setImages((v) => [...v, ...ids]);
                  setAttachmentOrder((items) => [
                    ...items,
                    ...ids.map((id) => ({ type: "image" as const, id })),
                  ]);
                });
              }}
              onDraft={setDraft}
              onModel={setModel}
              onEffort={setEffort}
              onSend={() => void send()}
              onStop={() =>
                void invoke("flow_control", {
                  runId: activeRun?.id,
                  message: { type: "cancel" },
                }).catch((e) => setError(String(e)))
              }
              onAttach={() => void action(attach)}
              attachments={
                <>
                  {!!files.length && (
                    <div
                      className="fk-file-attachments"
                      role="group"
                      aria-label="待发送文件"
                    >
                      {files.map((file) => (
                        <div className="fk-file-chip" key={file.id}>
                          <Icon name="attach" />
                          <span title={file.name}>
                            {file.name}
                            <small>{Math.ceil(file.size / 1024)} KB</small>
                          </span>
                          <button
                            aria-label={`移除文件 ${file.name}`}
                            disabled={busy || working}
                            onClick={() => {
                              setFiles((items) =>
                                items.filter((item) => item.id !== file.id),
                              );
                              setAttachmentOrder((items) =>
                                items.filter(
                                  (item) =>
                                    item.type !== "file" || item.id !== file.id,
                                ),
                              );
                            }}
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  {!!images.length && (
                    <div
                      className="fk-image-attachments"
                      role="group"
                      aria-label="待发送图片"
                    >
                      {images.map((id) => (
                        <div key={id}>
                          <AttachedImage id={id} />
                          <button
                            aria-label="移除图片"
                            title="移除图片"
                            disabled={busy || working}
                            onClick={() => {
                              setImages((v) => v.filter((item) => item !== id));
                              setAttachmentOrder((items) =>
                                items.filter(
                                  (item) =>
                                    item.type !== "image" || item.id !== id,
                                ),
                              );
                            }}
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              }
            />
            <p className="fk-composer-note">
              Enter 发送 · Shift + Enter 换行 · Ctrl + Shift + M
              选择模型与推理强度
            </p>
          </div>
        </main>
      </div>
      {settings && (
        <div
          className="fk-modal-backdrop"
          inert={cardEditor || undefined}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setSettings("");
              closeCardEditor();
            }
          }}
        >
          <section
            className="fk-settings"
            role="dialog"
            aria-modal="true"
            aria-label="FlowKey 设置"
          >
            <nav>
              <h2>设置</h2>
              {[
                "使用统计",
                "卡密兑换",
                "提示词管理",
                "Skill 市场",
                "软件升级",
                "通用与关于",
              ].map((s) => (
                <button
                  key={s}
                  className={settings === s ? "active" : ""}
                  onClick={() => {
                    closeCardEditor();
                    setSettings(s);
                    setError("");
                    setNotice("");
                  }}
                >
                  {s}
                </button>
              ))}
              <div className="fk-settings-brand">
                <Mark small />
                FlowKey
              </div>
            </nav>
            <div className="fk-settings-content">
              <header>
                <h2>{settings}</h2>
                <button
                  className="fk-icon"
                  aria-label="关闭设置"
                  onClick={() => {
                    setSettings("");
                    closeCardEditor();
                  }}
                >
                  <Icon name="close" />
                </button>
              </header>
              {!cardEditor && alert}
              {settings === "使用统计" && (
                <>
                  <p className="fk-note">
                    仅包含本程序记录的调用，不显示金额。中断任务的用量可能不完整。
                  </p>
                  <div className="fk-tabs">
                    {[1, 7, 30].map((d) => (
                      <button
                        className={days === d ? "active" : ""}
                        key={d}
                        onClick={() => setDays(d)}
                      >
                        {d === 1 ? "近 24 小时" : `近 ${d} 天`}
                      </button>
                    ))}
                  </div>
                  <div className="fk-stat-grid">
                    {[
                      ["输入 Token", usage.reduce((a, v) => a + v.input, 0)],
                      ["输出 Token", usage.reduce((a, v) => a + v.output, 0)],
                      ["任务数", usage.reduce((a, v) => a + v.tasks, 0)],
                    ].map(([label, n]) => (
                      <div key={String(label)}>
                        <span>{label}</span>
                        <strong>{Number(n).toLocaleString()}</strong>
                      </div>
                    ))}
                  </div>
                  <table className="fk-table">
                    <thead>
                      <tr>
                        <th>模型</th>
                        <th>缓存读取</th>
                        <th>任务</th>
                        <th>用量不完整</th>
                      </tr>
                    </thead>
                    <tbody>
                      {usage.map((u) => (
                        <tr key={u.model}>
                          <td>{u.model}</td>
                          <td>{u.cached.toLocaleString()}</td>
                          <td>{u.tasks}</td>
                          <td>{u.incomplete || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!usage.length && (
                    <div className="fk-empty">
                      还没有使用记录，开始第一条对话吧。
                    </div>
                  )}
                </>
              )}
              {settings === "卡密兑换" && (
                <>
                  <div className="fk-settings-toolbar">
                    <p className="fk-note">
                      选择一张卡片开始使用，卡密加密保存在本机。
                    </p>
                    <button
                      className="fk-icon"
                      aria-label="添加卡密"
                      disabled={anyBusy || working || activating}
                      onClick={() => {
                        closeCardEditor();
                        setCardImage(((snapshot?.cards?.length || 0) % 6) + 1);
                        setCardEditor(true);
                      }}
                    >
                      <Icon name="plus" />
                    </button>
                  </div>
                  <div className="fk-card-list" aria-label="已兑换卡密">
                    {snapshot?.cards?.map((entry) => (
                      <article
                        className={`fk-credit-card ${entry.selected ? "selected" : ""}`}
                        key={entry.id}
                      >
                        <img
                          className="fk-card-art"
                          src={
                            cardImages[(entry.image || 1) - 1] || cardImages[0]
                          }
                          alt=""
                        />
                        <button
                          className="fk-card-select"
                          aria-label={`使用 ${entry.label}`}
                          aria-pressed={entry.selected}
                          disabled={
                            anyBusy || working || activating || entry.selected
                          }
                          onClick={() =>
                            void action(async () => {
                              const data = await invoke<{
                                models: string[];
                                cards: CardEntry[];
                              }>("flow_card_select", { id: entry.id });
                              applyCards(data);
                              setNotice(`已切换到${entry.label}`);
                            })
                          }
                        >
                          <span className="fk-card-check">
                            {entry.selected && <Icon name="check" />}
                          </span>
                          <strong>{entry.label}</strong>
                          <small>
                            {entry.quota != null
                              ? `额度 ${entry.quota}`
                              : "额度未提供"}
                          </small>
                        </button>
                        <div className="fk-card-actions">
                          <span>
                            {entry.selected ? "当前使用" : "点击卡片切换"}
                          </span>
                          <button
                            disabled={anyBusy || working || activating}
                            onClick={() =>
                              void action(async () => {
                                const value = await invoke<string>(
                                  "flow_card_read",
                                  { id: entry.id },
                                );
                                setEditingCard(entry.id);
                                setCard(value);
                                setCardImage(entry.image || 1);
                                setShowCard(false);
                                setCardEditor(true);
                              })
                            }
                          >
                            编辑
                          </button>
                          <button
                            disabled={anyBusy || working || activating}
                            onClick={() =>
                              void action(async () => {
                                if (
                                  !(await confirm(
                                    `从本机删除“${entry.label}”？删除后可重新添加。`,
                                    { title: "删除卡密", kind: "warning" },
                                  ))
                                )
                                  return;
                                const data = await invoke<{
                                  models: string[];
                                  cards: CardEntry[];
                                }>("flow_card_delete", { id: entry.id });
                                applyCards(data);
                                closeCardEditor();
                                setNotice("卡密已删除");
                              })
                            }
                          >
                            删除
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                  {!snapshot?.cards?.length && (
                    <div className="fk-empty">
                      还没有卡密，点击右上角加号添加。
                    </div>
                  )}
                  <p className="fk-note">卡面额度来自卡密，仅表示初始额度。</p>
                </>
              )}
              {settings === "提示词管理" && (
                <>
                  <div className="fk-settings-toolbar">
                    <p className="fk-note">
                      保存常用指令，让每次工作更顺手。
                      {instruction && (
                        <button onClick={() => setInstruction("")}>
                          停用当前提示词
                        </button>
                      )}
                    </p>
                    <button
                      className="fk-primary"
                      onClick={() =>
                        setPromptEdit({ id: uid(), title: "", content: "" })
                      }
                    >
                      新建提示词
                    </button>
                  </div>
                  <div className="fk-prompt-file-actions">
                    <button
                      disabled={working}
                      onClick={() =>
                        void action(async () => {
                          const path = await open({
                            multiple: false,
                            filters: [
                              { name: "提示词 JSON", extensions: ["json"] },
                            ],
                          });
                          if (typeof path === "string") {
                            const result = await invoke<{ prompts: Prompt[] }>(
                              "flow_prompt_file",
                              { path, export: false },
                            );
                            setPrompts((p) => [...result.prompts, ...p]);
                            setNotice(
                              `已导入 ${result.prompts.length} 条提示词`,
                            );
                          }
                        })
                      }
                    >
                      导入 JSON
                    </button>
                    <button
                      disabled={working || !prompts.length}
                      onClick={() =>
                        void action(async () => {
                          const path = await saveFile({
                            defaultPath: "FlowKey-prompts.json",
                            filters: [
                              { name: "提示词 JSON", extensions: ["json"] },
                            ],
                          });
                          if (path) {
                            await invoke("flow_prompt_file", {
                              path,
                              export: true,
                            });
                            setNotice("提示词已导出");
                          }
                        })
                      }
                    >
                      导出 JSON
                    </button>
                  </div>
                  {promptEdit && (
                    <form
                      className="fk-editor"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void action(savePrompt);
                      }}
                    >
                      <input
                        aria-label="提示词名称"
                        placeholder="提示词名称"
                        required
                        value={promptEdit.title}
                        maxLength={100}
                        onChange={(e) =>
                          setPromptEdit({
                            ...promptEdit,
                            title: e.target.value,
                          })
                        }
                      />
                      <textarea
                        aria-label="提示词内容"
                        placeholder="输入提示词内容…"
                        rows={7}
                        required
                        value={promptEdit.content}
                        onChange={(e) =>
                          setPromptEdit({
                            ...promptEdit,
                            content: e.target.value,
                          })
                        }
                      />
                      <div>
                        <button
                          type="button"
                          onClick={() => setPromptEdit(null)}
                        >
                          取消
                        </button>
                        <button className="fk-primary" disabled={working}>
                          保存
                        </button>
                      </div>
                    </form>
                  )}
                  {prompts.map((p) => (
                    <div className="fk-library-card" key={p.id}>
                      <strong>{p.title}</strong>
                      <p>{p.content.slice(0, 160)}</p>
                      <div>
                        <button
                          disabled={busy}
                          onClick={() => {
                            setInstruction(p.content);
                            setNotice("已应用提示词，将用于新建对话");
                          }}
                        >
                          应用到新对话
                        </button>
                        <button onClick={() => setPromptEdit(p)}>编辑</button>
                        <button
                          onClick={() =>
                            void action(async () => {
                              await invoke("flow_delete", {
                                kind: "prompt",
                                id: p.id,
                              });
                              setPrompts((v) => v.filter((x) => x.id !== p.id));
                            })
                          }
                        >
                          删除
                        </button>
                      </div>
                    </div>
                  ))}
                  {!prompts.length && !promptEdit && (
                    <div className="fk-empty">
                      把常用的工作方式，保存成一条提示词。
                    </div>
                  )}
                </>
              )}
              {settings === "Skill 市场" && (
                <>
                  <p className="fk-note">
                    扩展 FlowKey
                    的工作能力。技能仅安装到本程序；启用前请核对来源和内容。
                  </p>
                  <div className="fk-skill-search">
                    <input
                      aria-label="技能仓库"
                      value={repo}
                      onChange={(e) => setRepo(e.target.value)}
                      placeholder="owner/repo"
                    />
                    <button
                      disabled={working}
                      onClick={() =>
                        void action(async () =>
                          setDiscovery(
                            await invoke("flow_skill_discover", { repo }),
                          ),
                        )
                      }
                    >
                      {working ? "读取中…" : "发现技能"}
                    </button>
                    <button
                      disabled={working || anyBusy}
                      onClick={() => void action(importSkill)}
                    >
                      导入 ZIP
                    </button>
                  </div>
                  {discovery && (
                    <div className="fk-discovery">
                      <h3>发现 · {discovery.paths.length} 个技能</h3>
                      {discovery.paths.map((path) => (
                        <div key={path}>
                          <span>{path.split("/").at(-1)}</span>
                          <button
                            disabled={working || anyBusy}
                            onClick={() =>
                              void action(async () => {
                                const result = await invoke<{
                                  skills: Skill[];
                                }>("flow_skill_install", {
                                  repo: discovery.repo,
                                  sha: discovery.sha,
                                  path,
                                });
                                setSkills(result.skills);
                                setNotice(
                                  "技能已加入技能库，启用后将在新任务中生效",
                                );
                              })
                            }
                          >
                            安装
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  <h3>已安装</h3>
                  {skills.map((s) => (
                    <div className="fk-library-card" key={s.id}>
                      <strong>{s.id}</strong>
                      <p>{s.description.slice(0, 240)}</p>
                      <div>
                        <button
                          disabled={working || anyBusy}
                          onClick={() =>
                            void action(async () =>
                              setSkills(
                                await invoke("flow_skill_toggle", {
                                  id: s.id,
                                  enabled: !s.enabled,
                                }),
                              ),
                            )
                          }
                        >
                          {s.enabled ? "停用" : "启用"}
                        </button>
                        <button
                          disabled={working || anyBusy || s.enabled}
                          onClick={() =>
                            void action(async () =>
                              setSkills(
                                await invoke("flow_skill_remove", { id: s.id }),
                              ),
                            )
                          }
                        >
                          卸载
                        </button>
                      </div>
                    </div>
                  ))}
                  {!skills.length && (
                    <div className="fk-empty">
                      还没有安装技能。网络不可用时，也可以导入 ZIP。
                    </div>
                  )}
                </>
              )}
              {settings === "软件升级" && (
                <>
                  <h3>FlowKey 软件升级</h3>
                  <p className="fk-note">
                    当前版本 {snapshot?.version} · Windows x64
                  </p>
                  <p className="fk-note">
                    从 FlowKey 官方 Gitee 发布仓库获取新版本。
                  </p>
                  <div className="fk-setting-row">
                    <span>软件更新</span>
                    <button
                      disabled={working}
                      onClick={() =>
                        void action(async () => {
                          setRelease(null);
                          const result = await invoke<{
                            available: boolean;
                            version: string;
                            notes: string;
                          }>("flow_check_update");
                          setRelease(result);
                          setNotice(
                            result.available
                              ? `发现新版本 ${result.version}`
                              : "当前已是最新版本",
                          );
                        })
                      }
                    >
                      {working ? "检查中…" : "检查更新"}
                    </button>
                  </div>
                  {release?.available && (
                    <div className="fk-library-card">
                      <strong>FlowKey {release.version}</strong>
                      <p>{release.notes}</p>
                      <button
                        onClick={() =>
                          void action(async () => {
                            await invoke("flow_open_release", {
                              version: release.version,
                            });
                          })
                        }
                      >
                        下载更新
                      </button>
                      <p className="fk-note">
                        下载后运行安装包完成更新，本机聊天记录保留。
                      </p>
                    </div>
                  )}
                  <button
                    disabled={working}
                    onClick={() =>
                      void action(async () => {
                        await invoke("flow_open_latest_release");
                      })
                    }
                  >
                    打开发布页
                  </button>
                  <p className="fk-note">
                    下载 Windows 安装包后，先结束正在进行的任务并退出
                    FlowKey，再运行安装包。聊天记录、卡密和设置会保留。
                  </p>
                </>
              )}
              {settings === "通用与关于" && (
                <>
                  <div className="fk-about">
                    <Mark />
                    <h1>FlowKey</h1>
                    <p>让想法，变成现实。</p>
                    <small>
                      版本 {snapshot?.version} · 运行组件{" "}
                      {snapshot?.runtimeVersion}
                    </small>
                  </div>
                  <h3 className="fk-window-heading">窗口与启动</h3>
                  <div className="fk-window-options">
                    {(
                      [
                        ["autostart", "开机自启"],
                        ["closeToTray", "关闭时最小化到托盘"],
                      ] as const
                    ).map(([name, label]) => (
                      <div className="fk-window-option" key={name}>
                        <span>
                          {label}
                          {name === "closeToTray" && (
                            <span
                              className="fk-option-help"
                              title="关闭窗口后仍在后台运行。点击托盘图标恢复窗口，或右键选择退出 FlowKey。"
                              aria-label="托盘说明"
                            >
                              ⓘ
                            </span>
                          )}
                        </span>
                        <button
                          className="fk-toggle"
                          role="switch"
                          aria-label={label}
                          aria-checked={windowPreferences?.[name] || false}
                          disabled={working || !windowPreferences}
                          onClick={() =>
                            void action(async () => {
                              const data = await invoke<{
                                autostart: boolean;
                                closeToTray: boolean;
                              }>("flow_window_preference_set", {
                                name,
                                enabled: !windowPreferences?.[name],
                              });
                              setWindowPreferences(data);
                            })
                          }
                        >
                          <span />
                        </button>
                      </div>
                    ))}
                  </div>
                  <label className="fk-setting-row">
                    外观
                    <select
                      aria-label="外观"
                      value={theme}
                      onChange={(e) => setTheme(e.target.value)}
                    >
                      <option value="light">浅色</option>
                      <option value="dark">深色</option>
                    </select>
                  </label>
                  <div className="fk-setting-row">
                    <span>
                      运行组件
                      <span className="fk-note">
                        随安装包离线提供，无需 Node.js
                      </span>
                    </span>
                    <button
                      disabled={busy}
                      onClick={() => {
                        setSettings("");
                        void initialize();
                      }}
                    >
                      检查与修复
                    </button>
                  </div>
                  <p className="fk-note">
                    本机对话与应用配置独立保存。退出不会删除工作文件夹。
                  </p>
                </>
              )}
            </div>
          </section>
        </div>
      )}
      {cardEditor && (
        <div
          className="fk-modal-backdrop fk-card-editor-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !activating)
              closeCardEditor();
          }}
        >
          <section
            className="fk-card-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={editingCard ? "编辑卡密" : "添加卡密"}
            onKeyDown={(event) => {
              if (event.key !== "Tab") return;
              const elements = Array.from(
                event.currentTarget.querySelectorAll<HTMLElement>(
                  "button:not(:disabled), input:not(:disabled)",
                ),
              );
              const first = elements[0],
                last = elements.at(-1);
              if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last?.focus();
              } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first?.focus();
              }
            }}
          >
            <header>
              <h2>{editingCard ? "编辑卡密" : "添加卡密"}</h2>
              <button
                className="fk-icon"
                aria-label="关闭卡密弹窗"
                disabled={activating}
                onClick={closeCardEditor}
              >
                <Icon name="close" />
              </button>
            </header>
            {alert}
            {activationForm}
          </section>
        </div>
      )}
    </div>
  );
}
