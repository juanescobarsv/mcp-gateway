import { EffectPill } from "@/components/audit/cells";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Panel } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import { Tag } from "@/components/ui/status-pill";
import { constraintLines, matrixOf, type PolicyView } from "@/lib/policies";

const timeOf = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");
const shortSha = (sha: string) => sha.slice(0, 12);

export function PolicyPanels({ view }: { view: PolicyView | null }) {
  if (!view) {
    return (
      <EmptyState title="No policy loaded">
        The gateway records a policy version when it starts.
      </EmptyState>
    );
  }
  const { active, versions } = view;
  const { roles, tools } = matrixOf(active.policy);
  const columns: Column<string>[] = [
    {
      key: "tool",
      header: "Tool",
      rowHeader: true,
      cell: (tool) => <span className="font-mono">{tool}</span>,
    },
    ...roles.map((role): Column<string> => ({
      key: role,
      header: role,
      cell: (tool) => {
        const rule = active.policy.roles[role]?.[tool];
        if (!rule) return <span className="text-fg-3">Default deny</span>;
        const lines = constraintLines(rule);
        return (
          <div data-testid="rule-cell" className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <EffectPill effect={rule.effect} />
              <span className="font-mono text-xs text-fg-2">{rule.id}</span>
            </div>
            {lines.length === 0 ? (
              <span className="text-xs text-fg-3">No argument constraints</span>
            ) : (
              <ul className="font-mono text-xs text-fg-2">
                {lines.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            )}
          </div>
        );
      },
    })),
  ];
  return (
    <>
      <Panel title="Active policy" meta={<Tag>{`default ${active.policy.default}`}</Tag>}>
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-fg-2">Version</dt>
          <dd className="font-mono tabular-nums">v{active.version}</dd>
          <dt className="text-fg-2">SHA-256</dt>
          <dd className="font-mono text-xs break-all">{active.sha}</dd>
          <dt className="text-fg-2">Loaded (UTC)</dt>
          <dd className="font-mono text-xs tabular-nums">{timeOf(active.loadedAt)}</dd>
          <dt className="text-fg-2">Injection</dt>
          <dd>{active.policy.injection}</dd>
        </dl>
      </Panel>
      <Panel title="Role by tool" meta="* marks a required argument" flush>
        <DataTable
          caption="Policy effects and argument constraints by role and tool"
          columns={columns}
          rows={tools}
          rowKey={(t) => t}
          minWidth="880px"
          dense
        />
      </Panel>
      <Panel title="Versions" meta={`${versions.length} recorded`} flush>
        <DataTable
          caption="Recorded policy versions"
          columns={[
            {
              key: "version",
              header: "Version",
              numeric: true,
              cell: (v) => `v${v.version}${v.version === active.version ? " (active)" : ""}`,
            },
            {
              key: "sha",
              header: "SHA-256",
              cell: (v) => <span className="font-mono text-xs">{shortSha(v.sha)}</span>,
            },
            {
              key: "at",
              header: "Loaded (UTC)",
              cell: (v) => (
                <span className="font-mono text-xs tabular-nums">{timeOf(v.loadedAt)}</span>
              ),
            },
          ]}
          rows={versions}
          rowKey={(v) => String(v.version)}
        />
      </Panel>
    </>
  );
}
