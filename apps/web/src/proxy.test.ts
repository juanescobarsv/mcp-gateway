import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { config, proxy } from "./proxy";
import { SESSION_COOKIE, signSession } from "@/lib/session";

const pattern = new RegExp(`^${config.matcher[0]}$`);
const gated = (path: string) => pattern.test(path);

describe("proxy matcher", () => {
  it("lets static assets through and gates /login so the demo guard sees it", () => {
    expect(gated("/login")).toBe(true);
    expect(gated("/_next/static/chunk.js")).toBe(false);
    expect(gated("/_next/image")).toBe(false);
    expect(gated("/favicon.ico")).toBe(false);
    expect(gated("/opengraph-image")).toBe(false);
    expect(gated("/robots.txt")).toBe(false);
    expect(gated("/sitemap.xml")).toBe(false);
  });

  it("gates look-alike paths and app pages", () => {
    expect(gated("/calls")).toBe(true);
    expect(gated("/LOGIN")).toBe(true);
    expect(gated("/favicon.icoX")).toBe(true);
    expect(gated("/favicon-ico")).toBe(true);
    expect(gated("/_next/staticx")).toBe(true);
    expect(gated("/opengraph-image/x")).toBe(true);
    expect(gated("/opengraph-imagex")).toBe(true);
  });
});

describe("proxy decisions", () => {
  const secret = ["s", "e", "c"].join("").repeat(12);
  beforeEach(() => {
    vi.stubEnv("SESSION_SECRET", secret);
    vi.stubEnv("DATABASE_URL", "postgres://localhost/unused");
  });
  afterEach(() => vi.unstubAllEnvs());
  const req = (path: string, cookie?: string) =>
    new NextRequest(`http://localhost${path}`, {
      headers: cookie ? { cookie: `${SESSION_COOKIE}=${cookie}` } : {},
    });

  it("answers 401 JSON for /api/* without a session", async () => {
    const res = proxy(req("/api/calls?after=1"));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });

  it("serves /login without a session", () => {
    expect(proxy(req("/login")).headers.get("x-middleware-next")).toBe("1");
  });

  it("redirects page requests without a session to /login", () => {
    const res = proxy(req("/calls"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost/login");
  });

  it("passes /api/* through with a valid session", () => {
    const token = signSession({ sub: "o", email: "o@x.y", role: "viewer" }, secret);
    const res = proxy(req("/api/calls", token));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("demo proxy on unknown pages", () => {
  beforeEach(() => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    vi.stubEnv("SESSION_SECRET", ["s", "e", "c"].join("").repeat(12));
    vi.stubEnv("DATABASE_URL", "postgres://localhost/unused");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("renders the app's 404 page for an unknown page, not JSON", () => {
    const res = proxy(new NextRequest("http://localhost/nope"));
    expect(res.status).toBe(404);
    expect(res.headers.get("x-middleware-rewrite")).toContain("/not-found-demo");
    expect(res.headers.get("content-type") ?? "").not.toContain("json");
  });

  it("keeps JSON for unknown API paths and refuses writes", async () => {
    const api = proxy(new NextRequest("http://localhost/api/nope"));
    expect(api.status).toBe(404);
    expect(await api.json()).toEqual({ error: "not_found" });
    const post = proxy(new NextRequest("http://localhost/audit", { method: "POST" }));
    expect(post.status).toBe(403);
    expect(await post.json()).toEqual({ error: "demo_read_only" });
  });
});
