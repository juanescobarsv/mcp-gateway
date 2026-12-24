import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CallRow } from "@/lib/audit-rows";
import { CallsFeed, SessionExpiredError } from "./calls-feed";

const row = (seq: number, over: Partial<CallRow> = {}): CallRow => ({
  seq,
  at: `2026-12-01T10:00:${String(seq).padStart(2, "0")}.000Z`,
  kind: "call.completed",
  agent: `key-${seq}`,
  role: "support",
  tool: `tool_${seq}`,
  effect: "allow",
  ruleId: "r1",
  redactions: { email: 2, phone: 0, ssn: 0, card: 0, apiKey: 1 },
  injection: { score: 0.1, verdict: "clean", signals: [] },
  latencyMs: 12,
  ...over,
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const tick = (ms = 2000) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("CallsFeed", () => {
  it("announces the shown count through a polite live region as rows arrive", async () => {
    const fetchAfter = vi
      .fn()
      .mockResolvedValueOnce([row(2)])
      .mockResolvedValue([]);
    render(<CallsFeed initial={[row(1)]} fetchAfter={fetchAfter} />);
    const live = () => document.querySelector('[aria-live="polite"][aria-atomic="true"]');
    expect(live()).toHaveTextContent("1 shown");
    await tick();
    expect(live()).toHaveTextContent("2 shown");
  });

  it("does not poll when the feed is recorded", async () => {
    const fetchAfter = vi.fn().mockResolvedValue([]);
    render(<CallsFeed initial={[row(1)]} fetchAfter={fetchAfter} live={false} />);
    await tick(10_000);
    expect(fetchAfter).not.toHaveBeenCalled();
  });

  it("shortens agent key ids and rounds latency", () => {
    const agent = "0f8fad5b-d9cb-469f-a165-70867728950e";
    render(
      <CallsFeed initial={[row(1, { agent, latencyMs: 1308.828791 })]} fetchAfter={vi.fn()} />,
    );
    expect(screen.getByText("0f8fad5b")).toHaveAttribute("title", agent);
    expect(screen.getByText("1308.8")).toBeInTheDocument();
  });

  it("renders the columns for an initial row with counts only", () => {
    render(<CallsFeed initial={[row(1)]} fetchAfter={vi.fn()} />);
    const table = screen.getByRole("table");
    for (const h of [
      "Time",
      "Agent",
      "Role",
      "Tool",
      "Effect",
      "Rule",
      "Redactions",
      "Injection",
      "Latency ms",
    ]) {
      expect(within(table).getByRole("columnheader", { name: h })).toBeInTheDocument();
    }
    expect(within(table).getByText("tool_1")).toBeInTheDocument();
    expect(within(table).getByText("Allow")).toBeInTheDocument();
    expect(within(table).getByText("Clean 0.10")).toBeInTheDocument();
    expect(within(table).getByText("3")).toHaveAttribute("title", "email 2, apiKey 1");
  });

  it("shows a newly appended event after one poll, using the last seq as the cursor", async () => {
    const fetchAfter = vi
      .fn()
      .mockResolvedValueOnce([row(2, { tool: "new_tool" })])
      .mockResolvedValue([]);
    render(<CallsFeed initial={[row(1)]} fetchAfter={fetchAfter} />);
    expect(screen.queryByText("new_tool")).not.toBeInTheDocument();
    await tick(1999);
    expect(fetchAfter).not.toHaveBeenCalled();
    await tick(1);
    expect(fetchAfter).toHaveBeenCalledWith(1);
    expect(screen.getByText("new_tool")).toBeInTheDocument();
    await tick();
    expect(fetchAfter).toHaveBeenLastCalledWith(2);
  });

  it("lists newest first", async () => {
    const fetchAfter = vi
      .fn()
      .mockResolvedValueOnce([row(2)])
      .mockResolvedValue([]);
    render(<CallsFeed initial={[row(1)]} fetchAfter={fetchAfter} />);
    await tick();
    const tools = screen.getAllByText(/^tool_\d$/).map((n) => n.textContent);
    expect(tools).toEqual(["tool_2", "tool_1"]);
  });

  it("filters by role and effect", () => {
    const rows = [
      row(1, { role: "support", effect: "allow", tool: "a_tool" }),
      row(2, { role: "ops", effect: "deny", tool: "b_tool" }),
    ];
    render(<CallsFeed initial={rows} fetchAfter={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "ops" } });
    expect(screen.getByText("b_tool")).toBeInTheDocument();
    expect(screen.queryByText("a_tool")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Effect"), { target: { value: "allow" } });
    expect(screen.getByText("a_tool")).toBeInTheDocument();
    expect(screen.queryByText("b_tool")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Effect"), { target: { value: "needs_approval" } });
    expect(screen.getByText("No calls match these filters")).toBeInTheDocument();
  });

  it("shows the designed empty state with no rows", () => {
    render(<CallsFeed initial={[]} fetchAfter={vi.fn()} />);
    expect(screen.getByText("No calls yet")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows an error state when polling fails and recovers on the next poll", async () => {
    const fetchAfter = vi
      .fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValue([row(2, { tool: "back_tool" })]);
    render(<CallsFeed initial={[row(1)]} fetchAfter={fetchAfter} />);
    await tick();
    expect(screen.getByRole("alert")).toHaveTextContent("Live feed paused");
    expect(screen.getByText("tool_1")).toBeInTheDocument();
    await tick();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("back_tool")).toBeInTheDocument();
  });

  it("never overlaps polls: a slow fetch yields one row per seq", async () => {
    const slow = (rows: CallRow[]) =>
      new Promise<CallRow[]>((resolve) => setTimeout(() => resolve(rows), 3000));
    const fetchAfter = vi
      .fn()
      .mockImplementationOnce(() => slow([row(2, { tool: "slow_tool" })]))
      .mockImplementation(() => slow([]));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<CallsFeed initial={[row(1)]} fetchAfter={fetchAfter} />);
    await tick(8000);
    expect(fetchAfter.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining([1]));
    expect(fetchAfter.mock.calls.every((c, i) => i === 0 || c[0] === 2)).toBe(true);
    expect(screen.getAllByText("slow_tool")).toHaveLength(1);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it("ignores rows at or below the cursor", async () => {
    const fetchAfter = vi.fn().mockResolvedValue([row(1, { tool: "dup_tool" }), row(2)]);
    render(<CallsFeed initial={[row(1)]} fetchAfter={fetchAfter} />);
    await tick();
    expect(screen.getAllByText("tool_1")).toHaveLength(1);
    expect(screen.queryByText("dup_tool")).not.toBeInTheDocument();
    expect(screen.getByText("tool_2")).toBeInTheDocument();
  });

  it("shows a sign-in-expired state on 401 and stops polling", async () => {
    const fetchAfter = vi.fn().mockRejectedValue(new SessionExpiredError());
    render(<CallsFeed initial={[row(1)]} fetchAfter={fetchAfter} />);
    await tick();
    expect(screen.getByRole("alert")).toHaveTextContent("Sign-in expired");
    expect(screen.getByRole("link", { name: "Sign in again" })).toHaveAttribute("href", "/login");
    await tick(6000);
    expect(fetchAfter).toHaveBeenCalledTimes(1);
  });

  it("stops polling on unmount", async () => {
    const fetchAfter = vi.fn().mockResolvedValue([]);
    const { unmount } = render(<CallsFeed initial={[]} fetchAfter={fetchAfter} />);
    await tick();
    expect(fetchAfter).toHaveBeenCalledTimes(1);
    unmount();
    await tick(6000);
    expect(fetchAfter).toHaveBeenCalledTimes(1);
  });
});
