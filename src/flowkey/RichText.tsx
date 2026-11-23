import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";

function isResultTarget(target: string) {
  return (
    !/^(?:[a-z][a-z\d+.-]*):/i.test(target) ||
    /^(?:https?:\/\/|file:\/\/|[a-z]:[\\/])/i.test(target)
  );
}

function ResultLink({
  target,
  children,
  cwd,
}: {
  target: string;
  children: React.ReactNode;
  cwd?: string;
}) {
  const [error, setError] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const local = !/^https?:\/\//i.test(target);
  useEffect(() => {
    if (!menu) return;
    menuRef.current?.querySelector("button")?.focus();
    const close = (event: Event) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenu(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(null);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", close);
    document.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", close);
      document.removeEventListener("scroll", close, true);
    };
  }, [menu]);
  const action = async (kind: "open" | "reveal" | "copy") => {
    setMenu(null);
    setError("");
    try {
      if (kind === "copy") {
        const path = local
          ? await invoke<string>("flow_result_path", {
              target,
              cwd: cwd || null,
            })
          : target;
        await navigator.clipboard.writeText(path);
      } else {
        await invoke("flow_open_result", {
          target,
          cwd: cwd || null,
          ...(kind === "reveal" ? { action: "reveal" } : {}),
        });
      }
    } catch (reason) {
      setError(`操作失败：${String(reason)}`);
    }
  };
  return (
    <>
      <a
        className="fk-result-link"
        href={target}
        title={`打开：${target}`}
        onContextMenu={(event) => {
          event.preventDefault();
          setMenu({
            x: Math.max(8, Math.min(event.clientX, window.innerWidth - 232)),
            y: Math.max(8, Math.min(event.clientY, window.innerHeight - 140)),
          });
        }}
        onClick={(event) => {
          event.preventDefault();
          setError("");
          void invoke("flow_open_result", { target, cwd: cwd || null }).catch(
            (reason: unknown) => setError(`无法打开：${String(reason)}`),
          );
        }}
      >
        {children}
      </a>
      {menu &&
        createPortal(
          <div
            ref={menuRef}
            className="fk-result-menu"
            role="menu"
            aria-label="文件操作"
            style={{ left: menu.x, top: menu.y }}
            onContextMenu={(e) => e.preventDefault()}
            onKeyDown={(event) => {
              if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key))
                return;
              event.preventDefault();
              const buttons = Array.from(
                event.currentTarget.querySelectorAll("button"),
              );
              const index = buttons.indexOf(
                document.activeElement as HTMLButtonElement,
              );
              buttons[
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? buttons.length - 1
                    : (index +
                        (event.key === "ArrowDown" ? 1 : -1) +
                        buttons.length) %
                      buttons.length
              ]?.focus();
            }}
          >
            <button role="menuitem" onClick={() => void action("open")}>
              {local ? "打开文件" : "打开链接"}
            </button>
            <button role="menuitem" onClick={() => void action("copy")}>
              {local ? "复制路径" : "复制链接"}
            </button>
            {local && (
              <button role="menuitem" onClick={() => void action("reveal")}>
                在资源管理器中打开
              </button>
            )}
          </div>,
          document.body,
        )}
      {error && (
        <span className="fk-link-error" role="alert">
          {error}
        </span>
      )}
    </>
  );
}

export function ResultImage({
  target,
  cwd,
  alt = "生成的图片",
}: {
  target: string;
  cwd?: string;
  alt?: string;
}) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setUrl("");
    setError("");
    if (/^https:\/\//i.test(target)) setUrl(target);
    else
      void invoke<string>("flow_result_image", { target, cwd: cwd || null })
        .then((data) => {
          if (active) setUrl(data);
        })
        .catch((reason) => {
          if (active) setError(String(reason));
        });
    return () => {
      active = false;
    };
  }, [target, cwd]);
  return (
    <span className="fk-result-image">
      {error ? (
        <span role="alert">图片无法显示：{error}</span>
      ) : url ? (
        <img src={url} alt={alt} onError={() => setError("图片加载失败")} />
      ) : (
        <span className="fk-image-placeholder" role="status">
          正在加载图片…
        </span>
      )}
      <ResultLink target={target} cwd={cwd}>
        {alt}
      </ResultLink>
    </span>
  );
}

