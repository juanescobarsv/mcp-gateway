"use client";

import { useState, useTransition } from "react";
import type { VerifyResult } from "@mcpgw/gateway/audit";
import { Panel } from "@/components/ui/panel";
import { buttonClass, ErrorState } from "@/components/ui/states";
import { StatusPill } from "@/components/ui/status-pill";

type State = { kind: "idle" } | { kind: "error" } | { kind: "done"; result: VerifyResult };

async function verifyViaApi(): Promise<VerifyResult> {
  const res = await fetch("/api/audit/verify", { cache: "no-store" });
  if (!res.ok) throw new Error(`verify ${res.status}`);
  return (await res.json()) as VerifyResult;
}

export function VerifyPanel({
  verify,
  viaApi = false,
}: {
  verify: () => Promise<VerifyResult>;
  viaApi?: boolean;
}) {
  const [state, setState] = useState<State>({ kind: "idle" });
  const [pending, start] = useTransition();

  const run = () =>
    start(async () => {
      try {
        setState({ kind: "done", result: await (viaApi ? verifyViaApi() : verify()) });
      } catch {
        setState({ kind: "error" });
      }
    });

  return (
    <Panel
      title="Chain integrity"
      actions={
        <button type="button" className={buttonClass("primary")} onClick={run} disabled={pending}>
          {pending ? "Verifying" : "Verify chain"}
        </button>
      }
      testId="verify-panel"
    >
      <div aria-live="polite" className="text-sm">
        {state.kind === "idle" ? (
          <p className="text-fg-2">
            Recomputes every hash from the genesis row. Finding a rewrite of the whole chain also
            needs the CLI and a head hash kept outside the database.
          </p>
        ) : null}
        {state.kind === "error" ? (
          <ErrorState title="Verification failed to run">Try again.</ErrorState>
        ) : null}
        {state.kind === "done" && state.result.ok ? (
          <p className="flex flex-wrap items-center gap-2">
            <StatusPill tone="good" icon="✓" label="Chain verified" boxed />
            <span className="font-mono tabular-nums">{state.result.rows} rows</span>
            {state.result.head ? (
              <span className="font-mono text-fg-2">head seq {state.result.head.seq}</span>
            ) : null}
          </p>
        ) : null}
        {state.kind === "done" && !state.result.ok ? (
          <p className="flex flex-wrap items-center gap-2">
            <StatusPill tone="critical" icon="✕" label="Chain broken" boxed />
            <span>
              first bad seq <span className="font-mono tabular-nums">{state.result.seq}</span>
            </span>
            <span className="text-fg-2">{state.result.reason}</span>
          </p>
        ) : null}
      </div>
    </Panel>
  );
}
