import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { RedactionDetail, RedactionSummary } from "@/lib/redactions";
import { RedactionDetailView } from "./redaction-detail";
import { RedactionList } from "./redaction-list";

afterEach(cleanup);

const counts = { email: 2, phone: 0, ssn: 1, card: 0, apiKey: 0 };
const summary = (over: Partial<RedactionSummary> = {}): RedactionSummary => ({
  id: "11111111-1111-4111-8111-111111111111",
  traceId: "trace-a",
  createdAt: new Date("2026-12-01T10:00:00Z"),
  quarantined: false,
  signalIds: [],
  counts,
  ...over,
});
const detail = (over: Partial<RedactionDetail> = {}): RedactionDetail => ({
  ...summary(),
  output: "Reach [EMAIL_1] or [EMAIL_2], ssn [SSN_1].",
  outputFp: "f".repeat(64),
  auditSeq: 42,
  tool: "tickets_get",
  ...over,
});

describe("RedactionList", () => {
  it("shows per-type counts, clean and quarantined status with signal ids", () => {
    render(
      <RedactionList
        rows={[
          summary(),
          summary({
            id: "22222222-2222-4222-8222-222222222222",
            quarantined: true,
            signalIds: ["override_phrase", "role_hijack"],
          }),
        ]}
      />,
    );
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0] as HTMLElement).getByText("Clean")).toBeTruthy();
    const q = within(rows[1] as HTMLElement);
    expect(q.getByText("Quarantined")).toBeTruthy();
    expect(q.getByText("override_phrase")).toBeTruthy();
    expect(q.getByText("role_hijack")).toBeTruthy();
    expect(screen.getByRole("link", { name: /^11111111/ }).getAttribute("href")).toBe(
      "/redactions/11111111-1111-4111-8111-111111111111",
    );
  });

  it("renders a designed empty state without rows", () => {
    render(<RedactionList rows={[]} />);
    expect(screen.getByRole("status").textContent).toContain("No tool results yet");
    expect(screen.queryByRole("table")).toBeNull();
  });
});

describe("RedactionDetailView", () => {
  it("highlights placeholders, shows the fingerprint and links the audit event", () => {
    const { container } = render(<RedactionDetailView result={detail()} />);
    const marks = container.querySelectorAll("mark");
    expect([...marks].map((m) => m.textContent)).toEqual(["[EMAIL_1]", "[EMAIL_2]", "[SSN_1]"]);
    expect(screen.getByText("f".repeat(64))).toBeTruthy();
    expect(screen.getByRole("link", { name: /audit event 42/i }).getAttribute("href")).toBe(
      "/audit?event=42",
    );
    expect(screen.queryByText("Quarantined")).toBeNull();
    expect(screen.queryByText(/output withheld/i)).toBeNull();
  });

  it("shows the critical status with icon, label and signal ids when quarantined", () => {
    render(
      <RedactionDetailView
        result={detail({ quarantined: true, signalIds: ["override_phrase"] })}
      />,
    );
    const status = screen.getByText("Quarantined");
    expect(status.className).toContain("text-critical-fg");
    expect(status.querySelector("[aria-hidden='true']")?.textContent).toBeTruthy();
    expect(screen.getByText("override_phrase")).toBeTruthy();
    expect(screen.getByText(/output withheld/i)).toBeTruthy();
    expect(screen.queryByText(/Reach/)).toBeNull();
  });

  it("omits the audit link when no completed event matches", () => {
    render(<RedactionDetailView result={detail({ auditSeq: null, outputFp: null })} />);
    expect(screen.queryByRole("link", { name: /audit event/i })).toBeNull();
    expect(screen.getAllByText("Not recorded")).toHaveLength(2);
  });
});
