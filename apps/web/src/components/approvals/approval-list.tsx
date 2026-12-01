import Link from "next/link";
import { ageLabel, type ApprovalRow, type ApprovalStatus } from "@/lib/approvals";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Panel } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import { StatusPill } from "@/components/ui/status-pill";
import { DecideForm } from "./decide-form";

const mono = (value: string) => <span className="font-mono">{value}</span>;

export function QuarantineCount({ count }: { count: number }) {
  return count > 0 ? (
    <StatusPill tone="serious" icon="⚠" label={`${count} quarantined`} />
  ) : (
    <StatusPill tone="good" icon="✓" label="None quarantined" />
  );
}

const STATUS: Record<
  ApprovalStatus,
  { tone: "good" | "critical" | "warning" | "neutral"; icon: string; label: string }
> = {
  pending: { tone: "warning", icon: "◷", label: "Pending" },
  approved: { tone: "neutral", icon: "◇", label: "Approved" },
  executed: { tone: "good", icon: "✓", label: "Executed" },
  rejected: { tone: "neutral", icon: "✕", label: "Rejected" },
  failed: { tone: "critical", icon: "✕", label: "Failed" },
  expired: { tone: "neutral", icon: "◌", label: "Expired" },
};

export function ApprovalStatusPill({ status }: { status: ApprovalStatus }) {
  const s = STATUS[status];
  return <StatusPill tone={s.tone} icon={s.icon} label={s.label} />;
}

const AuditLink = ({ seq }: { seq: number | null }) =>
  seq === null ? (
    <span className="text-fg-3">-</span>
  ) : (
    <Link
      href={`/audit?event=${seq}`}
      className="font-mono tabular-nums text-accent underline-offset-2 hover:underline"
    >
      #{seq}
    </Link>
  );

const Args = ({ value }: { value: string }) => (
  <code className="block max-w-80 font-mono text-xs break-all whitespace-pre-wrap text-fg-2">
    {value}
  </code>
);

const timeOf = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");

function pendingColumns(now: Date, canDecide: boolean): Column<ApprovalRow>[] {
  const columns: Column<ApprovalRow>[] = [
    { key: "rule", header: "Rule", cell: (r) => mono(r.ruleId) },
    { key: "agent", header: "Agent", cell: (r) => mono(r.agentLabel) },
    { key: "tool", header: "Tool", cell: (r) => mono(r.tool) },
    { key: "args", header: "Args (redacted)", cell: (r) => <Args value={r.args} /> },
    {
      key: "age",
      header: "Age",
      numeric: true,
      cell: (r) => ageLabel(r.createdAt, now),
    },
    {
      key: "quarantined",
      header: "Quarantined, last 15 min",
      cell: (r) => <QuarantineCount count={r.quarantined} />,
    },
    { key: "audit", header: "Audit", cell: (r) => <AuditLink seq={r.auditSeq} /> },
  ];
  if (canDecide) {
    columns.push({ key: "decide", header: "Decision", cell: (r) => <DecideForm id={r.id} /> });
  }
  return columns;
}

const decidedColumns: Column<ApprovalRow>[] = [
  { key: "status", header: "Status", cell: (r) => <ApprovalStatusPill status={r.status} /> },
  { key: "rule", header: "Rule", cell: (r) => mono(r.ruleId) },
  { key: "agent", header: "Agent", cell: (r) => mono(r.agentLabel) },
  { key: "tool", header: "Tool", cell: (r) => mono(r.tool) },
  { key: "args", header: "Args (redacted)", cell: (r) => <Args value={r.args} /> },
  {
    key: "by",
    header: "Decided by",
    cell: (r) => r.decidedBy ?? <span className="text-fg-3">-</span>,
  },
  {
    key: "at",
    header: "Decided (UTC)",
    cell: (r) => (
      <span className="font-mono text-xs tabular-nums">
        {r.decidedAt ? timeOf(r.decidedAt) : "-"}
      </span>
    ),
  },
  { key: "audit", header: "Audit", cell: (r) => <AuditLink seq={r.auditSeq} /> },
];

export function ApprovalLists({
  pending,
  decided,
  canDecide,
  now = new Date(),
}: {
  pending: readonly ApprovalRow[];
  decided: readonly ApprovalRow[];
  canDecide: boolean;
  now?: Date;
}) {
  return (
    <>
      <Panel title="Pending" meta={`${pending.length} awaiting a decision`} flush>
        {pending.length === 0 ? (
          <EmptyState title="Nothing awaiting approval">
            Calls that need approval queue here for an approver.
          </EmptyState>
        ) : (
          <DataTable
            caption="Pending approvals"
            columns={pendingColumns(now, canDecide)}
            rows={pending}
            rowKey={(r) => r.id}
            rowProps={(r) => ({ "data-testid": `pending-${r.id}` })}
            minWidth="960px"
            dense
          />
        )}
      </Panel>
      {canDecide ? null : (
        <p className="text-xs text-fg-2">Viewers can read the queue but cannot decide.</p>
      )}
      <Panel title="History" meta="50 most recent decisions" flush>
        {decided.length === 0 ? (
          <EmptyState title="No decisions yet">Decided approvals appear here.</EmptyState>
        ) : (
          <DataTable
            caption="Decided approvals"
            columns={decidedColumns}
            rows={decided}
            rowKey={(r) => r.id}
            minWidth="880px"
            dense
          />
        )}
      </Panel>
    </>
  );
}
