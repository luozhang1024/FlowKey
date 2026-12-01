import type { Message } from "./types";

export function alternateImageModel(
  message: Message,
  available: string[],
  selected: string,
): string | undefined {
  const error = [
    message.error,
    ...(message.generatedImages?.map((image) => image.error) || []),
  ].join(" ");
  if (
    message.role !== "assistant" ||
    !/429|too many requests|rate.?limit|限流/i.test(error)
  )
    return;
  const failedModel = message.model || selected;
  if (!/^gpt-image(?:-|$)/i.test(failedModel)) return;
  const candidates = available.filter(
    (model) => /^gpt-image(?:-|$)/i.test(model) && model !== failedModel,
  );
  return candidates.includes("gpt-image-2") ? "gpt-image-2" : candidates[0];
}

// Route this turn only; the conversation's selected chat model stays unchanged.
export function modelForTurn(
  selected: string,
  available: string[],
  text: string,
  history: Message[] = [],
): string {
  if (
    /^gpt-image(?:-|$)/i.test(selected) ||
    !expectsGeneratedImage(text, history)
  )
    return selected;
  const images = available.filter((model) => /^gpt-image(?:-|$)/i.test(model));
  return (
    images.sort((a, b) => b.localeCompare(a, "en", { numeric: true }))[0] ||
    selected
  );
}

// Reserve the image card before native generation events arrive, including
// short follow-up requests that refer to a previous drawing.
export function expectsGeneratedImage(
  text: string,
  history: Message[] = [],
): boolean {
  const request = text.trim();
  if (
    /(?:生成|制作|画|写).{0,12}(?:代码|PPT|ppt|表格|文档|流程图|架构图|思维导图)/.test(
      request,
    )
  )
    return false;
  const imageWords =
    /图片|图像|插画|简笔画|素描|油画|水彩|漫画|头像|壁纸|海报|照片|张图|幅图|绘画|生图|画图|出图/;
  const create = /生成|绘制|制作|画|重画|再来|换成|改成|做|来一|帮我/;
  const direct =
    (imageWords.test(request) && create.test(request)) ||
    /(?:画|绘制)(?:一|个|只|张|幅|点|下|小|大|猫|狗|人|条|匹|头|朵|棵|座|辆|艘|出)/.test(
      request,
    ) ||
    /(?:generate|draw|create|paint|render)\b[\s\S]*\b(?:image|picture|illustration|photo|portrait|drawing|artwork)/i.test(
      request,
    );
  if (direct) return true;
  const previous = history.slice(-6);
  const drawingConversation = previous.some(
    (message) =>
      !!message.generatedImages?.length ||
      (message.role === "user" && imageWords.test(message.content)),
  );
  return (
    drawingConversation &&
    /生成|画|再来|换成|改成|换一|另一|重新|继续|小猫|小狗/.test(request)
  );
}
