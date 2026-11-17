import { Service, ToolId } from "../shared/types";
import { serviceTemplate } from "./catalog";

export const defaultProtocol = (tool: ToolId) =>
  ({
    codex: "responses",
    claude: "anthropic",
    gemini: "gemini",
    harness: "chat",
    opencode: "chat",
    kimi: "anthropic",
    grok: "chat",
    qwen: "chat",
    copilot: "chat",
  })[tool];
export function cliPresets(tool: ToolId) {
  const official = {
    codex: ["OpenAI Official", "openai"],
    claude: ["Claude Official", "anthropic"],
    gemini: ["Gemini Official", "google"],
    harness: ["DeepSeek Official", "deepseek"],
    opencode: ["OpenCode Zen", "custom"],
    kimi: ["Kimi Official", "custom"],
    grok: ["xAI API", "custom"],
    qwen: ["Qwen Official", "custom"],
    copilot: ["GitHub Copilot", "custom"],
  }[tool];
  const entry = serviceTemplate(
    tool,
    official[1] as Service["provider"] & string,
  );
  entry.name = official[0];
  if (tool === "kimi" || tool === "grok" || tool === "qwen") {
    entry.base_url = {
      kimi: "https://api.kimi.com/coding",
      grok: "https://api.x.ai/v1",
      qwen: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    }[tool]!;
    entry.protocol = defaultProtocol(tool);
  }
  if (tool === "opencode") {
    entry.base_url = "https://opencode.ai/zen/v1";
    entry.protocol = "chat";
  }
  const nativeRoot = tool === "claude" || tool === "gemini";
  return [
    {
      id: "custom",
      name: "自定义配置",
      entry: {
        ...serviceTemplate(tool, "custom"),
        protocol: defaultProtocol(tool),
      },
    },
    { id: "official", name: official[0], entry },
    ...(tool === "claude"
      ? [
          {
            id: "anthropic-api",
            name: "Anthropic API",
            entry: { ...entry, name: "Anthropic API" },
          },
        ]
      : []),
    {
      id: "openrouter",
      name: "OpenRouter",
      entry: {
        ...serviceTemplate(tool, "custom"),
        name: "OpenRouter",
        base_url: nativeRoot
          ? "https://openrouter.ai/api"
          : "https://openrouter.ai/api/v1",
        protocol: defaultProtocol(tool),
      },
    },
    {
      id: "therouter",
      name: "TheRouter",
      entry: {
        ...serviceTemplate(tool, "custom"),
        name: "TheRouter",
        base_url: nativeRoot
          ? "https://api.therouter.ai"
          : "https://api.therouter.ai/v1",
        protocol: defaultProtocol(tool),
      },
    },
  ];
}
export function configPreview(service: Service, key: string) {
  const q = (v: string) => JSON.stringify(v);
  const tool = service.tool || "codex";
  if (tool === "codex")
    return [
      {
        name: "config.toml (TOML)",
        text: `forced_login_method = "api"\ncli_auth_credentials_store = "file"\nmodel_provider = "edge"\nmodel = ${q(service.model)}\n\n[model_providers.edge]\nname = "Edge Workbench"\nbase_url = ${q(service.base_url)}\nwire_api = "responses"\nenv_key = "OPENAI_API_KEY"\n`,
      },
      {
        name: "auth.json (JSON) *",
        text: JSON.stringify({ OPENAI_API_KEY: key }, null, 2),
      },
    ];
  const env =
    tool === "claude"
      ? {
          ANTHROPIC_BASE_URL: service.base_url,
          ANTHROPIC_MODEL: service.model,
          ANTHROPIC_API_KEY: key,
        }
      : tool === "gemini"
        ? {
            GOOGLE_GEMINI_BASE_URL: service.base_url,
            GEMINI_API_KEY: key,
            GEMINI_MODEL: service.model,
          }
        : { base_url: service.base_url, model: service.model, api_key: key };
  return [{ name: "连接配置预览 (JSON)", text: JSON.stringify(env, null, 2) }];
}
