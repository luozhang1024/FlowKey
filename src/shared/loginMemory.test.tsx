import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  readLoginMemory,
  saveLoginMemory,
  forgetLoginMemory,
} from "./loginMemory";
const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));
let storage: Map<string, string>;
beforeEach(() => {
  storage = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.clearAllMocks();
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});
it("桌面只持久化加密密码，并按服务地址和前后台隔离", async () => {
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  native.invoke.mockImplementation(async (command) =>
    command === "seal_login_password" ? "dpapi-ciphertext" : "password-123456",
  );
  await saveLoginMemory(
    "https://one.test/api",
    false,
    "user@example.test",
    "password-123456",
  );
  expect([...storage.values()].join()).not.toContain("password-123456");
  expect(await readLoginMemory("https://one.test/api", false)).toEqual({
    email: "user@example.test",
    password: "password-123456",
    remember: true,
  });
  expect((await readLoginMemory("https://two.test/api", false)).email).toBe("");
  expect((await readLoginMemory("https://one.test/api", true)).email).toBe("");
  forgetLoginMemory("https://one.test/api", false);
  expect(storage.size).toBe(0);
});
it("浏览器不将密码或令牌写入网页存储", async () => {
  await saveLoginMemory(
    "https://one.test/api",
    false,
    "user@example.test",
    "password-123456",
  );
  expect([...storage.values()]).toEqual([
    JSON.stringify({ email: "user@example.test" }),
  ]);
  expect((await readLoginMemory("https://one.test/api", false)).email).toBe(
    "user@example.test",
  );
});
it("损坏密文保留账号并允许重新输入，损坏配置回退到空表单", async () => {
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  native.invoke.mockRejectedValue(new Error("cannot decrypt"));
  storage.set(
    "edge-login:user:https://one.test/api",
    JSON.stringify({ email: "user@example.test", sealed: "damaged" }),
  );
  expect(await readLoginMemory("https://one.test/api", false)).toEqual({
    email: "user@example.test",
    password: "",
    remember: true,
  });
  storage.set("edge-login:user:https://one.test/api", "broken json");
  expect((await readLoginMemory("https://one.test/api", false)).remember).toBe(
    false,
  );
});
