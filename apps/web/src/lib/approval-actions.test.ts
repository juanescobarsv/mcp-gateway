import { beforeEach, describe, expect, it, vi } from "vitest";

const requireApprover = vi.fn();
const decideApproval = vi.fn();
const revalidatePath = vi.fn();

vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidatePath(p) }));
vi.mock("./auth", () => ({
  requireApprover: () => requireApprover(),
  ForbiddenError: class ForbiddenError extends Error {},
}));
vi.mock("@mcpgw/gateway", () => ({
  ForbiddenError: class GatewayForbidden extends Error {},
}));
vi.mock("./gateway", () => ({ getGateway: async () => ({ decideApproval }) }));

import { ForbiddenError as GatewayForbidden } from "@mcpgw/gateway";
import { ForbiddenError } from "./auth";
import { decideApprovalAction, type DecideState } from "./approval-actions";

const ID = "5b0b3b0e-6f0f-4d7c-8a3e-2f6f7f3e9a11";
const OPERATOR = "0c1b5a52-0f43-4e57-9a56-8f7b8a1c2d33";
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const run = (fields: Record<string, string>): Promise<DecideState> =>
  decideApprovalAction({ ok: null }, form(fields));

beforeEach(() => {
  vi.clearAllMocks();
  requireApprover.mockResolvedValue({ sub: OPERATOR, role: "approver" });
  decideApproval.mockResolvedValue({ ok: true, status: "executed" });
});

describe("decideApprovalAction", () => {
  it("takes operatorId from the session and ignores one in the form", async () => {
    const forged = "11111111-1111-4111-8111-111111111111";
    const state = await run({ id: ID, decision: "approve", operatorId: forged });
    expect(state).toEqual({ ok: true, status: "executed" });
    expect(decideApproval).toHaveBeenCalledWith({
      operatorId: OPERATOR,
      id: ID,
      decision: "approve",
      reason: undefined,
    });
    expect(revalidatePath).toHaveBeenCalledWith("/approvals");
  });

  it("returns 403 for a viewer and never reaches the gateway", async () => {
    requireApprover.mockRejectedValue(new ForbiddenError());
    const state = await run({ id: ID, decision: "approve" });
    expect(state).toMatchObject({ ok: false, status: 403 });
    expect(decideApproval).not.toHaveBeenCalled();
  });

  it("returns 403, not an error, when the session approver was demoted in the database", async () => {
    decideApproval.mockRejectedValue(new GatewayForbidden());
    expect(await run({ id: ID, decision: "approve" })).toMatchObject({ ok: false, status: 403 });
  });

  it("does not claim the row is still pending when the audit log is unavailable", async () => {
    decideApproval.mockResolvedValue({ ok: false, error: "audit_unavailable" });
    const state = await run({ id: ID, decision: "approve" });
    expect(state).toMatchObject({ ok: false, status: 503 });
    expect(JSON.stringify(state)).not.toMatch(/pending/i);
  });

  it("does not suggest another try when the call ran but was not recorded", async () => {
    decideApproval.mockResolvedValue({ ok: false, error: "audit_unrecorded" });
    const state = await run({ id: ID, decision: "approve" });
    expect(state).toMatchObject({ ok: false, status: 503 });
    expect(JSON.stringify(state)).toMatch(/ran/);
    expect(JSON.stringify(state)).not.toMatch(/try again/i);
  });

  it("propagates the login redirect when there is no session", async () => {
    requireApprover.mockRejectedValue(new Error("REDIRECT /login"));
    await expect(run({ id: ID, decision: "approve" })).rejects.toThrow("REDIRECT /login");
    expect(decideApproval).not.toHaveBeenCalled();
  });

  it("rejects a reject without a reason and leaves the approval alone", async () => {
    for (const reason of ["", "   "]) {
      const state = await run({ id: ID, decision: "reject", reason });
      expect(state).toEqual({ ok: false, status: 400, error: "Enter a reason to reject." });
    }
    expect(decideApproval).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("passes a trimmed reason through on reject", async () => {
    decideApproval.mockResolvedValue({ ok: true, status: "rejected" });
    const state = await run({ id: ID, decision: "reject", reason: "  too risky " });
    expect(state).toEqual({ ok: true, status: "rejected" });
    expect(decideApproval).toHaveBeenCalledWith(
      expect.objectContaining({ decision: "reject", reason: "too risky" }),
    );
  });

  it("rejects a malformed id and an unknown decision", async () => {
    expect(await run({ id: "nope", decision: "approve" })).toMatchObject({ status: 400 });
    expect(await run({ id: ID, decision: "delete" })).toMatchObject({ status: 400 });
    expect(decideApproval).not.toHaveBeenCalled();
  });

  it.each([
    ["not_found", 404],
    ["conflict", 409],
    ["expired", 410],
    ["audit_unavailable", 503],
    ["audit_unrecorded", 503],
    ["config_mismatch", 503],
  ] as const)("maps %s to %i", async (error, status) => {
    decideApproval.mockResolvedValue({ ok: false, error });
    expect(await run({ id: ID, decision: "approve" })).toMatchObject({ ok: false, status });
  });
});
