import { createHmac, randomUUID } from "node:crypto";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  ToolCallRequestSchema,
  BoundedArgsSchema,
  canonicalJson,
  schema,
  type AuditBody,
  type CallOutcome,
  type Db,
  type Logger,
} from "@mcpgw/shared";
import { AUDIT_LOCK_TIMEOUT_MS, append, type AuditTx } from "../audit/chain.js";
import { TOOL_FORMAT, createNonce, wrapUntrusted, type Classifier } from "../firewall/index.js";
import { decide, type PolicyDecision, type PolicyFile } from "../policy/index.js";
import { redact } from "../redact/index.js";

export const CallContextSchema = ToolCallRequestSchema.extend({
  agentKeyId: z.string().min(1),
  role: z.string().regex(TOOL_FORMAT),
  tool: z.string().regex(TOOL_FORMAT),
  traceId: z.string().min(1).optional(),
});
export type CallContext = z.infer<typeof CallContextSchema>;

export interface PipelineDeps {
  db: Db;
  policy: PolicyFile;
  policySha: string;
  hmacKey: string;
  tools: ReadonlyMap<string, Client>;
  classifier: Classifier;
  logger: Logger;
  approvalTtlMs: number;
  upstreamTimeoutMs: number;
  maxOutputChars: number;
}

export const RATE_LOCK_NAMESPACE = 7_243_002;
const RATE_WINDOW = sql`interval '1 minute'`;

export const fingerprint = (key: string, value: unknown) =>
  createHmac("sha256", key).update(canonicalJson(value)).digest("hex");

const codeOf = (error: unknown): string | undefined => {
  const { code, cause } = (error ?? {}) as { code?: unknown; cause?: unknown };
  if (typeof code === "string") return code;
  return cause ? codeOf(cause) : undefined;
};

export const errorFields = (error: unknown) => ({
  error: error instanceof Error ? error.name : "unknown",
  code: codeOf(error),
});

type Decided = { decision: PolicyDecision; approvalId?: string };

