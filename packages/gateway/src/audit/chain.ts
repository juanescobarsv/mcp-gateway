import { createHash } from "node:crypto";
import { asc, desc, gt, sql } from "drizzle-orm";
import { AuditBodySchema, canonicalJson, schema, type AuditBody, type Db } from "@mcpgw/shared";

const { auditEvents } = schema;

export type AuditTx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export const AUDIT_LOCK_ID = 7_243_001;
export const AUDIT_LOCK_TIMEOUT_MS = 2000;
export const ANCHOR_EVERY = 50;
export const GENESIS = sha256("mcpgw:audit:genesis");

export interface AuditRef {
  seq: number;
  hash: string;
}

export type VerifyResult =
  { ok: true; rows: number; head: AuditRef | null } | { ok: false; seq: number; reason: string };

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export const chainHash = (prevHash: string, body: string): string => sha256(prevHash + body);

function columnsOf(body: AuditBody) {
  return {
    kind: body.kind,
    actor: body.actor.type === "agent" ? body.actor.keyId : body.actor.operatorId,
    tool: body.tool ?? null,
  };
}

async function insertRow(tx: AuditTx, head: AuditRef | null, body: AuditBody): Promise<AuditRef> {
  const text = canonicalJson(body);
  const prevHash = head?.hash ?? GENESIS;
  const row = { seq: (head?.seq ?? 0) + 1, ...columnsOf(body), body: text, prevHash };
  const hash = chainHash(prevHash, text);
  await tx.insert(auditEvents).values({ ...row, hash });
  return { seq: row.seq, hash };
}

export async function append(
  tx: AuditTx,
  event: AuditBody,
): Promise<AuditRef & { anchor?: AuditRef }> {
  const body = AuditBodySchema.parse(event);
  await tx.execute(sql`select set_config('lock_timeout', ${`${AUDIT_LOCK_TIMEOUT_MS}ms`}, true)`);
  await tx.execute(sql`select pg_advisory_xact_lock(${AUDIT_LOCK_ID})`);
  const [head] = await tx
    .select({ seq: auditEvents.seq, hash: auditEvents.hash })
    .from(auditEvents)
    .orderBy(desc(auditEvents.seq))
    .limit(1);
  if (head && body.kind !== "anchor" && head.seq % (ANCHOR_EVERY + 1) === ANCHOR_EVERY) {
    const anchorBody = AuditBodySchema.parse({
      v: 1,
      kind: "anchor",
      at: body.at,
      actor: { type: "operator", operatorId: "system" },
    });
    const anchor = await insertRow(tx, head, anchorBody);
    return { ...(await insertRow(tx, anchor, body)), anchor };
  }
  return insertRow(tx, head ?? null, body);
}

export interface VerifyOptions {
  anchor?: AuditRef;
  pageSize?: number;
}

export async function verifyChain(db: Db, options: VerifyOptions = {}): Promise<VerifyResult> {
  const { anchor, pageSize = 500 } = options;
  let head = null as AuditRef | null;
  let rows = 0;
  let anchorSeen = false;
  for (;;) {
    const page = await db
      .select()
      .from(auditEvents)
      .where(gt(auditEvents.seq, head?.seq ?? 0))
      .orderBy(asc(auditEvents.seq))
      .limit(pageSize);
    if (page.length === 0) break;
    for (const row of page) {
      const expectedSeq = (head?.seq ?? 0) + 1;
      if (row.seq !== expectedSeq) return { ok: false, seq: expectedSeq, reason: "missing row" };
      if (row.prevHash !== (head?.hash ?? GENESIS)) {
        return { ok: false, seq: row.seq, reason: "prev_hash does not match previous row" };
      }
      if (row.hash !== chainHash(row.prevHash, row.body)) {
        return { ok: false, seq: row.seq, reason: "hash does not match body" };
      }
      const reason = bodyProblem(row);
      if (reason) return { ok: false, seq: row.seq, reason };
      if (anchor && row.seq === anchor.seq) {
        if (row.hash !== anchor.hash) {
          return { ok: false, seq: row.seq, reason: "anchor hash mismatch" };
        }
        anchorSeen = true;
      }
      head = { seq: row.seq, hash: row.hash };
      rows += 1;
    }
  }
  if (anchor && !anchorSeen) {
    return { ok: false, seq: (head?.seq ?? 0) + 1, reason: "chain ends before anchor" };
  }
  return { ok: true, rows, head };
}

function bodyProblem(row: typeof auditEvents.$inferSelect): string | null {
  let json: unknown;
  try {
    json = JSON.parse(row.body);
  } catch {
    return "body is not JSON";
  }
  const parsed = AuditBodySchema.safeParse(json);
  if (!parsed.success) return "body fails the audit schema";
  if (canonicalJson(parsed.data) !== row.body) return "body is not canonical";
  const cols = columnsOf(parsed.data);
  if (row.kind !== cols.kind || row.actor !== cols.actor || row.tool !== cols.tool) {
    return "columns differ from body";
  }
  return null;
}
