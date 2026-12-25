import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { LIMIT_DEFAULT, LIMIT_HEAVY, MAX_BODY_BYTES, demoGuard } from "./demo-guard";
import { resetLimiter } from "./rate-limit";
import { assertWritable, DemoReadOnlyError, isDemo } from "./demo";
import { proxy } from "@/proxy";

const call = (
  method: string,
  pathname: string,
  extra: Partial<Parameters<typeof demoGuard>[0]> = {},
) => demoGuard({ method, pathname, contentLength: null, ip: "1.1.1.1", ...extra });

const READ = [
  "/",
  "/calls",
  "/approvals",
  "/policies",
  "/audit",
  "/redactions",
  "/redactions/0b8f1d7e-3c1a-4a52-9d57-6f0e2a1c4b9d",
  "/api/calls",
  "/api/audit/verify",
];

// Every mutating entry point found: server actions login, logout and decideApprovalAction
// (POST to the page that renders them) and POST /login, /approvals; no mutating route handler exists.
const MUTATING: [string, string][] = [
  ["POST", "/login"],
  ["POST", "/calls"],
  ["POST", "/approvals"],
  ["POST", "/audit"],
  ["POST", "/policies"],
  ["POST", "/redactions"],
  ["POST", "/api/calls"],
  ["PUT", "/api/calls"],
  ["PATCH", "/approvals"],
  ["DELETE", "/api/calls"],
  ["POST", "/api/future-route"],
  ["POST", "/mcp"],
];

beforeEach(resetLimiter);

describe("demoGuard", () => {
  it.each(READ)("allows GET and HEAD on %s", (path) => {
    expect(call("GET", path)).toEqual({ allow: true });
    expect(call("HEAD", path)).toEqual({ allow: true });
  });

  it.each(MUTATING)("refuses %s %s with demo_read_only", (method, path) => {
    expect(call(method, path)).toEqual({ allow: false, status: 403, error: "demo_read_only" });
  });

  it("denies unknown GET routes by default", () => {
    expect(call("GET", "/api/admin/reset")).toMatchObject({ allow: false, status: 404 });
    expect(call("GET", "/redactions/not-a-uuid")).toMatchObject({ allow: false, status: 404 });
  });

  it("caps the request body", () => {
    expect(call("GET", "/calls", { contentLength: MAX_BODY_BYTES })).toEqual({ allow: true });
    expect(call("POST", "/calls", { contentLength: MAX_BODY_BYTES + 1 })).toMatchObject({
      allow: false,
      status: 413,
    });
  });

  it("limits requests per IP, tighter on the verify endpoint, and recovers after the window", () => {
    const now = 1_000_000;
    for (let i = 0; i < LIMIT_HEAVY; i++) {
      expect(call("GET", "/api/audit/verify", { now })).toEqual({ allow: true });
    }
    const blocked = call("GET", "/api/audit/verify", { now });
    expect(blocked).toMatchObject({ allow: false, status: 429, error: "rate_limited" });
    expect(call("GET", "/api/audit/verify", { now, ip: "2.2.2.2" })).toEqual({ allow: true });
    expect(call("GET", "/calls", { now })).toEqual({ allow: true });
    expect(call("GET", "/api/audit/verify", { now: now + 61_000 })).toEqual({ allow: true });
    for (let i = 0; i < LIMIT_DEFAULT; i++) call("GET", "/calls", { now, ip: "3.3.3.3" });
    expect(call("GET", "/calls", { now, ip: "3.3.3.3" })).toMatchObject({ status: 429 });
  });
});

describe("demo mode switch", () => {
  const req = (path: string, init: ConstructorParameters<typeof NextRequest>[1] = {}) =>
    new NextRequest(`http://localhost${path}`, init);

  it("is off unless PUBLIC_DEMO is exactly 1", () => {
    expect(isDemo({})).toBe(false);
    expect(isDemo({ PUBLIC_DEMO: "true" })).toBe(false);
    expect(isDemo({ PUBLIC_DEMO: "1" })).toBe(true);
  });

  it("proxy answers 403 JSON for a mutation with no session or secret configured", async () => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    vi.stubEnv("SESSION_SECRET", "");
    const res = proxy(req("/approvals", { method: "POST", headers: { "next-action": "abc" } }));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "demo_read_only" });
    vi.unstubAllEnvs();
  });

  it("proxy counts an IPv6 /64 as one client", () => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    const visit = (ip: string) =>
      proxy(req("/api/audit/verify", { headers: { "x-real-ip": ip } })).status;
    for (let i = 0; i < LIMIT_HEAVY; i++) expect(visit(`2001:db8:1:2::${i + 1}`)).toBe(200);
    expect(visit("2001:DB8:1:2:ffff::1")).toBe(429);
    expect(visit("2001:db8:1:3::1")).toBe(200);
    vi.unstubAllEnvs();
  });

  it("proxy lets reads through without a session and redirects /login", () => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    expect(proxy(req("/calls")).headers.get("x-middleware-next")).toBe("1");
    expect(proxy(req("/login")).headers.get("location")).toBe("http://localhost/calls");
    vi.unstubAllEnvs();
  });

  it("error bodies leak no env names, hosts or stack traces", async () => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    for (const r of [
      proxy(req("/approvals", { method: "POST" })),
      proxy(req("/api/nope")),
      proxy(req("/calls", { method: "POST", headers: { "content-length": "99999" } })),
    ]) {
      expect(await r.text()).toMatch(/^\{"error":"[a-z_]+"\}$/);
    }
    const page = proxy(req("/nope"));
    expect(page.status).toBe(404);
    expect(page.headers.get("x-middleware-rewrite")).toContain("/not-found-demo");
    vi.unstubAllEnvs();
  });

  it("assertWritable throws only in demo mode", () => {
    expect(() => assertWritable()).not.toThrow();
    vi.stubEnv("PUBLIC_DEMO", "1");
    expect(() => assertWritable()).toThrow(DemoReadOnlyError);
    vi.unstubAllEnvs();
  });
});
