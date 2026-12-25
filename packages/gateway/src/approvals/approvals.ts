import { and, eq, sql } from "drizzle-orm";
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
      error: "not_found" | "conflict" | "expired" | "audit_unavailable" | "audit_unrecorded";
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
  { kind: "done"; result: DecideResult } | { kind: "approved"; row: Approval; role: string };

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

async function claim(deps: PipelineDeps, input: DecideInput, tx: AuditTx): Promise<Claimed> {
  const actor = { type: "operator", operatorId: input.operatorId } as const;
  const { approvals } = schema;
  const [row] = await tx
    .update(approvals)
    .set({
      status: input.decision === "approve" ? "approved" : "rejected",
      decidedAt: new Date(),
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
      if (lapsed) {
        await append(tx, {
          ...bodyFor(deps, lapsed, SYSTEM),
          effect: "deny",
          ruleId: "approval.expired",
        });
      }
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
  const [operator] = await deps.db
    .select({ role: schema.operators.role })
    .from(schema.operators)
    .where(eq(schema.operators.id, input.operatorId));
  if (operator?.role !== "approver") throw new ForbiddenError();

  const started = performance.now();
  let claimed: Claimed;
  try {
    claimed = await deps.db.transaction((tx) => claim(deps, input, tx));
  } catch (error) {
    deps.logger.child(input.id).error("audit append failed", errorFields(error));
    return { ok: false, error: "audit_unavailable" };
  }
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

export async function approvalStatus(
  input: { approvalId: string; agentKeyId: string },
  deps: Pick<PipelineDeps, "db">,
): Promise<ApprovalStatus> {
  const id = z.uuid().safeParse(input.approvalId);
  const key = z.uuid().safeParse(input.agentKeyId);
  if (!id.success || !key.success) return { status: "not_found" };
  const [row] = await deps.db
    .select()
    .from(schema.approvals)
    .where(and(eq(schema.approvals.id, id.data), eq(schema.approvals.agentKeyId, key.data)));
  if (!row) return { status: "not_found" };
  if (row.status === "pending" && row.expiresAt.getTime() <= Date.now()) {
    return { status: "expired" };
  }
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
