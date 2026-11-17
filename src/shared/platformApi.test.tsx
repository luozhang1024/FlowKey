import { afterEach, expect, it, vi } from "vitest";
import {
  PlatformApi,
  productionPlatformUrl,
  resolvePlatformUrl,
} from "./platformApi";

afterEach(() => vi.unstubAllGlobals());

it("正式客户端使用板卡平台并迁移旧本机默认地址", () => {
  expect(resolvePlatformUrl(null, false, false)).toBe(productionPlatformUrl);
  expect(resolvePlatformUrl("http://127.0.0.1:8090", false, false)).toBe(
    productionPlatformUrl,
  );
  expect(resolvePlatformUrl("http://localhost:8091", false, false)).toBe(
    productionPlatformUrl,
  );
  expect(resolvePlatformUrl("http://127.0.0.1:8090", true, false)).toBe(
    "http://127.0.0.1:8090",
  );
  expect(resolvePlatformUrl("http://127.0.0.1:8090", false, true)).toBe(
    "http://127.0.0.1:8090",
  );
  expect(resolvePlatformUrl("https://custom.example/api", false, false)).toBe(
    "https://custom.example/api",
  );
});

it("网关在服务重启期间返回 HTML 时显示可理解的重试提示", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        new Response("<html>Bad Gateway</html>", { status: 502 }),
      ),
  );
  const api = new PlatformApi("https://example.test/api");
  await expect(api.request("/auth/login", "POST", {})).rejects.toThrow(
    "平台服务暂未就绪，请稍后重试。",
  );
});

it("成功响应不是 JSON 时不把无效数据当作已加载结果", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response("<html>Proxy page</html>")),
  );
  await expect(
    new PlatformApi("https://example.test/api").request("/admin/overview"),
  ).rejects.toThrow("平台返回了无效数据，请稍后重试。");
});
