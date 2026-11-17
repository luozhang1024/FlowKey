export interface PlatformTokens {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

export function paymentQrUrl(value: string) {
  if (/^https:\/\//.test(value)) return value;
  if (/^payments\/manual\/qr\/(wechat|alipay)$/.test(value))
    return `${platform.baseUrl}/${value}`;
  return "";
}

const sessionListeners = new Set<() => void>();
function notifySession() {
  sessionListeners.forEach((listener) => listener());
}
export function subscribePlatformSession(listener: () => void) {
  sessionListeners.add(listener);
  return () => {
    sessionListeners.delete(listener);
  };
}
export function platformSignedIn() {
  return platform.hasSession();
}

export class PlatformApi {
  private tokens: PlatformTokens | null = null;
  private refreshing: Promise<void> | null = null;
  private generation = 0;
  constructor(readonly baseUrl: string) {}
  hasSession() {
    return this.tokens !== null;
  }
  async nativeAuthorization() {
    await this.request("/me");
    if (!this.tokens) throw new Error("请先登录平台账号");
    return {
      baseUrl: this.baseUrl,
      accessToken: this.tokens.access_token,
      clientId: platformDeviceKey(),
    };
  }

  setTokens(tokens: PlatformTokens | null) {
    this.tokens = tokens;
    this.generation++;
    notifySession();
  }

  async request<T>(
    path: string,
    method = "GET",
    body?: unknown,
    totp?: string,
  ): Promise<T> {
    const send = () =>
      fetch(this.baseUrl + path, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(this.tokens
            ? { Authorization: `Bearer ${this.tokens.access_token}` }
            : {}),
          ...(totp ? { "X-Admin-TOTP": totp } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(15000),
        credentials: "omit",
        redirect: "error",
      });
    const sentAccess = this.tokens?.access_token;
    let response = await send();
    if (response.status === 401 && this.tokens && !path.startsWith("/auth/")) {
      if (sentAccess === this.tokens.access_token && !this.refreshing) {
        const generation = this.generation;
        this.refreshing = this.request<PlatformTokens>(
          "/auth/refresh",
          "POST",
          {
            refresh_token: this.tokens.refresh_token,
          },
        )
          .then((tokens) => {
            if (generation === this.generation) this.tokens = tokens;
          })
          .catch((error) => {
            if (generation === this.generation) this.setTokens(null);
            throw error;
          })
          .finally(() => {
            this.refreshing = null;
          });
      }
      await this.refreshing;
      response = await send();
    }
    const value = await response.json().catch(() => null);
    if (response.status === 401 && !path.startsWith("/auth/"))
      this.setTokens(null);
    if (!response.ok)
      throw new Error(
        typeof value?.detail === "string"
          ? value.detail
          : [502, 503, 504].includes(response.status)
            ? "平台服务暂未就绪，请稍后重试。"
            : `请求失败 (${response.status})`,
      );
    if (value === null) throw new Error("平台返回了无效数据，请稍后重试。");
    return value as T;
  }
}

export function platformUrl(value: string): string {
  const url = new URL(value);
  if (
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      )) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "平台地址须使用 HTTPS；本机调试可使用 HTTP。请勿包含账号、查询参数或片段。",
    );
  }
  return url.href.replace(/\/$/, "");
}

export const productionPlatformUrl =
  "https://qmb3568.tail1f3c61.ts.net:8443/api";

export function resolvePlatformUrl(
  stored: string | null,
  explicit: boolean,
  development: boolean,
  configured?: string,
) {
  const fallback =
    configured ||
    (development ? "http://127.0.0.1:8090" : productionPlatformUrl);
  // Migrate the old shipping defaults once. New explicit connections remain respected.
  const legacy = /^http:\/\/(127\.0\.0\.1|localhost):809[01]\/?$/.test(
    stored || "",
  );
  return platformUrl(
    stored && (development || explicit || !legacy) ? stored : fallback,
  );
}

// Tokens live only in memory. Only the public service URL and a non-secret device key persist.
function initialUrl() {
  // Published web pages use their own reverse-proxied API, including changing tunnel domains.
  if (
    typeof window !== "undefined" &&
    !import.meta.env.DEV &&
    /^https?:$/.test(window.location.protocol) &&
    /\/(admin|account)(\.html)?\/?$/.test(window.location.pathname)
  ) {
    return window.location.origin + "/api";
  }
  try {
    const resolved = resolvePlatformUrl(
      window.localStorage.getItem("edge-platform-url"),
      window.localStorage.getItem("edge-platform-url-custom") === "true",
      import.meta.env.DEV,
      import.meta.env.VITE_PLATFORM_API_URL,
    );
    window.localStorage.setItem("edge-platform-url", resolved);
    return resolved;
  } catch {
    return import.meta.env.DEV
      ? "http://127.0.0.1:8090"
      : productionPlatformUrl;
  }
}
export let platform = new PlatformApi(initialUrl());
export function configurePlatform(url: string) {
  const base = platformUrl(url);
  platform.setTokens(null);
  platform = new PlatformApi(base);
  notifySession();
  try {
    window.localStorage.setItem("edge-platform-url", base);
    window.localStorage.setItem("edge-platform-url-custom", "true");
  } catch {
    /* Storage may be disabled; the URL still applies to this session. */
  }
}

export function platformDeviceKey(): string {
  try {
    const key =
      window.localStorage.getItem("edge-platform-device") ||
      crypto.randomUUID();
    window.localStorage.setItem("edge-platform-device", key);
    return key;
  } catch {
    return "";
  }
}
