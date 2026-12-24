"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Decision } from "@mcpgw/shared";
import type { CallRow } from "@/lib/audit-rows";
import {
  ActorId,
  EffectPill,
  InjectionPill,
  RedactionCell,
  timeOf,
} from "@/components/audit/cells";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Panel } from "@/components/ui/panel";
import { EmptyState, ErrorState } from "@/components/ui/states";

export const POLL_MS = 2000;
const EFFECTS: readonly Decision[] = ["allow", "deny", "needs_approval"];
const MAX_ROWS = 500;

export class SessionExpiredError extends Error {}

export async function fetchCallsAfter(after: number): Promise<CallRow[]> {
  const res = await fetch(`/api/calls?after=${after}`, { cache: "no-store" });
  if (res.status === 401) throw new SessionExpiredError();
  if (!res.ok) throw new Error(`calls feed ${res.status}`);
  return ((await res.json()) as { rows: CallRow[] }).rows;
}

const mono = (value: string | null) =>
  value === null ? (
    <span className="text-fg-3">-</span>
  ) : (
    <span className="font-mono">{value}</span>
  );

const COLUMNS: readonly Column<CallRow>[] = [
  { key: "seq", header: "Seq", numeric: true, cell: (r) => r.seq },
  {
    key: "at",
    header: "Time",
    cell: (r) => <span className="font-mono tabular-nums">{timeOf(r.at)}</span>,
  },
  { key: "agent", header: "Agent", cell: (r) => <ActorId id={r.agent} /> },
  { key: "role", header: "Role", cell: (r) => r.role ?? "-" },
  { key: "tool", header: "Tool", cell: (r) => mono(r.tool) },
  { key: "effect", header: "Effect", cell: (r) => <EffectPill effect={r.effect} /> },
  { key: "rule", header: "Rule", cell: (r) => mono(r.ruleId) },
  {
    key: "redactions",
    header: "Redactions",
    numeric: true,
    cell: (r) => <RedactionCell counts={r.redactions} />,
  },
  { key: "injection", header: "Injection", cell: (r) => <InjectionPill verdict={r.injection} /> },
  {
    key: "latency",
    header: "Latency ms",
    numeric: true,
    cell: (r) => r.latencyMs?.toFixed(1) ?? "-",
  },
];

const SELECT =
  "min-h-11 rounded-control border border-line-strong bg-surface px-2 text-sm text-fg md:min-h-8";

export function CallsFeed({
  initial,
  fetchAfter = fetchCallsAfter,
  intervalMs = POLL_MS,
  live = true,
}: {
  initial: CallRow[];
  fetchAfter?: (after: number) => Promise<CallRow[]>;
  intervalMs?: number;
  live?: boolean;
}) {
  const [rows, setRows] = useState(initial);
  const [failed, setFailed] = useState(false);
  const [expired, setExpired] = useState(false);
  const [role, setRole] = useState("");
  const [effect, setEffect] = useState("");
  const cursor = useRef(initial.at(-1)?.seq ?? 0);

  useEffect(() => {
    if (!live) return;
    let mounted = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const fresh = await fetchAfter(cursor.current);
        if (!mounted) return;
        setFailed(false);
        const unseen = fresh.filter((r) => r.seq > cursor.current);
        if (unseen.length > 0) {
          cursor.current = unseen.at(-1)!.seq;
          setRows((prev) => [...prev, ...unseen].slice(-MAX_ROWS));
        }
      } catch (error) {
        if (!mounted) return;
        if (error instanceof SessionExpiredError) {
          setExpired(true);
          return;
        }
        setFailed(true);
      }
      if (mounted) timer = setTimeout(() => void tick(), intervalMs);
    };
    timer = setTimeout(() => void tick(), intervalMs);
    return () => {
      mounted = false;
      clearTimeout(timer);
    };
  }, [fetchAfter, intervalMs, live]);

  const roles = useMemo(
    () => [...new Set(rows.flatMap((r) => (r.role ? [r.role] : [])))].sort(),
    [rows],
  );
  const visible = useMemo(
    () =>
      rows.filter((r) => (!role || r.role === role) && (!effect || r.effect === effect)).reverse(),
    [rows, role, effect],
  );

  return (
    <Panel
      title="Tool calls"
      meta={
        <span aria-live="polite" aria-atomic="true" className="font-mono tabular-nums">
          {visible.length} shown
        </span>
      }
      actions={
        <>
          <label className="flex items-center gap-1">
            <span>Role</span>
            <select className={SELECT} value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="">All</option>
              {roles.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1">
            <span>Effect</span>
            <select className={SELECT} value={effect} onChange={(e) => setEffect(e.target.value)}>
              <option value="">All</option>
              {EFFECTS.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
          </label>
        </>
      }
      flush
      testId="calls-feed"
    >
      {expired ? (
        <div className="p-3">
          <ErrorState title="Sign-in expired">
            <a className="underline" href="/login">
              Sign in again
            </a>{" "}
            to resume the live feed.
          </ErrorState>
        </div>
      ) : null}
      {failed ? (
        <div className="p-3">
          <ErrorState title="Live feed paused">Retrying every 2 seconds.</ErrorState>
        </div>
      ) : null}
      {visible.length === 0 ? (
        <div className="p-3">
          <EmptyState title={rows.length === 0 ? "No calls yet" : "No calls match these filters"}>
            {rows.length === 0
              ? "Calls appear here as agents invoke tools."
              : "Clear a filter to see every call."}
          </EmptyState>
        </div>
      ) : (
        <DataTable
          caption="Tool calls, newest first"
          columns={COLUMNS}
          rows={visible}
          rowKey={(r) => String(r.seq)}
          minWidth="960px"
          dense
        />
      )}
    </Panel>
  );
}