async function recordDecision(
  deps: PipelineDeps,
  base: AuditBody,
  ctx: CallContext,
  argsFp: string | undefined,
  initial: PolicyDecision,
): Promise<Decided> {
  return deps.db.transaction(async (tx: AuditTx) => {
    let decision = initial;
    await tx.execute(sql`select set_config('lock_timeout', ${`${AUDIT_LOCK_TIMEOUT_MS}ms`}, true)`);
    if (decision.effect !== "deny" && decision.rateLimitPerMinute) {
      await tx.execute(
        sql`select pg_advisory_xact_lock(${RATE_LOCK_NAMESPACE}, hashtext(${`${ctx.role}:${ctx.tool}`}))`,
      );
      const res = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from audit_events
        where kind = 'call.decided' and tool = ${ctx.tool}
          and payload->>'effect' in ('allow', 'needs_approval')
          and payload->'actor'->>'role' = ${ctx.role}
          and at > clock_timestamp() - ${RATE_WINDOW}`);
      if ((res.rows[0]?.n ?? 0) >= decision.rateLimitPerMinute) {
        decision = { effect: "deny", ruleId: "rate_limit", reason: "rate limit exceeded" };
      }
    }
    const approvalId = decision.effect === "needs_approval" ? randomUUID() : undefined;
    const decidedBody = {
      ...base,
      kind: "call.decided" as const,
      effect: decision.effect,
      ruleId: decision.ruleId,
      argsFp,
    };
    if (approvalId) {
      await tx.insert(schema.approvals).values({
        id: approvalId,
        agentKeyId: ctx.agentKeyId,
        tool: ctx.tool,
        args: ctx.args,
        ruleId: decision.ruleId,
        traceId: base.traceId ?? "",
        expiresAt: new Date(Date.now() + deps.approvalTtlMs),
      });
    }
    await append(tx, decidedBody);
    if (approvalId) {
      await append(tx, { ...decidedBody, kind: "approval.requested", approvalId });
    }
    return { decision, approvalId };
  });
}

interface UpstreamResult {
  text: string;
  isError: boolean;
  oversize?: boolean;
  notSent?: boolean;
}

async function callUpstream(deps: PipelineDeps, ctx: CallContext): Promise<UpstreamResult> {
  const client = deps.tools.get(ctx.tool);
  if (!client) return { text: "", isError: true, notSent: true };
  try {
    const res = await client.callTool({ name: ctx.tool, arguments: ctx.args }, undefined, {
      timeout: deps.upstreamTimeoutMs,
    });
    const parts = Array.isArray(res.content) ? res.content : [];
    const text = parts
      .filter((p): p is { type: "text"; text: string } => p?.type === "text")
      .map((p) => p.text)
      .join("\n");
    if (text.length > deps.maxOutputChars) return { text: "", isError: false, oversize: true };
    return { text, isError: res.isError === true };
  } catch (error) {
    deps.logger.warn("upstream call failed", errorFields(error));
    return { text: "", isError: true };
  }
}

export async function handleCall(input: CallContext, deps: PipelineDeps): Promise<CallOutcome> {
  const ctx = CallContextSchema.parse({ ...input, tool: input.tool.normalize("NFC") });
  const started = performance.now();
  const traceId = ctx.traceId ?? randomUUID();
  const log = deps.logger.child(traceId);
  const base: AuditBody = {
    v: 1,
    kind: "call.decided",
    at: new Date().toISOString(),
    traceId,
    actor: { type: "agent", keyId: ctx.agentKeyId, role: ctx.role },
    tool: ctx.tool,
    policy: { version: deps.policy.version, sha: deps.policySha },
  };
  const within = BoundedArgsSchema.safeParse(ctx.args).success;
  const argsFp = within ? fingerprint(deps.hmacKey, ctx.args) : "";
  const unavailable: CallOutcome = {
    status: "denied",
    traceId,
    ruleId: "audit.unavailable",
    reason: "audit log unavailable",
  };

  let decided: Decided;
  try {
    decided = await recordDecision(
      deps,
      base,
      ctx,
      argsFp || undefined,
      within
        ? decide(deps.policy, ctx.role, ctx.tool, ctx.args)
        : {
            effect: "deny",
            ruleId: "args.rejected",
            reason: "arguments rejected: too large, too deeply nested, or unstorable text",
          },
    );
  } catch (error) {
    log.error("audit append failed", errorFields(error));
    return unavailable;
  }
  const { decision, approvalId } = decided;
  if (decision.effect === "deny") {
    return { status: "denied", traceId, ruleId: decision.ruleId, reason: decision.reason };
  }
  if (approvalId) return { status: "pending_approval", traceId, approvalId };

  return executeCall(deps, ctx, base, argsFp, decision, started);
}

export async function executeCall(
  deps: PipelineDeps,
  ctx: CallContext,
  base: AuditBody,
  argsFp: string,
  decision: PolicyDecision,
  started: number,
): Promise<CallOutcome> {
  const traceId = base.traceId ?? "";
  const { approvalId } = base;
  const log = deps.logger.child(traceId);
  const upstreamStart = performance.now();
  const upstream = await callUpstream(deps, ctx);
  const upstreamMs = performance.now() - upstreamStart;
  // From here on nothing is "denied": that status tells the agent that the call did not run.
  const unrecorded: CallOutcome = {
    status: "failed",
    traceId,
    ruleId: "audit.unrecorded",
    reason: upstream.isError
      ? "the call may have run, but the audit log could not record it; check before retrying"
      : "the call ran, but the audit log could not record it; output withheld, do not retry",
  };
  const latency = () => ({ totalMs: performance.now() - started, upstreamMs });
  const kind = approvalId ? ("approval.executed" as const) : ("call.completed" as const);
  const completed = { ...base, kind, effect: "allow" as const, argsFp };

  const settle = async (tx: AuditTx, status: "executed" | "failed") => {
    if (!approvalId) return;
    const moved = await tx
      .update(schema.approvals)
      .set({ status })
      .where(and(eq(schema.approvals.id, approvalId), eq(schema.approvals.status, "approved")))
      .returning({ id: schema.approvals.id });
    if (moved.length === 0) throw new Error("approval is not in approved state");
  };

  const fail = async (ruleId: string, reason: string): Promise<CallOutcome> => {
    try {
      await deps.db.transaction(async (tx) => {
        await settle(tx, "failed");
        if (approvalId) {
          await tx.insert(schema.toolResults).values({
            approvalId,
            traceId,
            output: JSON.stringify({ ruleId, reason }),
          });
        }
        await append(tx, { ...completed, ruleId, latency: latency() });
      });
    } catch (error) {
      log.error("audit append failed", errorFields(error));
      return unrecorded;
    }
    return { status: "failed", traceId, ruleId, reason };
  };

  if (upstream.oversize) {
    return fail("upstream.output_too_large", "the call ran, but its output is too large to return");
  }
  if (upstream.isError) {
    return fail(
      "upstream.error",
      upstream.notSent
        ? "no upstream serves this tool; the call did not run"
        : "the upstream call failed or timed out; it may have run, check before retrying",
    );
  }

  let redacted: ReturnType<typeof redact>;
  let injection: { score: number; verdict: "clean" | "quarantined"; signals: string[] };
  try {
    redacted = redact(upstream.text, deps.hmacKey);
    const { score, verdict, signals } = await deps.classifier.classify(redacted.text);
    injection = { score, verdict, signals };
  } catch (error) {
    log.error("output screening failed", errorFields(error));
    return fail(
      "pipeline.error",
      "the call ran, but its output could not be screened; output withheld",
    );
  }
  const quarantine = injection.verdict === "quarantined" && deps.policy.injection === "quarantine";
  let resultId: string;
  try {
    resultId = await deps.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(schema.toolResults)
        .values({
          approvalId,
          traceId,
          output: redacted.text,
          quarantined: quarantine,
          signalIds: injection.signals,
        })
        .returning({ id: schema.toolResults.id });
      await settle(tx, "executed");
      await append(tx, {
        ...completed,
        ruleId: decision.ruleId,
        outputFp: redacted.fingerprint,
        redactions: redacted.counts,
        injection,
        latency: latency(),
      });
      return row?.id ?? "";
    });
  } catch (error) {
    log.error("audit append failed", errorFields(error));
    return unrecorded;
  }
  if (quarantine) {
    log.warn("output quarantined", { resultId });
    return { status: "quarantined", traceId, resultId, signals: injection.signals };
  }
  return {
    status: "completed",
    traceId,
    content: wrapUntrusted(createNonce(), ctx.tool, redacted.text),
    redactions: redacted.counts,
  };
}
