import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: () => Promise.resolve({ get: () => undefined }) }));
vi.mock("next/server", () => ({ connection: () => Promise.resolve() }));
vi.mock("next/navigation", () => ({ redirect: () => undefined }));

import { getSession, requireApprover, ForbiddenError } from "./auth";

afterEach(() => vi.unstubAllEnvs());

describe("demo session", () => {
  it("is a viewer, so no approver-only path opens", async () => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    expect(await getSession()).toMatchObject({ role: "viewer", email: "viewer@demo.invalid" });
    await expect(requireApprover()).rejects.toBeInstanceOf(ForbiddenError);
  });
});
