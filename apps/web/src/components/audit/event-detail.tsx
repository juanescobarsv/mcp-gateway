import type { ReactNode } from "react";
import type { AuditDetail } from "@/lib/audit-rows";
import { Panel } from "@/components/ui/panel";
import { EffectPill, InjectionPill, redactionLabel, redactionTotal, timeOf } from "./cells";

const Mono = ({ value }: { value: string | number | null }) =>
  value === null ? (
    <span className="text-fg-3">-</span>
  ) : (
    <span className="font-mono break-all">{value}</span>
  );

export function EventDetail({ event: e, actions }: { event: AuditDetail; actions?: ReactNode }) {
  const rows: [string, ReactNode][] = [
    ["Time", <Mono key="t" value={e.at && `${e.at.slice(0, 10)} ${timeOf(e.at)}Z`} />],
    ["Kind", <Mono key="k" value={e.kind} />],
    ["Actor", <Mono key="a" value={e.agent} />],
    ["Role", e.role ?? "-"],
    ["Tool", <Mono key="tool" value={e.tool} />],
    ["Effect", <EffectPill key="e" effect={e.effect} />],
    ["Rule", <Mono key="r" value={e.ruleId} />],
    ["Outcome", <Mono key="o" value={e.outcome} />],
    ["Trace", <Mono key="tr" value={e.traceId} />],
    ["Approval", <Mono key="ap" value={e.approvalId} />],
    ["Args fingerprint", <Mono key="af" value={e.argsFp} />],
    ["Output fingerprint", <Mono key="of" value={e.outputFp} />],
    [
      "Redactions",
      e.redactions ? (
        <span key="rd" className="font-mono">
          {redactionTotal(e.redactions)}
          {redactionTotal(e.redactions) ? ` (${redactionLabel(e.redactions)})` : ""}
        </span>
      ) : (
        "-"
      ),
    ],
    ["Injection", <InjectionPill key="i" verdict={e.injection} />],
    ["Signals", <Mono key="s" value={e.injection?.signals.join(", ") || null} />],
    ["Latency ms", <Mono key="l" value={e.latencyMs?.toFixed(1) ?? null} />],
    ["Policy version", <Mono key="pv" value={e.policyVersion} />],
    ["Policy sha", <Mono key="ps" value={e.policySha} />],
    ["Prev hash", <Mono key="ph" value={e.prevHash} />],
    ["Hash", <Mono key="h" value={e.hash} />],
  ];
  return (
    <Panel title={`Event ${e.seq}`} actions={actions} testId="event-detail">
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-fg-2">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}
