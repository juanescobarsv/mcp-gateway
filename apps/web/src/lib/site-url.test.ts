import { describe, expect, it } from "vitest";
import { siteUrl } from "./site-url";

describe("siteUrl", () => {
  it("prefers the production host, then the deployment host", () => {
    expect(
      siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: "gw.example.app", VERCEL_URL: "x.example.app" })
        .href,
    ).toBe("https://gw.example.app/");
    expect(siteUrl({ VERCEL_URL: "x.example.app" }).href).toBe("https://x.example.app/");
  });

  it("falls back to localhost when no Vercel host is set or it is empty", () => {
    expect(siteUrl({}).href).toBe("http://localhost:3000/");
    expect(siteUrl({ VERCEL_URL: "" }).href).toBe("http://localhost:3000/");
  });

  it("resolves the OG image against the host, not localhost", () => {
    const base = siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: "gw.example.app" });
    expect(new URL("/opengraph-image", base).href).toBe("https://gw.example.app/opengraph-image");
    expect(new URL("/opengraph-image", siteUrl({})).href).toContain("localhost");
  });
});
