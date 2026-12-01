import Link from "next/link";
import { DataTable, type Column } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/states";
import { PII_LABELS, PII_TYPES, type RedactionSummary } from "@/lib/redactions";
import { QuarantineStatus, SignalIds } from "./redaction-status";

const columns: Column<RedactionSummary>[] = [
  {
    key: "id",
    header: "Result",
    rowHeader: true,
    cell: (r) => (
      <Link
        href={`/redactions/${r.id}`}
        className="font-mono tabular-nums text-accent underline-offset-2 hover:underline"
      >
        {r.id.slice(0, 8)}
      </Link>
    ),
  },
  {
    key: "at",
    header: "Time (UTC)",
    cell: (r) => (
      <span className="font-mono text-xs tabular-nums">
        {r.createdAt.toISOString().slice(0, 19).replace("T", " ")}
      </span>
    ),
  },
  ...PII_TYPES.map((t): Column<RedactionSummary> => ({
    key: t,
    header: PII_LABELS[t],
    numeric: true,
    cell: (r) => (r.counts ? String(r.counts[t]) : "–"),
  })),
  {
    key: "status",
    header: "Status",
    cell: (r) => <QuarantineStatus quarantined={r.quarantined} />,
  },
  { key: "signals", header: "Signals", cell: (r) => <SignalIds ids={r.signalIds} /> },
];

export function RedactionList({ rows }: { rows: readonly RedactionSummary[] }) {
  if (rows.length === 0) {
    return (
      <EmptyState title="No tool results yet">
        Results appear here after the first allowed call completes.
      </EmptyState>
    );
  }
  return (
    <DataTable
      caption="Tool results with redaction counts"
      columns={columns}
      rows={rows}
      rowKey={(r) => r.id}
      minWidth="760px"
      dense
    />
  );
}
