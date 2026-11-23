import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { GeneratedImage } from "./types";

export function GeneratedImagePreview({
  image,
  active,
}: {
  image: GeneratedImage;
  active: boolean;
}) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let mounted = true;
    setUrl("");
    setError("");
    setLoaded(false);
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
  return (
    <div className="fk-generated-image">
      {error || failed ? (
        <div className="fk-image-failure" role="alert">
          {error || image.error || "图片生成已中断，请重试"}
        </div>
      ) : (
        <>
          <div
            className="fk-image-generation-label"
            role={loaded ? undefined : "status"}
            aria-label={loaded ? undefined : "正在生成图片"}
          >
            {loaded
              ? ""
              : image.status === "running"
                ? "正在生成图片"
                : "正在加载图片"}
          </div>
          <div className={`fk-image-frame${loaded ? " is-loaded" : ""}`}>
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
                onLoad={() => setLoaded(true)}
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
