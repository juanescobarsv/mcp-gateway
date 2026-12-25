import Link from "next/link";
import type { ReactNode } from "react";
import { Panel } from "@/components/ui/panel";
import { splitPlaceholders, type RedactionDetail } from "@/lib/redactions";
import { CountSummary, QuarantineStatus, SignalIds } from "./redaction-status";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-fg-2">{label}</dt>
      <dd className="min-w-0 text-sm break-all">{children}</dd>
    </div>
  );
}

function RedactedOutput({ output }: { output: string }) {
  return (
    <Panel
      title="Redacted output"
      meta="Detected values are replaced before storage. Undetected ones can remain."
    >
      <pre className="font-mono text-sm break-words whitespace-pre-wrap">
        {splitPlaceholders(output).map((part, i) =>
          part.placeholder ? (
            <mark key={i} className="rounded-tag bg-raised px-1 text-accent">
              {part.text}
            </mark>
          ) : (
            <span key={i}>{part.text}</span>
          ),
        )}
      </pre>
    </Panel>
  );
}

export function RedactionDetailView({ result }: { result: RedactionDetail }) {
  return (
    <div className="flex flex-col gap-4">
      <Panel title="Summary">
        <dl className="grid gap-3 sm:grid-cols-2">
          <Field label="Status">
            <QuarantineStatus quarantined={result.quarantined} />
          </Field>
          <Field label="Signal ids">
            <SignalIds ids={result.signalIds} />
          </Field>
          <Field label="Redactions">
            <CountSummary counts={result.counts} />
          </Field>
          <Field label="Tool">
            <span className="font-mono">{result.tool ?? "Not recorded"}</span>
          </Field>
          <Field label="Output fingerprint">
            <span className="font-mono text-xs">{result.outputFp ?? "Not recorded"}</span>
          </Field>
          <Field label="Audit">
            {result.auditSeq === null ? (
              <span className="text-fg-3">Not recorded</span>
            ) : (
              <Link
                href={`/audit?event=${result.auditSeq}`}
                className="font-mono text-accent underline-offset-2 hover:underline"
              >
                Audit event {result.auditSeq}
              </Link>
            )}
          </Field>
        </dl>
      </Panel>
      {result.quarantined ? (
        <Panel title="Redacted output">
          <p className="text-sm text-fg-2">
            Output withheld: this result is quarantined and its text is never rendered.
          </p>
        </Panel>
      ) : (
        <RedactedOutput output={result.output} />
      )}
    </div>
  );
}
