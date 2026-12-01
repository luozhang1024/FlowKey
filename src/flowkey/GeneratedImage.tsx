import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { GeneratedImage } from "./types";

export function GeneratedImagePreview({
  image,
  active,
  startedAt,
  status,
}: {
  image: GeneratedImage;
  active: boolean;
  startedAt?: number;
  status?: string;
}) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [ratio, setRatio] = useState(1);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!active || !startedAt) return;
    const tick = () =>
      setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [active, startedAt]);
  useEffect(() => {
    let mounted = true;
    setUrl("");
    setError("");
    setLoaded(false);
    setRatio(1);
    if (image.imageId)
      void invoke<string>("flow_image_read", { id: image.imageId })
        .then((data) => {
          if (mounted) setUrl(data);
        })
        .catch((reason) => {
          if (mounted) setError(String(reason));
        });
    return () => {
      mounted = false;
    };
  }, [image.imageId]);
  const failed =
    image.status === "failed" || (image.status === "running" && !active);
  const preparing = image.id === "pending-image";
  const label = preparing ? status || "正在准备图片素材…" : "正在生成图片";
  return (
    <div className="fk-generated-image">
      {error || failed ? (
        <div className="fk-image-failure" role="alert">
          {error || image.error || "图片生成已中断，请重试"}
        </div>
      ) : (
        <>
          {!loaded && (
            <div
              className="fk-image-generation-label"
              role={loaded ? undefined : "status"}
              aria-label={
                loaded
                  ? undefined
                  : image.status === "running"
                    ? label
                    : "正在加载图片"
              }
            >
              {loaded
                ? ""
                : image.status === "running"
                  ? label
                  : "正在加载图片"}
              {!loaded &&
                active &&
                image.status === "running" &&
                elapsed >= 30 && (
                  <div className="fk-note">
                    已等待 {Math.floor(elapsed / 60)} 分 {elapsed % 60} 秒
                    {elapsed >= 60
                      ? "，可以随时停止；若服务持续无响应，会自动结束等待。"
                      : ""}
                  </div>
                )}
            </div>
          )}
          <div
            className={`fk-image-frame${loaded ? " is-loaded" : ""}`}
            style={
              loaded
                ? {
                    width: `min(100%, ${Math.min(420, 600 * ratio)}px)`,
                    aspectRatio: String(ratio),
                  }
                : undefined
            }
          >
            {!loaded && (
              <div className="fk-image-placeholder" aria-hidden="true">
                <svg viewBox="0 0 32 32" width="32" height="32" fill="none">
                  <rect
                    x="5"
                    y="5"
                    width="22"
                    height="22"
                    rx="5"
                    stroke="currentColor"
                    strokeWidth="1.5"
                  />
                  <circle cx="12" cy="12" r="2" fill="currentColor" />
                  <path
                    d="m7 24 7-8 4 4 3-3 5 7"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>
            )}
            {url && (
              <img
                src={url}
                alt="生成的图片"
                onLoad={(event) => {
                  const { naturalWidth, naturalHeight } = event.currentTarget;
                  setRatio(
                    naturalWidth > 0 && naturalHeight > 0
                      ? naturalWidth / naturalHeight
                      : 1,
                  );
                  setLoaded(true);
                }}
                onError={() => setError("图片加载失败")}
                style={{ opacity: loaded ? 1 : 0 }}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}