function InlineText({ text, cwd }: { text: string; cwd?: string }) {
  const tokens = text.split(
    /(!?\[[^\]\n]*\]\((?:<[^>\n]+>|(?:[^()\n]|\([^()\n]*\))+)\)|`[^`]+`|\*\*[^*]+\*\*|https?:\/\/[^\s<>`]+|(?:[a-zA-Z]:[\\/]|\\\\)[^\s<>"`，。；！？、（）【】]+)/g,
  );
  return (
    <>
      {tokens.map((token, i) => {
        const markdown = /^!?\[([^\]\n]*)\]\((.*)\)$/.exec(token);
        if (markdown) {
          const target = markdown[2].replace(/^<(.*)>$/, "$1");
          if (token.startsWith("!") && isResultTarget(target))
            return (
              <ResultImage
                key={i}
                target={target}
                cwd={cwd}
                alt={markdown[1] || "生成的图片"}
              />
            );
          return isResultTarget(target) ? (
            <ResultLink key={i} target={target} cwd={cwd}>
              {markdown[1].replace(/`/g, "")}
            </ResultLink>
          ) : (
            <React.Fragment key={i}>{markdown[1]}</React.Fragment>
          );
        }
        if (token.startsWith("**"))
          return (
            <strong key={i}>
              <InlineText text={token.slice(2, -2)} cwd={cwd} />
            </strong>
          );
        if (token.startsWith("`")) {
          const value = token.slice(1, -1);
          const path =
            /^(?:[a-z]:[\\/]|\\\\|file:\/\/|\.{0,2}\/)/i.test(value) ||
            /^[^\s<>:]+\.[a-z\d]{1,12}(?::\d+(?::\d+)?)?$/i.test(value);
          return (
            <code key={i}>
              {path ? (
                <ResultLink target={value} cwd={cwd}>
                  {value}
                </ResultLink>
              ) : (
                value
              )}
            </code>
          );
        }
        if (/^(?:https?:\/\/|[a-z]:[\\/]|\\\\)/i.test(token)) {
          const target = token.replace(/[.,;!?，。；！？)\]]+$/, "");
          return (
            <React.Fragment key={i}>
              <ResultLink target={target} cwd={cwd}>
                {target}
              </ResultLink>
              {token.slice(target.length)}
            </React.Fragment>
          );
        }
        return token;
      })}
    </>
  );
}

export function RichText({ text, cwd }: { text: string; cwd?: string }) {
  return (
    <>
      {text
        .replace(/\r\n?/g, "\n")
        .split(/(```[\s\S]*?```)/g)
        .map((part, i) => {
          if (part.startsWith("```")) {
            const code = part.slice(3, -3);
            const split = code.indexOf("\n");
            return (
              <div className="fk-code" key={i}>
                <header>
                  {split >= 0 ? code.slice(0, split) : "代码"}
                  <button
                    onClick={() =>
                      void navigator.clipboard.writeText(
                        split >= 0 ? code.slice(split + 1) : code,
                      )
                    }
                  >
                    复制
                  </button>
                </header>
                <pre>
                  {(split >= 0 ? code.slice(split + 1) : code).replace(
                    /\n$/,
                    "",
                  )}
                </pre>
              </div>
            );
          }
          const prose = part.trim();
          if (!prose) return null;
          return (
            <div className="fk-prose" key={i}>
              {prose.split(/\n[ \t]*\n+/).map((paragraph, block) => (
                <div className="fk-paragraph" key={block}>
                  {paragraph.split("\n").map((line, j) => {
                    const content = (
                      <InlineText
                        text={line.replace(/^#{1,3} /, "")}
                        cwd={cwd}
                      />
                    );
                    return /^#{1,3} /.test(line) ? (
                      <h3 key={j}>{content}</h3>
                    ) : (
                      <div
                        key={j}
                        className={/^[-*] /.test(line) ? "fk-list-line" : ""}
                      >
                        {content}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          );
        })}
    </>
  );
}
