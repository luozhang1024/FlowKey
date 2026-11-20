import React, { useState } from "react";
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
  return (
    <>
      <a
        className="fk-result-link"
        href={target}
        title={`打开：${target}`}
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
      {error && (
        <span className="fk-link-error" role="alert">
          {error}
        </span>
      )}
    </>
  );
}

function InlineText({ text, cwd }: { text: string; cwd?: string }) {
  const tokens = text.split(
    /(\[[^\]\n]+\]\((?:<[^>\n]+>|(?:[^()\n]|\([^()\n]*\))+)\)|`[^`]+`|\*\*[^*]+\*\*|https?:\/\/[^\s<>`]+|(?:[a-zA-Z]:[\\/]|\\\\)[^\s<>"`，。；！？、（）【】]+)/g,
  );
  return (
    <>
      {tokens.map((token, i) => {
        const markdown = /^\[([^\]\n]+)\]\((.*)\)$/.exec(token);
        if (markdown) {
          const target = markdown[2].replace(/^<(.*)>$/, "$1");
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
