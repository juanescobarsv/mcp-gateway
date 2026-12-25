import { and, desc, eq, or, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type AuditBody } from "@mcpgw/shared";
import { append, type AuditTx } from "../audit/chain.js";
import { createNonce, wrapUntrusted } from "../firewall/index.js";
import { errorFields, executeCall, fingerprint, type PipelineDeps } from "../pipeline/pipeline.js";
import { decide } from "../policy/index.js";
import { redact } from "../redact/index.js";

export class ForbiddenError extends Error {
  constructor() {
    super("operator may not decide approvals");
    this.name = "ForbiddenError";
  }
}

class ConfigMismatchError extends Error {
  constructor(readonly part: "policy" | "key") {
    super(`this process and the gateway have a different ${part}`);
    this.name = "ConfigMismatchError";
  }
}

export const DecideInputSchema = z.object({
  id: z.uuid(),
  operatorId: z.uuid(),
  decision: z.enum(["approve", "reject"]),
  reason: z.string().max(500).optional(),
});
export type DecideInput = z.infer<typeof DecideInputSchema>;

export type DecideResult =
  | { ok: true; status: "executed" | "rejected" | "failed"; ruleId?: string }
  | {
      ok: false;
      error:
        | "not_found"
        | "conflict"
        | "expired"
        | "audit_unavailable"
        | "audit_unrecorded"
        | "config_mismatch";
    };

export type ApprovalStatus =
  | { status: "not_found" | "pending" | "approved" | "expired" }
  | { status: "executed" | "rejected" | "failed"; resultPurged: true }
  | { status: "executed"; content: string }
  | { status: "executed"; quarantined: true; signals: string[] }
  | { status: "rejected"; reason: string }
  | { status: "failed"; ruleId: string; reason: string };

const RefusalSchema = z.object({ ruleId: z.string(), reason: z.string() });
type Refusal = z.infer<typeof RefusalSchema>;
type Approval = typeof schema.approvals.$inferSelect;

type Claimed =
  | { kind: "done"; result: DecideResult }
  | { kind: "forbidden" }
  | { kind: "approved"; row: Approval; role: string };

/** Time after the upstream timeout in which a live process has recorded the result. */
const INTERRUPTED_AFTER_MS = 60_000;
const SWEEP_LIMIT = 100;

const SYSTEM = { type: "operator", operatorId: "system" } as const;

const bodyFor = (deps: PipelineDeps, row: Approval, actor: AuditBody["actor"]): AuditBody => ({
  v: 1,
  kind: "approval.decided",
  at: new Date().toISOString(),
  traceId: row.traceId,
  actor,
  tool: row.tool,
  policy: { version: deps.policy.version, sha: deps.policySha },
  approvalId: row.id,
  argsFp: fingerprint(deps.hmacKey, row.args),
});

const refuse = async (tx: AuditTx, row: Approval, refusal: Refusal) => {
  await tx.insert(schema.toolResults).values({
    approvalId: row.id,
    traceId: row.traceId,
    output: JSON.stringify(refusal),
  });
};

const recordExpiry = (deps: PipelineDeps, tx: AuditTx, row: Approval) =>
  append(tx, { ...bodyFor(deps, row, SYSTEM), effect: "deny", ruleId: "approval.expired" });

/**
 * The decision can run in another process than the request. Both must use the policy of the last
 * gateway start and the same HMAC key, or the re-check and the fingerprints mean nothing.
 */
async function assertSameConfig(deps: PipelineDeps, tx: AuditTx, row: Approval): Promise<void> {
  const [current] = await tx
    .select({ sha: schema.policyVersions.sha })
    .from(schema.policyVersions)
    .orderBy(desc(schema.policyVersions.loadedAt))
    .limit(1);
  if (current?.sha !== deps.policySha) throw new ConfigMismatchError("policy");
  const { auditEvents } = schema;
  const [requested] = await tx
    .select({ argsFp: sql<string | null>`${auditEvents.payload}->>'argsFp'` })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.kind, "approval.requested"),
        sql`${auditEvents.payload}->>'approvalId' = ${row.id}`,
      ),
    )
    .orderBy(desc(auditEvents.seq))
    .limit(1);
  if (requested?.argsFp !== fingerprint(deps.hmacKey, row.args)) {
    throw new ConfigMismatchError("key");
  }
}

