import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { PlatformGate } from "./PlatformAuth";
import { PlatformAdmin } from "./SubscriptionPage";
import { platform } from "./platformApi";
import "./style.css";
import "./subscription.css";

export function AdminConsole() {
  const [user, setUser] = useState<{ email: string; role: string } | null>(
    null,
  );
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void platform
      .request<{ email: string; role: string }>("/me")
      .then((value) => {
        if (live) setUser(value);
      })
      .catch((e) => {
        if (live) setError(String(e));
      });
    return () => {
      live = false;
    };
  }, []);
  async function logout() {
    try {
      await platform.request("/auth/logout", "POST");
    } finally {
      platform.setTokens(null);
    }
  }
  return (
    <main className="subscription-page">
      <header className="subscription-heading">
        <div>
          <h1>Edge Switch 管理后台</h1>
          <p>套餐定价、收款订单与平台配置</p>
        </div>
        <button onClick={() => void logout()}>退出管理后台</button>
      </header>
      {error && <p role="alert">{error}</p>}
      {!user ? (
        <p>正在验证管理员身份…</p>
      ) : user.role !== "admin" ? (
        <p role="alert">此账号没有管理员权限。</p>
      ) : (
        <>
          <p>
            管理员：{user.email} · <a href="/account.html">用户订阅页面</a>
          </p>
          <PlatformAdmin expanded />
        </>
      )}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <PlatformGate adminOnly>
    <AdminConsole />
  </PlatformGate>,
);
