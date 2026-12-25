import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { VerifyResult } from "@mcpgw/gateway/audit";
import type { AuditDetail } from "@/lib/audit-rows";
import { AuditTable, auditHref } from "./audit-table";
import { EventDetail } from "./event-detail";
import { VerifyPanel } from "./verify-panel";

afterEach(cleanup);

const detail = (seq: number, over: Partial<AuditDetail> = {}): AuditDetail => ({
  seq,
  at: "2026-12-01T10:00:05.000Z",
  kind: "call.completed",
  agent: "key-1",
  role: "support",
  tool: "tickets_get",
  effect: "allow",
  ruleId: "r1",
  outcome: "quarantined",
  redactions: { email: 2, phone: 0, ssn: 0, card: 0, apiKey: 0 },
  injection: { score: 0.9, verdict: "quarantined", signals: ["override"] },
  latencyMs: 9,
  traceId: "trace-1",
  argsFp: "fp-args-abc",
  outputFp: "fp-out-def",
  policySha: "sha-policy-123",
  policyVersion: 3,
  approvalId: null,
  hash: "hash-aaa",
  prevHash: "hash-000",
  ...over,
});

describe("VerifyPanel", () => {
  it("shows the good status with icon, label and row count on a clean chain", async () => {
    const verify = vi.fn(async (): Promise<VerifyResult> => ({
      ok: true,
      rows: 5,
      head: { seq: 5, hash: "h" },
    }));
    render(<VerifyPanel verify={verify} />);
    expect(screen.queryByText("Chain verified")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Verify chain" }));
    expect(await screen.findByText("Chain verified")).toBeInTheDocument();
    expect(screen.getByText("5 rows")).toBeInTheDocument();
    expect(screen.queryByText("Chain broken")).not.toBeInTheDocument();
  });

  it("shows the critical status with the first bad seq after a tamper", async () => {
    const verify = vi.fn(async (): Promise<VerifyResult> => ({
      ok: false,
      seq: 3,
      reason: "hash does not match body",
    }));
    render(<VerifyPanel verify={verify} />);
    fireEvent.click(screen.getByRole("button", { name: "Verify chain" }));
    expect(await screen.findByText("Chain broken")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("hash does not match body")).toBeInTheDocument();
    expect(screen.queryByText("Chain verified")).not.toBeInTheDocument();
  });

  it("shows a designed error when verification throws", async () => {
    render(<VerifyPanel verify={vi.fn().mockRejectedValue(new Error("db down"))} />);
    fireEvent.click(screen.getByRole("button", { name: "Verify chain" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Verification failed"));
    expect(screen.queryByText("db down")).not.toBeInTheDocument();
  });
});

describe("AuditTable", () => {
  it("links rows to their detail and pages to older events by seq", () => {
    render(
      <AuditTable
        events={[detail(30), detail(29)]}
        before={null}
        nextBefore={29}
        selected={null}
      />,
    );
    expect(screen.getByRole("link", { name: "View event 30" })).toHaveAttribute(
      "href",
      "/audit?event=30",
    );
    expect(screen.getByRole("link", { name: "Older" })).toHaveAttribute("href", "/audit?before=29");
    expect(screen.queryByRole("link", { name: "Newest" })).not.toBeInTheDocument();
  });

  it("keeps the page cursor in detail links and offers a way back to the newest page", () => {
    render(<AuditTable events={[detail(20)]} before={29} nextBefore={null} selected={20} />);
    expect(screen.getByRole("link", { name: "View event 20" })).toHaveAttribute(
      "href",
      "/audit?before=29&event=20",
    );
    expect(screen.getByRole("link", { name: "Newest" })).toHaveAttribute("href", "/audit");
    expect(screen.queryByRole("link", { name: "Older" })).not.toBeInTheDocument();
  });

  it("shows the designed empty state with no events", () => {
    render(<AuditTable events={[]} before={null} nextBefore={null} selected={null} />);
    expect(screen.getByText("No audit events yet")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("builds hrefs", () => {
    expect(auditHref({})).toBe("/audit");
    expect(auditHref({ before: 5, event: 3 })).toBe("/audit?before=5&event=3");
  });
});

describe("EventDetail", () => {
  it("shows fingerprints, counts, verdict, policy sha and hashes, and no content fields", () => {
    const { container } = render(<EventDetail event={detail(7)} />);
    const view = within(container);
    for (const text of [
      "fp-args-abc",
      "fp-out-def",
      "sha-policy-123",
      "hash-aaa",
      "hash-000",
      "2 (email 2)",
      "Quarantined 0.90",
      "override",
    ]) {
      expect(view.getByText(text)).toBeInTheDocument();
    }
    expect(view.getByRole("heading", { name: "Event 7" })).toBeInTheDocument();
  });
});
