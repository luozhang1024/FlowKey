import { invoke } from "@tauri-apps/api/core";

export interface LoginMemory {
  email: string;
  password: string;
  remember: boolean;
}
const key = (url: string, admin: boolean) =>
  `edge-login:${admin ? "admin" : "user"}:${url}`;
const native = () => "__TAURI_INTERNALS__" in window;
type PasswordEntry = Credential & { id: string; password: string };
type PasswordConstructor = new (value: {
  id: string;
  password: string;
}) => Credential;

export async function readLoginMemory(
  url: string,
  admin: boolean,
): Promise<LoginMemory> {
  const empty = { email: "", password: "", remember: false };
  try {
    const value = JSON.parse(localStorage.getItem(key(url, admin)) || "null");
    if (!value || typeof value.email !== "string") return empty;
    let password = "";
    try {
      if (native() && typeof value.sealed === "string") {
        password = await invoke<string>("unseal_login_password", {
          sealed: value.sealed,
        });
      } else if (navigator.credentials) {
        const saved = (await navigator.credentials.get({
          password: true,
          mediation: "optional",
        } as CredentialRequestOptions)) as PasswordEntry | null;
        if (saved && saved.id === value.email) password = saved.password || "";
      }
    } catch {
      /* Keep the account even if the password manager is unavailable. */
    }
    return { email: value.email, password, remember: true };
  } catch {
    return empty;
  }
}

export async function saveLoginMemory(
  url: string,
  admin: boolean,
  email: string,
  password: string,
) {
  if (native()) {
    const sealed = await invoke<string>("seal_login_password", { password });
    localStorage.setItem(key(url, admin), JSON.stringify({ email, sealed }));
    return;
  }
  localStorage.setItem(key(url, admin), JSON.stringify({ email }));
  const Constructor = (
    window as Window & { PasswordCredential?: PasswordConstructor }
  ).PasswordCredential;
  if (Constructor && navigator.credentials) {
    await navigator.credentials.store(new Constructor({ id: email, password }));
  }
}

export function forgetLoginMemory(url: string, admin: boolean) {
  try {
    localStorage.removeItem(key(url, admin));
  } catch {
    /* Storage can be disabled. */
  }
}
