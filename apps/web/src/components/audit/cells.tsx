import type { Decision, InjectionVerdict, RedactionCounts } from "@mcpgw/shared";
import { StatusPill } from "@/components/ui/status-pill";

export const redactionTotal = (r: RedactionCounts): number =>
  r.email + r.phone + r.ssn + r.card + r.apiKey;

export const timeOf = (iso: string | null): string => iso?.slice(11, 19) ?? "-";

const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/;

export const ActorId = ({ id }: { id: string }) => (
  <span className="font-mono" title={id}>
    {UUID.test(id) ? id.slice(0, 8) : id}
  </span>
);

const dash = <span className="text-fg-3">-</span>;

export function EffectPill({ effect }: { effect: Decision | null }) {
  if (effect === "allow") return <StatusPill tone="good" icon="✓" label="Allow" />;
  if (effect === "deny") return <StatusPill tone="critical" icon="✕" label="Deny" />;
  if (effect === "needs_approval") {
    return <StatusPill tone="warning" icon="◷" label="Needs approval" />;
  }
  return dash;
}

export function InjectionPill({ verdict }: { verdict: InjectionVerdict | null }) {
  if (!verdict) return dash;
  const score = verdict.score.toFixed(2);
  return verdict.verdict === "quarantined" ? (
    <StatusPill tone="serious" icon="⚠" label={`Quarantined ${score}`} />
  ) : (
    <StatusPill tone="good" icon="✓" label={`Clean ${score}`} />
  );
}

export const redactionLabel = (r: RedactionCounts): string =>
  Object.entries(r)
    .filter(([, n]) => n > 0)
    .map(([type, n]) => `${type} ${n}`)
    .join(", ");

export function RedactionCell({ counts }: { counts: RedactionCounts | null }) {
  if (!counts) return dash;
  const total = redactionTotal(counts);
  return (
    <span className="font-mono tabular-nums" title={total ? redactionLabel(counts) : undefined}>
      {total}
    </span>
  );
}
