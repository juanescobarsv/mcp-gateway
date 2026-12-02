import { beforeEach, describe, expect, it, vi } from "vitest";

const getSession = vi.fn();
const verifyChain = vi.fn();
vi.mock("@/lib/auth", () => ({ getSession: () => getSession() }));
vi.mock("@/lib/db", () => ({ getDb: () => "db" }));
vi.mock("@mcpgw/gateway/audit", () => ({ verifyChain: (...a: unknown[]) => verifyChain(...a) }));

import { GET } from "./route";

beforeEach(() => {
  getSession.mockReset().mockResolvedValue({ sub: "op" });
  verifyChain.mockReset().mockResolvedValue({ ok: true, rows: 3, head: null });
});

describe("GET /api/audit/verify", () => {
  it("answers 401 without a session and does not verify", async () => {
    getSession.mockResolvedValue(null);
    const res = await GET();
    expect(res.status).toBe(401);
    expect(verifyChain).not.toHaveBeenCalled();
  });

  it("returns the chain result", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, rows: 3, head: null });
    expect(verifyChain).toHaveBeenCalledWith("db");
  });

  it("hides failure details", async () => {
    verifyChain.mockRejectedValue(new Error("postgres://user:pw@host/db"));
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.text()).toBe('{"error":"unavailable"}');
  });
});