async function claim(deps: PipelineDeps, input: DecideInput, tx: AuditTx): Promise<Claimed> {
  const { approvals, operators } = schema;
  const [operator] = await tx
    .select({ role: operators.role })
    .from(operators)
    .where(eq(operators.id, input.operatorId))
    .for("share");
  const actor = operator ? ({ type: "operator", operatorId: input.operatorId } as const) : SYSTEM;
  if (operator?.role !== "approver") {
    const [target] = await tx.select().from(approvals).where(eq(approvals.id, input.id));
    if (target) {
      await append(tx, {
        ...bodyFor(deps, target, actor),
        effect: "deny",
        ruleId: "operator.forbidden",
      });
    }
    return { kind: "forbidden" };
  }

  const [row] = await tx
    .update(approvals)
    .set({
      status: input.decision === "approve" ? "approved" : "rejected",
      decidedAt: sql`clock_timestamp()`,
      decidedBy: input.operatorId,
    })
    .where(
      and(
        eq(approvals.id, input.id),
        eq(approvals.status, "pending"),
        sql`${approvals.expiresAt} > clock_timestamp()`,
      ),
    )
    .returning();

  if (!row) {
    const [current] = await tx.select().from(approvals).where(eq(approvals.id, input.id));
    if (!current) return { kind: "done", result: { ok: false, error: "not_found" } };
    if (current.status === "pending") {
      const [lapsed] = await tx
        .update(approvals)
        .set({ status: "expired" })
        .where(and(eq(approvals.id, input.id), eq(approvals.status, "pending")))
        .returning();
      if (lapsed) await recordExpiry(deps, tx, lapsed);
    }
    const error =
      current.status === "pending" || current.status === "expired" ? "expired" : "conflict";
    return { kind: "done", result: { ok: false, error } };
  }

  if (input.decision === "reject") {
    const reason = redact(input.reason ?? "rejected by operator", deps.hmacKey).text;
    await refuse(tx, row, { ruleId: "approval.rejected", reason });
    await append(tx, { ...bodyFor(deps, row, actor), effect: "deny", ruleId: "approval.rejected" });
    return { kind: "done", result: { ok: true, status: "rejected" } };
  }

  await assertSameConfig(deps, tx, row);
  const [key] = await tx
    .select({ role: schema.agentKeys.role, revokedAt: schema.agentKeys.revokedAt })
    .from(schema.agentKeys)
    .where(eq(schema.agentKeys.id, row.agentKeyId));
  const role = key?.role ?? "";
  const recheck = decide(deps.policy, role, row.tool, row.args as Record<string, unknown>);
  const refusal: Refusal | undefined = key?.revokedAt
    ? { ruleId: "agent.revoked", reason: "agent key revoked" }
    : recheck.effect === "deny"
      ? { ruleId: recheck.ruleId, reason: recheck.reason }
      : undefined;
  if (refusal) {
    await tx.update(approvals).set({ status: "failed" }).where(eq(approvals.id, row.id));
    await refuse(tx, row, refusal);
    await append(tx, { ...bodyFor(deps, row, actor), effect: "deny", ruleId: refusal.ruleId });
    return { kind: "done", result: { ok: true, status: "failed", ruleId: refusal.ruleId } };
  }
  await append(tx, { ...bodyFor(deps, row, actor), effect: "allow", ruleId: row.ruleId });
  return { kind: "approved", row, role };
}

