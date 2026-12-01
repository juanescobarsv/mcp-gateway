import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_COOKIE, signSession } from "./session";

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { value: jar.get(name) } : undefined),
  }),
}));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

const secret = randomBytes(32).toString("hex");
const issue = (role: "approver" | "viewer") =>
  signSession({ sub: `op-${role}`, email: `${role}@mcpgw.local`, role }, secret);

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", secret);
  vi.stubEnv("DATABASE_URL", "postgres://unused");
});
afterEach(() => {
  jar.clear();
  vi.unstubAllEnvs();
});

describe("operator guards", () => {
  it("requireApprover returns for an approver and throws for a viewer", async () => {
    const { requireApprover, ForbiddenError } = await import("./auth");
    jar.set(SESSION_COOKIE, issue("approver"));
    await expect(requireApprover()).resolves.toMatchObject({ role: "approver" });
    jar.set(SESSION_COOKIE, issue("viewer"));
    await expect(requireApprover()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("requireOperator accepts a viewer and redirects without a session", async () => {
    const { requireOperator } = await import("./auth");
    jar.set(SESSION_COOKIE, issue("viewer"));
    await expect(requireOperator()).resolves.toMatchObject({ role: "viewer" });
    jar.clear();
    await expect(requireOperator()).rejects.toThrow("REDIRECT /login");
  });
});
