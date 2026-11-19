import { useEffect, useState } from "react";
import type { WorkStep } from "./types";

export function RunProgress({
  startedAt,
  text,
}: {
  startedAt?: number;
  text: string;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className="fk-work-pending" role="status">
      <span className="fk-shimmer">{text}</span>
      {startedAt && (
        <small aria-hidden="true">
          {Math.max(0, Math.floor((now - startedAt) / 1000))} 秒
        </small>
      )}
    </div>
  );
}

export function WorkSummary({
  steps,
  active,
}: {
  steps: WorkStep[];
  active: boolean;
}) {
  const commands = steps.filter((step) => step.type !== "files");
  const files = new Map<string, NonNullable<WorkStep["files"]>[number]>();
  for (const step of steps) {
    if (step.type === "files" && step.status === "completed")
      for (const file of step.files || []) files.set(file.path, file);
  }
  const live = commands.filter((step) => step.status === "running" && active);
  const finished = commands.filter((step) => !live.includes(step));
  return (
    <>
      {finished.length > 0 && (
        <details className="fk-work-group">
          <summary>
            运行了 {finished.length} 项操作
            {finished.some((step) => step.status === "failed")
              ? " · 有操作失败"
              : ""}
          </summary>
          {finished.map((step) => (
            <WorkStepRow key={step.id} step={step} active={false} />
          ))}
        </details>
      )}
      {live.map((step) => (
        <WorkStepRow key={step.id} step={step} active />
      ))}
      {steps
        .filter((step) => step.type === "files" && step.status !== "completed")
        .map((step) => (
          <WorkStepRow key={step.id} step={step} active={active} />
        ))}
      {files.size > 0 && (
        <div className="fk-file-card">
          <strong>已编辑 {files.size} 个文件</strong>
          <ul className="fk-work-files">
            {[...files.values()].map((file) => (
              <li key={file.path}>
                <code>
                  {file.path}
                  {file.movePath ? ` → ${file.movePath}` : ""}
                </code>
                <span className="fk-file-counts">
                  <b>+{file.added ?? 0}</b> <em>−{file.removed ?? 0}</em>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

const labels = {
  search: ["正在搜索", "已搜索", "搜索"],
  read: ["正在读取", "已读取", "读取文件"],
  list: ["正在查看文件列表", "已查看文件列表", "查看文件列表"],
  command: ["正在运行命令", "已运行命令", "运行命令"],
  files: ["正在更改文件", "已更改文件", "更改文件"],
  tool: ["正在使用工具", "已使用工具", "使用工具"],
};

export function cleanOutput(text: string) {
  // Escape sequences describe terminal colors or cursor movements, not text.
  return text
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "")
    .trim();
}

export function legacySteps(tools: string[]): WorkStep[] {
  const steps = new Map<string, WorkStep>();
  for (const raw of tools) {
    try {
      const item = JSON.parse(raw);
      if (typeof item?.id !== "string") continue;
      const status =
        item.status === "inProgress"
          ? "running"
          : item.status === "declined"
            ? "declined"
            : item.status === "failed" ||
                (typeof item.exitCode === "number" && item.exitCode !== 0)
              ? "failed"
              : "completed";
      if (item.type === "commandExecution") {
        const kind = item.commandActions?.[0]?.type;
        steps.set(item.id, {
          id: item.id,
          type:
            kind === "search"
              ? "search"
              : kind === "read"
                ? "read"
                : kind === "listFiles"
                  ? "list"
                  : "command",
          status,
          command: typeof item.command === "string" ? item.command : undefined,
          output:
            typeof item.aggregatedOutput === "string"
              ? item.aggregatedOutput
              : undefined,
          exitCode:
            typeof item.exitCode === "number" ? item.exitCode : undefined,
        });
      } else if (item.type === "fileChange" && Array.isArray(item.changes)) {
        steps.set(item.id, {
          id: item.id,
          type: "files",
          status,
          files: item.changes.flatMap((change: any) =>
            typeof change?.path === "string"
              ? [
                  {
                    path: change.path,
                    type: change.kind?.type,
                    movePath: change.kind?.move_path,
                  },
                ]
              : [],
          ),
        });
      }
    } catch {
      // Older versions sometimes saved truncated JSON. Leave it out of the conversation.
    }
  }
  return [...steps.values()];
}

export function WorkStepRow({
  step,
  active,
}: {
  step: WorkStep;
  active: boolean;
}) {
  const [running, completed, action] = labels[step.type];
  const live = step.status === "running" && active;
  const title =
    step.status === "completed"
      ? completed
      : step.status === "failed"
        ? `${action}失败`
        : step.status === "declined"
          ? `${action}已拒绝`
          : live
            ? running
            : `${action}未完成`;
  const command = cleanOutput(step.command || "");
  const subject = cleanOutput(step.subject || "") || command;
  const output = cleanOutput(step.output || "");
  const heading = (
    <>
      <span
        className={`fk-work-mark${live ? " is-running" : ""}`}
        aria-hidden="true"
      >
        {live ? "" : step.status === "completed" ? "✓" : "·"}
      </span>
      <span className={`fk-work-title${live ? " fk-shimmer" : ""}`}>
        {title}
      </span>
      {subject && (
        <code className="fk-work-subject" title={subject}>
          {subject}
        </code>
      )}
      {!!step.files?.length && <span>{step.files.length} 个文件</span>}
    </>
  );
  return (
    <div className="fk-work-step">
      {command || output || step.exitCode != null ? (
        <details className="fk-work-details">
          <summary>{heading}</summary>
          {command && <pre>{command}</pre>}
          {output && <pre>{output}</pre>}
          {step.exitCode != null && <small>退出码：{step.exitCode}</small>}
        </details>
      ) : (
        <div className="fk-work-line">{heading}</div>
      )}
      {!!step.files?.length && (
        <ul className="fk-work-files">
          {step.files.map((file, index) => (
            <li key={index}>
              <span>
                {file.movePath
                  ? "移动"
                  : file.type === "add"
                    ? "新增"
                    : file.type === "delete"
                      ? "删除"
                      : "修改"}
              </span>
              <code>
                {file.path}
                {file.movePath ? ` → ${file.movePath}` : ""}
              </code>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
