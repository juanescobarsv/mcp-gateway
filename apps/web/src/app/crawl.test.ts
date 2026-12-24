import { afterEach, expect, it, vi } from "vitest";
import nextConfig from "../../next.config";
import robots from "./robots";
import sitemap from "./sitemap";

afterEach(() => vi.unstubAllEnvs());

it("invites crawlers to the public demo only", () => {
  expect(robots()).toEqual({ rules: { userAgent: "*", disallow: "/" } });
  expect(sitemap()).toEqual([]);
  vi.stubEnv("PUBLIC_DEMO", "1");
  expect(robots()).toMatchObject({ rules: { allow: "/", disallow: "/api/" } });
  expect(sitemap().map((e) => new URL(e.url).pathname)).toContain("/audit");
});

it("refuses framing on every path", async () => {
  const [rule] = (await nextConfig.headers?.()) ?? [];
  expect(rule?.source).toBe("/:path*");
  expect(rule?.headers).toContainEqual({
    key: "Content-Security-Policy",
    value: "frame-ancestors 'none'",
  });
});
