import { StatusPill, Tag } from "@/components/ui/status-pill";
import { PII_LABELS, PII_TYPES } from "@/lib/redactions";
import type { RedactionCounts } from "@mcpgw/shared";

export function QuarantineStatus({ quarantined }: { quarantined: boolean }) {
  return quarantined ? (
    <StatusPill tone="critical" icon="✕" label="Quarantined" />
  ) : (
    <StatusPill tone="good" icon="✓" label="Clean" />
  );
}

export function SignalIds({ ids }: { ids: readonly string[] }) {
  if (ids.length === 0) return <span className="text-fg-3">none</span>;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {ids.map((id) => (
        <Tag key={id}>{id}</Tag>
      ))}
    </span>
  );
}

export function CountSummary({ counts }: { counts: RedactionCounts | null }) {
  if (!counts) return <span className="text-fg-3">Not recorded</span>;
  return (
    <span className="inline-flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs tabular-nums">
      {PII_TYPES.map((t) => (
        <span key={t} className={counts[t] === 0 ? "text-fg-3" : "text-fg"}>
          {PII_LABELS[t]} {counts[t]}
        </span>
      ))}
    </span>
  );
}
