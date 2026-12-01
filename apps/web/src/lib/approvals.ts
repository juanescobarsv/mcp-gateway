import { and, count, desc, eq, gt, inArray, lte, max, ne, or, sql } from "drizzle-orm";
import { redact } from "@mcpgw/gateway";
import { schema, type Db } from "@mcpgw/shared";

export const QUARANTINE_WINDOW_MS = 15 * 60_000;
const HISTORY_LIMIT = 50;

export type ApprovalStatus =
  "pending" | "approved" | "rejected" | "expired" | "executed" | "failed";

export interface ApprovalRow {
  id: string;
  status: ApprovalStatus;
  agentLabel: string;
  tool: string;
  args: string;
  ruleId: string;
  createdAt: Date;
  expiresAt: Date;
  decidedAt: Date | null;
  decidedBy: string | null;
  quarantined: number;
  auditSeq: number | null;
}

export interface ApprovalLists {
  pending: ApprovalRow[];
  decided: ApprovalRow[];
}

const EVENT_KINDS = ["approval.requested", "approval.decided", "approval.executed"];

export const effectiveStatus = (
  status: ApprovalStatus,
  expiresAt: Date,
  now: Date,
): ApprovalStatus =>
  status === "pending" && expiresAt.getTime() <= now.getTime() ? "expired" : status;

export function ageLabel(from: Date, now: Date): string {
  const s = Math.max(0, Math.floor((now.getTime() - from.getTime()) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

const redactLeaves = (value: unknown, hmacKey: string): unknown => {
  if (typeof value === "string") return redact(value, hmacKey).text;
  if (Array.isArray(value)) return value.map((v) => redactLeaves(v, hmacKey));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [redact(k, hmacKey).text, redactLeaves(v, hmacKey)]),
    );
  }
  return value;
};

export const redactArgs = (value: unknown, hmacKey: string): string =>
  JSON.stringify(redactLeaves(value, hmacKey));

export async function listApprovals(
  db: Db,
  hmacKey: string,
  now: Date = new Date(),
): Promise<ApprovalLists> {
  const { approvals, agentKeys, operators, auditEvents } = schema;
  const select = () =>
    db
      .select({
        id: approvals.id,
        status: approvals.status,
        agentKeyId: approvals.agentKeyId,
        agentLabel: agentKeys.label,
        tool: approvals.tool,
        args: approvals.args,
        ruleId: approvals.ruleId,
        createdAt: approvals.createdAt,
        expiresAt: approvals.expiresAt,
        decidedAt: approvals.decidedAt,
        decidedBy: operators.email,
      })
      .from(approvals)
      .innerJoin(agentKeys, eq(agentKeys.id, approvals.agentKeyId))
      .leftJoin(operators, eq(operators.id, approvals.decidedBy));
  const [open, history] = await Promise.all([
    select()
      .where(and(eq(approvals.status, "pending"), gt(approvals.expiresAt, now)))
      .orderBy(approvals.createdAt),
    select()
      .where(or(ne(approvals.status, "pending"), lte(approvals.expiresAt, now)))
      .orderBy(
        desc(sql`coalesce(${approvals.decidedAt}, ${approvals.expiresAt})`),
        desc(approvals.createdAt),
      )
      .limit(HISTORY_LIMIT),
  ]);
  const rows = [...open, ...history];
  const keyIds = [...new Set(rows.map((r) => r.agentKeyId))];
  const approvalIds = rows.map((r) => r.id);

  const keyOf = sql<string>`${auditEvents.payload}->'actor'->>'keyId'`;
  const approvalOf = sql<string>`${auditEvents.payload}->>'approvalId'`;
  const [quarantined, links] = await Promise.all([
    keyIds.length === 0
      ? []
      : db
          .select({ keyId: keyOf, n: count() })
          .from(auditEvents)
          .where(
            and(
              eq(auditEvents.kind, "call.completed"),
              eq(sql`${auditEvents.payload}->'injection'->>'verdict'`, "quarantined"),
              gt(auditEvents.at, new Date(now.getTime() - QUARANTINE_WINDOW_MS)),
              inArray(keyOf, keyIds),
            ),
          )
          .groupBy(keyOf),
    approvalIds.length === 0
      ? []
      : db
          .select({ approvalId: approvalOf, seq: max(auditEvents.seq) })
          .from(auditEvents)
          .where(and(inArray(auditEvents.kind, EVENT_KINDS), inArray(approvalOf, approvalIds)))
          .groupBy(approvalOf),
  ]);
  const quarantineByKey = new Map(quarantined.map((q) => [q.keyId, q.n]));
  const seqByApproval = new Map(links.map((l) => [l.approvalId, l.seq]));

  const all = rows.map((r): ApprovalRow => ({
    id: r.id,
    status: effectiveStatus(r.status as ApprovalStatus, r.expiresAt, now),
    agentLabel: r.agentLabel,
    tool: r.tool,
    args: redactArgs(r.args, hmacKey),
    ruleId: r.ruleId,
    createdAt: r.createdAt,
    expiresAt: r.expiresAt,
    decidedAt: r.decidedAt,
    decidedBy: r.decidedBy,
    quarantined: quarantineByKey.get(r.agentKeyId) ?? 0,
    auditSeq: seqByApproval.get(r.id) ?? null,
  }));
  return {
    pending: all.filter((r) => r.status === "pending"),
    decided: all.filter((r) => r.status !== "pending"),
  };
}
