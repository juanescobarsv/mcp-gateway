import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

const requireOperator = vi.fn();
const listApprovals = vi.fn(async () => ({ pending: [], decided: [] }));
vi.mock("@/lib/auth", () => ({ requireOperator: () => requireOperator() }));
vi.mock("@/lib/db", () => ({ getDb: () => ({}) }));
vi.mock("@/lib/gateway", () => ({ hmacKey: () => "k" }));
vi.mock("@/lib/approvals", async (orig) => ({
  ...(await orig<object>()),
  listApprovals: () => listApprovals(),
}));

afterEach(() => vi.clearAllMocks());

describe("approvals loader", () => {
  it("redirects before reading data when unauthenticated", async () => {
    const { ApprovalsLoader } = await import("./loaders");
    requireOperator.mockRejectedValue(new Error("REDIRECT /login"));
    await expect(ApprovalsLoader()).rejects.toThrow("REDIRECT /login");
    expect(listApprovals).not.toHaveBeenCalled();
  });

  it("lets an approver decide and a viewer only read", async () => {
    const { ApprovalsLoader } = await import("./loaders");
    requireOperator.mockResolvedValue({ role: "approver" });
    const approver = (await ApprovalsLoader()) as ReactElement<{ canDecide: boolean }>;
    expect(approver.props.canDecide).toBe(true);
    requireOperator.mockResolvedValue({ role: "viewer" });
    const viewer = (await ApprovalsLoader()) as ReactElement<{ canDecide: boolean }>;
    expect(viewer.props.canDecide).toBe(false);
    expect(listApprovals).toHaveBeenCalledTimes(2);
  });
});
