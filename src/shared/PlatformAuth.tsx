import React, {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  PlatformApi,
  platform,
  configurePlatform,
  platformDeviceKey,
  PlatformTokens,
  subscribePlatformSession,
  platformSignedIn,
} from "./platformApi";
import { WindowControls } from "./WindowControls";
import { t } from "./i18n";
import logo from "../../image/EdgeAI.png";
import "./platform-auth.css";
import {
  readLoginMemory,
  saveLoginMemory,
  forgetLoginMemory,
} from "./loginMemory";

export function PlatformGate({
  children,
  desktop = false,
  adminOnly = false,
}: {
  children: React.ReactNode;
  desktop?: boolean;
  adminOnly?: boolean;
}) {
  const signedIn = useSyncExternalStore(
    subscribePlatformSession,
    platformSignedIn,
  );
  return signedIn ? (
    <>{children}</>
  ) : (
    <PlatformAuth desktop={desktop} adminOnly={adminOnly} />
  );
}

export function PlatformAuth({
  desktop = false,
  adminOnly = false,
}: {
  desktop?: boolean;
  adminOnly?: boolean;
}) {
  const [mode, setMode] = useState<"register" | "login">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [remember, setRemember] = useState(false);
  const [credentialUrl, setCredentialUrl] = useState(platform.baseUrl);
  const editedCredentials = useRef(false);
  useEffect(() => {
    let cancelled = false;
    editedCredentials.current = false;
    setEmail("");
    setPassword("");
    setRemember(false);
    void readLoginMemory(credentialUrl, adminOnly).then((saved) => {
      if (!cancelled && !editedCredentials.current) {
        setEmail(saved.email);
        setPassword(saved.password);
        setRemember(saved.remember);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [credentialUrl, adminOnly]);
  const [apiUrl, setApiUrl] = useState(platform.baseUrl);
  const [config, setConfig] = useState<{
    local_auth: boolean;
    oidc: boolean;
  } | null>(null);
  const [error, setError] = useState("");
  const [connectionError, setConnectionError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState(false);
  const [oidc, setOidc] = useState<{
    ticket: string;
    user_code: string;
    verification_uri: string;
    interval: number;
  } | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  async function connect() {
    const api = platform;
    setConnected(false);
    setConnectionError("");
    try {
      const result =
        await api.request<NonNullable<typeof config>>("/auth/config");
      if (live.current && api === platform) {
        setConfig(result);
        setConnected(true);
      }
    } catch {
      if (live.current && api === platform) {
        setConfig(null);
        setConnectionError(t("无法连接账号服务，请检查网络或平台地址后重试。"));
      }
    }
  }
  useEffect(() => {
    void connect();
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
    } catch (e) {
      if (live.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (live.current) setBusy(false);
    }
  }
  useEffect(() => {
    if (!oidc) return;
    const api = platform;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const tokens = await api.request<
          PlatformTokens & { pending?: boolean }
        >("/auth/oidc/poll", "POST", { ticket: oidc.ticket });
        if (cancelled || api !== platform) return;
        if (tokens.pending) {
          timer = setTimeout(poll, oidc.interval * 1000);
          return;
        }
        // Validate the session before allowing the workspace to mount.
        const validation = new PlatformApi(api.baseUrl);
        validation.setTokens(tokens);
        const me = await validation.request<{ role: string }>("/me");
        if (adminOnly && me.role !== "admin") {
          await validation.request("/auth/logout", "POST");
          throw new Error(t("此账号没有管理员权限，请使用管理员账号登录。"));
        }
        if (!cancelled && api === platform) api.setTokens(tokens);
      } catch (e) {
        if (!cancelled) {
          setError(String(e));
          setOidc(null);
        }
      }
    };
    timer = setTimeout(poll, oidc.interval * 1000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [oidc]);

  return (
    <main className="platform-auth">
      <header className="platform-auth-header" data-tauri-drag-region>
        {desktop && <WindowControls onError={setError} />}
      </header>
      <div className="platform-auth-layout">
        <section className="platform-auth-intro">
          <blockquote>{t("千里之行，始于足下。")}</blockquote>
        </section>
        <section className="platform-auth-card" aria-label={t("平台账号")}>
          <div className="platform-auth-brand">
            <img src={logo} alt="" />
            <b>
              Edge Switch <span>Enterprise</span>
            </b>
          </div>
          <span className="platform-auth-context">
            {adminOnly ? t("管理后台") : "AI WORKSPACE"}
          </span>
          <h2>{t(mode === "register" ? "创建你的账号" : "欢迎回来")}</h2>
          <p>
            {t(
              mode === "register"
                ? "创建账号，开始你的 AI 工作空间。"
                : "登录你的工作空间。",
            )}
          </p>
          {(error || connectionError) && (
            <p className="platform-auth-error" role="alert">
              {error || connectionError}
            </p>
          )}
          {message && (
            <p className="platform-auth-success" role="status">
              {message}
            </p>
          )}
          <form
            autoComplete="on"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                if (mode === "register" && password !== repeat)
                  throw new Error(t("两次输入的密码不一致。"));
                const api = platform;
                const tokens = await api.request<PlatformTokens>(
                  mode === "register" ? "/auth/register" : "/auth/login",
                  "POST",
                  {
                    email,
                    password,
                    device_name: desktop
                      ? "Edge Switch Desktop"
                      : "Edge Switch Web",
                    device_key: platformDeviceKey(),
                  },
                );
                if (!live.current || api !== platform) return;
                const validation = new PlatformApi(api.baseUrl);
                validation.setTokens(tokens);
                if (mode === "register") {
                  // Registration does not bypass the explicit sign-in step.
                  await validation.request("/auth/logout", "POST");
                  setMode("login");
                  setPassword("");
                  setRepeat("");
                  setMessage(t("注册成功，请使用刚注册的账号登录。"));
                } else {
                  const me = await validation.request<{ role: string }>("/me");
                  if (adminOnly && me.role !== "admin") {
                    await validation.request("/auth/logout", "POST");
                    throw new Error(
                      t("此账号没有管理员权限，请使用管理员账号登录。"),
                    );
                  }
                  try {
                    if (remember)
                      await saveLoginMemory(
                        api.baseUrl,
                        adminOnly,
                        email,
                        password,
                      );
                    else forgetLoginMemory(api.baseUrl, adminOnly);
                  } catch {
                    setError(t("登录信息未能保存，请检查密码管理器设置。"));
                  }
                  if (live.current && api === platform) api.setTokens(tokens);
                }
              });
            }}
          >
            <label>
              {t("邮箱")}
              <input
                type="email"
                name="username"
                autoComplete="username"
                required
                maxLength={254}
                value={email}
                onChange={(e) => {
                  editedCredentials.current = true;
                  setEmail(e.target.value);
                }}
              />
            </label>
            <label>
              {t("密码（至少 12 位）")}
              <input
                type="password"
                name="password"
                autoComplete={
                  mode === "register" ? "new-password" : "current-password"
                }
                minLength={12}
                maxLength={256}
                required
                value={password}
                onChange={(e) => {
                  editedCredentials.current = true;
                  setPassword(e.target.value);
                }}
              />
            </label>
            {mode === "register" && (
              <label>
                {t("确认密码")}
                <input
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={256}
                  required
                  value={repeat}
                  onChange={(e) => setRepeat(e.target.value)}
                />
              </label>
            )}
            {mode === "login" && (
              <div className="platform-auth-memory">
                <label>
                  <input
                    type="checkbox"
                    checked={remember}
                    onChange={(event) => {
                      editedCredentials.current = true;
                      setRemember(event.target.checked);
                      if (!event.target.checked)
                        forgetLoginMemory(platform.baseUrl, adminOnly);
                    }}
                  />
                  {t("记住账号和密码")}
                </label>
                <small>
                  {t(
                    desktop
                      ? "密码由 Windows 加密保存"
                      : "密码由浏览器密码管理器保存",
                  )}
                </small>
              </div>
            )}
            <button
              className="primary platform-auth-submit"
              disabled={busy || config?.local_auth === false}
            >
              {t(
                busy
                  ? "正在处理…"
                  : mode === "register"
                    ? "注册账号"
                    : "登录并进入工作台",
              )}
            </button>
          </form>
          <p className="platform-auth-switch">
            {t(mode === "login" ? "还没有账号？" : "已有账号？")}
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setMode(mode === "login" ? "register" : "login");
                setPassword("");
                setRepeat("");
                setError("");
                setMessage("");
              }}
            >
              {t(mode === "login" ? "注册账号" : "登录账号")}
            </button>
          </p>
          {adminOnly && mode === "register" && (
            <p className="platform-auth-registration-note">
              {t("注册创建普通账号，管理员权限需由平台管理员分配。")}
            </p>
          )}
          {config?.local_auth === false && (
            <p>{t("此平台使用统一身份服务，请通过下方入口完成注册或登录。")}</p>
          )}
          {config?.oidc && (
            <button
              disabled={busy || !!oidc}
              onClick={() =>
                void run(async () =>
                  setOidc(
                    await platform.request("/auth/oidc/start", "POST", {
                      device_name: "Edge Switch",
                      device_key: platformDeviceKey(),
                    }),
                  ),
                )
              }
            >
              {t("使用统一身份登录")}
            </button>
          )}
          {oidc && (
            <div role="status">
              <p>
                {t("请在浏览器打开授权地址，输入一次性代码：")}{" "}
                <b>{oidc.user_code}</b>
              </p>
              <a href={oidc.verification_uri} target="_blank" rel="noreferrer">
                {t("打开授权页面")}
              </a>
              <button
                onClick={() =>
                  void run(async () =>
                    navigator.clipboard.writeText(oidc.verification_uri),
                  )
                }
              >
                {t("复制授权地址")}
              </button>
              <button onClick={() => setOidc(null)}>{t("取消授权")}</button>
            </div>
          )}
          <details className="platform-auth-connection">
            <summary>{t("平台连接设置")}</summary>
            <p>{t(connected ? "账号服务已连接" : "账号服务尚未连接")}</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  configurePlatform(apiUrl);
                  setCredentialUrl(platform.baseUrl);
                  setOidc(null);
                  await connect();
                });
              }}
            >
              <label>
                {t("平台 API 地址")}
                <input
                  type="url"
                  required
                  value={apiUrl}
                  onChange={(e) => setApiUrl(e.target.value)}
                />
              </label>
              <button disabled={busy}>{t("连接平台")}</button>
            </form>
          </details>
        </section>
      </div>
    </main>
  );
}
