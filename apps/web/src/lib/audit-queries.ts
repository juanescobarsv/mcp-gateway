import { and, asc, desc, gt, inArray, lt } from "drizzle-orm";
import { schema, type Db } from "@mcpgw/shared";
import {
  AUDIT_PAGE_SIZE,
  CALLS_PAGE_SIZE,
  CALL_KINDS,
  parseEvents,
  toCallRow,
  type AuditDetail,
  type CallRow,
  type CallsQuery,
} from "./audit-rows";

const { auditEvents } = schema;

const columns = {
  seq: auditEvents.seq,
  body: auditEvents.body,
  hash: auditEvents.hash,
  prevHash: auditEvents.prevHash,
};

export function callsAfterQuery(db: Db, q: CallsQuery) {
  return db
    .select(columns)
    .from(auditEvents)
    .where(and(gt(auditEvents.seq, q.after), inArray(auditEvents.kind, [...CALL_KINDS])))
    .orderBy(asc(auditEvents.seq))
    .limit(CALLS_PAGE_SIZE);
}

export function latestCallsQuery(db: Db) {
  return db
    .select(columns)
    .from(auditEvents)
    .where(inArray(auditEvents.kind, [...CALL_KINDS]))
    .orderBy(desc(auditEvents.seq))
    .limit(CALLS_PAGE_SIZE);
}

export function auditPageQuery(db: Db, before: number | undefined) {
  return db
    .select(columns)
    .from(auditEvents)
    .where(before === undefined ? undefined : lt(auditEvents.seq, before))
    .orderBy(desc(auditEvents.seq))
    .limit(AUDIT_PAGE_SIZE + 1);
}

export async function listCallsAfter(db: Db, q: CallsQuery): Promise<CallRow[]> {
  return parseEvents(await callsAfterQuery(db, q)).map(toCallRow);
}

export async function listLatestCalls(db: Db): Promise<CallRow[]> {
  const rows = await latestCallsQuery(db);
  return parseEvents(rows).map(toCallRow).reverse();
}

export async function listAuditPage(
  db: Db,
  before?: number,
): Promise<{ events: AuditDetail[]; nextBefore: number | null }> {
  const rows = await auditPageQuery(db, before);
  const page = rows.slice(0, AUDIT_PAGE_SIZE);
  const last = page.at(-1);
  return {
    events: parseEvents(page),
    nextBefore: rows.length > AUDIT_PAGE_SIZE && last ? last.seq : null,
  };
}