export async function decideApproval(raw: DecideInput, deps: PipelineDeps): Promise<DecideResult> {
  const input = DecideInputSchema.parse(raw);
  const started = performance.now();
  let claimed: Claimed;
  try {
    claimed = await deps.db.transaction((tx) => claim(deps, input, tx));
  } catch (error) {
    if (error instanceof ConfigMismatchError) {
      deps.logger.child(input.id).error("approval refused", { mismatch: error.part });
      return { ok: false, error: "config_mismatch" };
    }
    deps.logger.child(input.id).error("audit append failed", errorFields(error));
    return { ok: false, error: "audit_unavailable" };
  }
  if (claimed.kind === "forbidden") throw new ForbiddenError();
  if (claimed.kind === "done") return claimed.result;

  const { row, role } = claimed;
  const args = row.args as Record<string, unknown>;
  const outcome = await executeCall(
    deps,
    { agentKeyId: row.agentKeyId, role, tool: row.tool, args },
    {
      ...bodyFor(deps, row, { type: "operator", operatorId: input.operatorId }),
      kind: "approval.executed",
    },
    fingerprint(deps.hmacKey, args),
    { effect: "allow", ruleId: row.ruleId, reason: "approved" },
    started,
  );
  if (outcome.status !== "failed") return { ok: true, status: "executed" };
  if (outcome.ruleId === "audit.unrecorded") return { ok: false, error: "audit_unrecorded" };
  return { ok: true, status: "failed", ruleId: outcome.ruleId };
}

/**
 * Closes approvals that no process will close: pending ones past their expiry, and approved ones
 * whose process stopped before it recorded a result. An approved call is never run again.
 */
export async function sweepApprovals(deps: PipelineDeps): Promise<number> {
  const { approvals } = schema;
  const graceMs = deps.upstreamTimeoutMs + INTERRUPTED_AFTER_MS;
  const stale = or(
    and(eq(approvals.status, "pending"), sql`${approvals.expiresAt} <= clock_timestamp()`),
    and(
      eq(approvals.status, "approved"),
      sql`${approvals.decidedAt} < clock_timestamp() - ${`${graceMs} milliseconds`}::interval`,
    ),
  );
  const found = await deps.db
    .select({ id: approvals.id })
    .from(approvals)
    .where(stale)
    .limit(SWEEP_LIMIT);
  let closed = 0;
  for (const { id } of found) {
    await deps.db.transaction(async (tx) => {
      const [row] = await tx
        .update(approvals)
        .set({
          status: sql`case ${approvals.status} when 'approved' then 'failed' else 'expired' end`,
        })
        .where(and(eq(approvals.id, id), stale))
        .returning();
      if (!row) return;
      closed += 1;
      if (row.status === "expired") {
        await recordExpiry(deps, tx, row);
        return;
      }
      const ruleId = "approval.interrupted";
      await refuse(tx, row, {
        ruleId,
        reason: "no result was recorded; the call may have run, check before retrying",
      });
      await append(tx, {
        ...bodyFor(deps, row, SYSTEM),
        kind: "approval.executed",
        effect: "allow",
        ruleId,
        outcome: "unknown",
      });
    });
  }
  return closed;
}

export async function approvalStatus(
  input: { approvalId: string; agentKeyId: string },
  deps: Pick<PipelineDeps, "db">,
): Promise<ApprovalStatus> {
  const id = z.uuid().safeParse(input.approvalId);
  const key = z.uuid().safeParse(input.agentKeyId);
  if (!id.success || !key.success) return { status: "not_found" };
  const [found] = await deps.db
    .select({
      row: schema.approvals,
      lapsed: sql<boolean>`${schema.approvals.expiresAt} <= clock_timestamp()`,
    })
    .from(schema.approvals)
    .where(and(eq(schema.approvals.id, id.data), eq(schema.approvals.agentKeyId, key.data)));
  if (!found) return { status: "not_found" };
  const { row, lapsed } = found;
  if (row.status === "pending" && lapsed) return { status: "expired" };
  if (row.status !== "executed" && row.status !== "rejected" && row.status !== "failed") {
    return { status: row.status as "pending" | "approved" | "expired" };
  }
  const [result] = await deps.db
    .select()
    .from(schema.toolResults)
    .where(eq(schema.toolResults.approvalId, row.id));
  if (!result) return { status: row.status, resultPurged: true };
  if (row.status === "executed") {
    if (result.quarantined) {
      return { status: "executed", quarantined: true, signals: result.signalIds };
    }
    return { status: "executed", content: wrapUntrusted(createNonce(), row.tool, result.output) };
  }
  const { ruleId, reason } = RefusalSchema.parse(JSON.parse(result.output));
  return row.status === "rejected"
    ? { status: "rejected", reason }
    : { status: "failed", ruleId, reason };
}
