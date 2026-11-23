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
  useEffect(() => {
    let mounted = true;
    setUrl("");
    setError("");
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
      ) : url ? (
        <img
          src={url}
          alt="生成的图片"
          onError={() => setError("图片加载失败")}
        />
      ) : (
        <div
          className="fk-image-placeholder"
          role="status"
          aria-label="正在生成图片"
        >
          {image.status === "running" ? "正在生成图片…" : "正在加载图片…"}
        </div>
      )}
    </div>
  );
}
