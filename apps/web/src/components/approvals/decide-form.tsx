"use client";

import { useActionState } from "react";
import { decideApprovalAction, type DecideState } from "@/lib/approval-actions";
import { buttonClass } from "@/components/ui/states";

const INPUT =
  "min-h-11 w-full rounded-control border border-line-strong bg-surface px-2 text-sm text-fg md:min-h-8";

export function DecideForm({
  id,
  action = decideApprovalAction,
}: {
  id: string;
  action?: (prev: DecideState, form: FormData) => Promise<DecideState>;
}) {
  const [state, submit, pending] = useActionState<DecideState, FormData>(action, { ok: null });
  const error = state.ok === false ? state.error : null;
  const errorId = `reason-error-${id}`;
  return (
    <form action={submit} className="flex min-w-56 flex-col gap-1.5">
      <input type="hidden" name="id" value={id} />
      <label className="sr-only" htmlFor={`reason-${id}`}>
        Reason (required to reject)
      </label>
      <input
        id={`reason-${id}`}
        name="reason"
        type="text"
        maxLength={500}
        placeholder="Reason (required to reject)"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className={INPUT}
      />
      <div className="flex gap-2">
        <button
          type="submit"
          name="decision"
          value="approve"
          disabled={pending}
          className={buttonClass("primary")}
        >
          <span aria-hidden="true">✓</span> Approve
        </button>
        <button
          type="submit"
          name="decision"
          value="reject"
          disabled={pending}
          className={buttonClass("secondary")}
        >
          <span aria-hidden="true">✕</span> Reject
        </button>
      </div>
      {error ? (
        <p id={errorId} role="alert" className="text-xs text-critical-fg">
          <span aria-hidden="true">✕ </span>
          {error}
        </p>
      ) : null}
    </form>
  );
}
