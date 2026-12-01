import Link from "next/link";
import type { AuditDetail } from "@/lib/audit-rows";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Panel } from "@/components/ui/panel";
import { buttonClass, EmptyState } from "@/components/ui/states";
import { EffectPill, timeOf } from "./cells";

export const auditHref = (params: { before?: number | null; event?: number }): string => {
  const q = new URLSearchParams();
  if (params.before) q.set("before", String(params.before));
  if (params.event) q.set("event", String(params.event));
  const qs = q.toString();
  return qs ? `/audit?${qs}` : "/audit";
};

export function AuditTable({
  events,
  before,
  nextBefore,
  selected,
}: {
  events: AuditDetail[];
  before: number | null;
  nextBefore: number | null;
  selected: number | null;
}) {
  const columns: readonly Column<AuditDetail>[] = [
    { key: "seq", header: "Seq", numeric: true, cell: (r) => r.seq },
    {
      key: "at",
      header: "Time",
      cell: (r) => <span className="font-mono tabular-nums">{timeOf(r.at)}</span>,
    },
    { key: "kind", header: "Kind", cell: (r) => <span className="font-mono">{r.kind}</span> },
    { key: "actor", header: "Actor", cell: (r) => <span className="font-mono">{r.agent}</span> },
    {
      key: "tool",
      header: "Tool",
      cell: (r) => <span className="font-mono">{r.tool ?? "-"}</span>,
    },
    { key: "effect", header: "Effect", cell: (r) => <EffectPill effect={r.effect} /> },
    {
      key: "detail",
      header: "Detail",
      cell: (r) => (
        <Link
          href={auditHref({ before, event: r.seq })}
          className="text-accent underline-offset-2 hover:underline"
          aria-label={`View event ${r.seq}`}
          aria-current={r.seq === selected ? "true" : undefined}
        >
          View
        </Link>
      ),
    },
  ];
  return (
    <Panel
      title="Audit events"
      meta={<span>Newest first, 25 per page</span>}
      actions={
        <>
          {before ? (
            <Link href="/audit" className={buttonClass()}>
              Newest
            </Link>
          ) : null}
          {nextBefore ? (
            <Link href={auditHref({ before: nextBefore })} className={buttonClass()}>
              Older
            </Link>
          ) : null}
        </>
      }
      flush
      testId="audit-table"
    >
      {events.length === 0 ? (
        <div className="p-3">
          <EmptyState title="No audit events yet">
            Every gateway decision is appended here with its hash.
          </EmptyState>
        </div>
      ) : (
        <DataTable
          caption="Audit events by seq, newest first"
          columns={columns}
          rows={events}
          rowKey={(r) => String(r.seq)}
          rowProps={(r) => ({ "aria-selected": r.seq === selected || undefined })}
          minWidth="720px"
          dense
        />
      )}
    </Panel>
  );
}
