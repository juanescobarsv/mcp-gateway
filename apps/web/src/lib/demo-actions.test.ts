import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DemoReadOnlyError } from "./demo";

vi.mock("next/headers", () => ({ cookies: () => Promise.reject(new Error("touched cookies")) }));
vi.mock("next/navigation", () => ({ redirect: () => undefined }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

beforeEach(() => vi.stubEnv("PUBLIC_DEMO", "1"));
afterEach(() => vi.unstubAllEnvs());

const dir = __dirname;
const actionFiles = readdirSync(dir).filter(
  (f) =>
    f.endsWith(".ts") &&
    !f.endsWith(".test.ts") &&
    readFileSync(join(dir, f), "utf8").startsWith('"use server"'),
);

describe("server actions in demo mode", () => {
  it("finds the known action files", () => {
    expect(actionFiles.sort()).toEqual(["actions.ts", "approval-actions.ts", "audit-actions.ts"]);
  });

  it("login, logout and decideApprovalAction throw before touching anything", async () => {
    const { login, logout } = await import("./actions");
    const { decideApprovalAction } = await import("./approval-actions");
    const form = new FormData();
    await expect(login({ error: null }, form)).rejects.toThrow(DemoReadOnlyError);
    await expect(logout()).rejects.toThrow(DemoReadOnlyError);
    await expect(decideApprovalAction({ ok: null }, form)).rejects.toThrow(DemoReadOnlyError);
  });

  it("the gateway (write path) cannot be constructed", async () => {
    const { getGateway } = await import("./gateway");
    expect(() => getGateway()).toThrow(DemoReadOnlyError);
  });
});
