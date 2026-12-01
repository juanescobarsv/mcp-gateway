import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadPolicy } from "@mcpgw/gateway";
import type { ApprovalRow } from "@/lib/approvals";
import type { PolicyView } from "@/lib/policies";
import { PolicyPanels } from "@/components/policies/policy-matrix";
import { ApprovalLists } from "./approval-list";
import { DecideForm } from "./decide-form";

vi.mock("@/lib/approval-actions", () => ({ decideApprovalAction: vi.fn() }));

const NOW = new Date("2026-12-01T12:00:00Z");
const row = (over: Partial<ApprovalRow> = {}): ApprovalRow => ({
  id: "5b0b3b0e-6f0f-4d7c-8a3e-2f6f7f3e9a11",
  status: "pending",
  agentLabel: "billing-agent",
  tool: "billing_refund",
  args: '{"customer_id":"1","note":"[EMAIL_1]"}',
  ruleId: "billing.refund",
  createdAt: new Date(NOW.getTime() - 5 * 60_000),
  expiresAt: new Date(NOW.getTime() + 10 * 60_000),
  decidedAt: null,
  decidedBy: null,
  quarantined: 0,
  auditSeq: 42,
  ...over,
});

afterEach(cleanup);

describe("approval queue rendering", () => {
  it("shows redacted args, rule, agent, age and an audit link", () => {
    const html = renderToStaticMarkup(
      <ApprovalLists pending={[row()]} decided={[]} canDecide now={NOW} />,
    );
    expect(html).toContain("[EMAIL_1]");
    expect(html).toContain("billing.refund");
    expect(html).toContain("billing-agent");
    expect(html).toContain("5m");
    expect(html).toContain('href="/audit?event=42"');
  });

  it("shows the quarantine count when at least 1 and the zero state otherwise", () => {
    const some = renderToStaticMarkup(
      <ApprovalLists pending={[row({ quarantined: 3 })]} decided={[]} canDecide now={NOW} />,
    );
    expect(some).toContain("3 quarantined");
    expect(some).not.toContain("None quarantined");
    const none = renderToStaticMarkup(
      <ApprovalLists pending={[row({ quarantined: 0 })]} decided={[]} canDecide now={NOW} />,
    );
    expect(none).toContain("None quarantined");
    expect(none).not.toMatch(/\d+ quarantined/);
  });

  it("renders approve and reject for an approver only", () => {
    const approver = renderToStaticMarkup(
      <ApprovalLists pending={[row()]} decided={[]} canDecide now={NOW} />,
    );
    expect(approver).toContain("Approve");
    expect(approver).toContain("Reject");
    const viewer = renderToStaticMarkup(
      <ApprovalLists pending={[row()]} decided={[]} canDecide={false} now={NOW} />,
    );
    expect(viewer).not.toContain("Approve");
    expect(viewer).not.toContain("Reject");
    expect(viewer).toContain("billing.refund");
  });

  it("moves a decided row to history with its status", () => {
    const executed = row({ status: "executed", decidedBy: "approver@mcpgw.local", decidedAt: NOW });
    const html = renderToStaticMarkup(
      <ApprovalLists pending={[]} decided={[executed]} canDecide now={NOW} />,
    );
    expect(html).toContain("Nothing awaiting approval");
    expect(html).toContain("Executed");
    expect(html).toContain("approver@mcpgw.local");
  });

  it("renders designed empty states", () => {
    const html = renderToStaticMarkup(
      <ApprovalLists pending={[]} decided={[]} canDecide now={NOW} />,
    );
    expect(html).toContain("Nothing awaiting approval");
    expect(html).toContain("No decisions yet");
  });
});

describe("DecideForm", () => {
  it("shows the validation error and keeps the buttons when reject has no reason", async () => {
    const action = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      error: "Enter a reason to reject.",
    });
    render(<DecideForm id="x" action={action} />);
    fireEvent.click(screen.getByRole("button", { name: /Reject/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a reason to reject.");
    expect(screen.getByRole("button", { name: /Reject/ })).toBeEnabled();
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    const submitted = action.mock.calls[0]?.[1] as FormData;
    expect(submitted.get("decision")).toBe("reject");
  });

  it("shows no error before submit", () => {
    render(<DecideForm id="x" action={vi.fn()} />);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("policies matrix", () => {
  const { policy, sha } = loadPolicy(
    resolve(process.cwd(), "../../packages/gateway/policies/v1.json"),
  );
  const view: PolicyView = {
    active: { version: policy.version, sha, loadedAt: NOW, policy },
    versions: [{ version: policy.version, sha, loadedAt: NOW }],
  };

  it("renders one cell per rule", () => {
    const ruleCount = Object.values(policy.roles).reduce(
      (n, tools) => n + Object.keys(tools).length,
      0,
    );
    expect(ruleCount).toBeGreaterThan(0);
    const { container } = render(<PolicyPanels view={view} />);
    expect(container.querySelectorAll('[data-testid="rule-cell"]')).toHaveLength(ruleCount);
  });

  it("shows version, full sha, effects and constraints", () => {
    const html = renderToStaticMarkup(<PolicyPanels view={view} />);
    expect(html).toContain(sha);
    expect(html).toContain(`v${policy.version}`);
    expect(html).toContain("Needs approval");
    expect(html).toContain("amount*: number, min 0.01, max 500");
    expect(html).toContain("rate 5/min");
  });

  it("renders the empty state when no policy is recorded", () => {
    expect(renderToStaticMarkup(<PolicyPanels view={null} />)).toContain("No policy loaded");
  });
});
