import { z } from "zod";
import {
  AuditBodySchema,
  type AuditBody,
  type Decision,
  type InjectionVerdict,
  type RedactionCounts,
} from "@mcpgw/shared";

export const CALL_KINDS = ["call.decided", "call.completed"] as const;
export const CALLS_PAGE_SIZE = 100;
export const AUDIT_PAGE_SIZE = 25;

export const CallsQuerySchema = z.object({
  after: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
});
export type CallsQuery = z.infer<typeof CallsQuerySchema>;

export interface StoredEvent {
  seq: number;
  body: string;
  hash: string;
  prevHash: string;
}

export interface CallRow {
  seq: number;
  at: string;
  kind: AuditBody["kind"];
  agent: string;
  role: string | null;
  tool: string | null;
  effect: Decision | null;
  ruleId: string | null;
  redactions: RedactionCounts | null;
  injection: InjectionVerdict | null;
  latencyMs: number | null;
}

export interface AuditDetail extends CallRow {
  traceId: string | null;
  argsFp: string | null;
  outputFp: string | null;
  policySha: string | null;
  policyVersion: number | null;
  approvalId: string | null;
  hash: string;
  prevHash: string;
}

export function parseEvent(row: StoredEvent): AuditDetail | null {
  let json: unknown;
  try {
    json = JSON.parse(row.body);
  } catch {
    return null;
  }
  const parsed = AuditBodySchema.safeParse(json);
  if (!parsed.success) return null;
  const b = parsed.data;
  return {
    seq: row.seq,
    at: b.at,
    kind: b.kind,
    agent: b.actor.type === "agent" ? b.actor.keyId : b.actor.operatorId,
    role: b.actor.type === "agent" ? b.actor.role : null,
    tool: b.tool ?? null,
    effect: b.effect ?? null,
    ruleId: b.ruleId ?? null,
    redactions: b.redactions ?? null,
    injection: b.injection ?? null,
    latencyMs: b.latency?.totalMs ?? null,
    traceId: b.traceId ?? null,
    argsFp: b.argsFp ?? null,
    outputFp: b.outputFp ?? null,
    policySha: b.policy?.sha ?? null,
    policyVersion: b.policy?.version ?? null,
    approvalId: b.approvalId ?? null,
    hash: row.hash,
    prevHash: row.prevHash,
  };
}

export const parseEvents = (rows: readonly StoredEvent[]): AuditDetail[] =>
  rows.flatMap((r) => parseEvent(r) ?? []);

export function toCallRow(d: AuditDetail): CallRow {
  return {
    seq: d.seq,
    at: d.at,
    kind: d.kind,
    agent: d.agent,
    role: d.role,
    tool: d.tool,
    effect: d.effect,
    ruleId: d.ruleId,
    redactions: d.redactions,
    injection: d.injection,
    latencyMs: d.latencyMs,
  };
}
