import { beforeEach, describe, expect, it, vi } from "vitest";

const verifyPassword = vi.fn(async () => false);
const limit = vi.fn(async () => [] as unknown[]);
const set = vi.fn();
vi.mock("@mcpgw/shared", async (orig) => ({
  ...(await orig<object>()),
  verifyPassword: (...a: unknown[]) => (verifyPassword as (...x: unknown[]) => unknown)(...a),
  hashPassword: async () => "scrypt$dummy",
}));
vi.mock("./db", () => ({
  getDb: () => ({ select: () => ({ from: () => ({ where: () => ({ limit }) }) }) }),
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ set, delete: vi.fn() }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

const form = (email: string, password: string) => {
  const f = new FormData();
  f.set("email", email);
  f.set("password", password);
  return f;
};

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "s".repeat(40));
  vi.stubEnv("DATABASE_URL", "postgres://unused");
  verifyPassword.mockClear();
  limit.mockReset();
  set.mockClear();
});

describe("login action", () => {
  it("runs a password check even for an unknown email, and sets no cookie", async () => {
    limit.mockResolvedValue([]);
    const { login } = await import("./actions");
    const out = await login({ error: null }, form("nobody@mcpgw.local", "x"));
    expect(out.error).toMatch(/incorrect/);
    expect(verifyPassword).toHaveBeenCalledTimes(1);
    expect(set).not.toHaveBeenCalled();
  });

  it("rejects over-long input before touching the database", async () => {
    const { login } = await import("./actions");
    const out = await login({ error: null }, form("a".repeat(300), "x"));
    expect(out.error).not.toBeNull();
    const out2 = await login({ error: null }, form("a@b.c", "p".repeat(300)));
    expect(out2.error).not.toBeNull();
    expect(limit).not.toHaveBeenCalled();
    expect(verifyPassword).not.toHaveBeenCalled();
  });

  it("rejects an operator row with an unknown role", async () => {
    limit.mockResolvedValue([{ id: "1", email: "a@b.c", passwordHash: "h", role: "root" }]);
    verifyPassword.mockResolvedValueOnce(true);
    const { login } = await import("./actions");
    await expect(login({ error: null }, form("a@b.c", "x"))).rejects.toThrow();
    expect(set).not.toHaveBeenCalled();
  });

  it("sets the cookie for a valid operator", async () => {
    limit.mockResolvedValue([{ id: "1", email: "a@b.c", passwordHash: "h", role: "approver" }]);
    verifyPassword.mockResolvedValueOnce(true);
    const { login } = await import("./actions");
    await expect(login({ error: null }, form("a@b.c", "x"))).rejects.toThrow("REDIRECT /calls");
    expect(set).toHaveBeenCalledTimes(1);
  });
});
