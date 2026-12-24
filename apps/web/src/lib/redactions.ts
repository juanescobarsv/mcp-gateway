import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import {
  AuditBodySchema,
  type AuditBody,
  schema,
  type Db,
  type RedactionCounts,
} from "@mcpgw/shared";

export interface RedactionSummary {
  id: string;
  traceId: string;
  createdAt: Date;
  quarantined: boolean;
  signalIds: string[];
  counts: RedactionCounts | null;
}

export interface RedactionDetail extends RedactionSummary {
  output: string;
  outputFp: string | null;
  auditSeq: number | null;
  tool: string | null;
}

export const PII_TYPES = ["email", "phone", "ssn", "card", "apiKey"] as const;

export const PII_LABELS: Record<(typeof PII_TYPES)[number], string> = {
  email: "Email",
  phone: "Phone",
  ssn: "SSN",
  card: "Card",
  apiKey: "API key",
};

const PLACEHOLDER = /\[(?:EMAIL|PHONE|SSN|CARD|API_KEY)_\d+\]/g;

export interface TextPart {
  text: string;
  placeholder: boolean;
}

export function splitPlaceholders(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let cursor = 0;
  for (const match of text.matchAll(PLACEHOLDER)) {
    if (match.index > cursor)
      parts.push({ text: text.slice(cursor, match.index), placeholder: false });
    parts.push({ text: match[0], placeholder: true });
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), placeholder: false });
  return parts;
}

const LIST_LIMIT = 100;

/** A refused approval also stores a row (its refusal text), but no tool ran. */
const ranATool = or(isNull(schema.toolResults.approvalId), eq(schema.approvals.status, "executed"));

const eventKey = (r: { approvalId?: string | null; traceId: string }) => r.approvalId ?? r.traceId;

interface Completed {
  seq: number;
  body: AuditBody;
}

function parseBody(raw: string): AuditBody | null {
  try {
    const parsed = AuditBodySchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function completedEvents(db: Db, traceIds: string[]): Promise<Map<string, Completed>> {
  const byCall = new Map<string, Completed>();
  if (traceIds.length === 0) return byCall;
  const rows = await db
    .select({ seq: schema.auditEvents.seq, body: schema.auditEvents.body })
    .from(schema.auditEvents)
    .where(
      and(
        inArray(schema.auditEvents.kind, ["call.completed", "approval.executed"]),
        inArray(sql<string>`${schema.auditEvents.payload}->>'traceId'`, traceIds),
      ),
    )
    .orderBy(schema.auditEvents.seq);
  for (const row of rows) {
    const body = parseBody(row.body);
    if (!body?.traceId) continue;
    const key = eventKey({ approvalId: body.approvalId, traceId: body.traceId });
    if (!byCall.has(key)) byCall.set(key, { seq: row.seq, body });
  }
  return byCall;
}

export async function listRedactions(db: Db): Promise<RedactionSummary[]> {
  const results = await db
    .select({
      id: schema.toolResults.id,
      approvalId: schema.toolResults.approvalId,
      traceId: schema.toolResults.traceId,
      createdAt: schema.toolResults.createdAt,
      quarantined: schema.toolResults.quarantined,
      signalIds: schema.toolResults.signalIds,
    })
    .from(schema.toolResults)
    .leftJoin(schema.approvals, eq(schema.approvals.id, schema.toolResults.approvalId))
    .where(ranATool)
    .orderBy(desc(schema.toolResults.createdAt))
    .limit(LIST_LIMIT);
  const events = await completedEvents(
    db,
    results.map((r) => r.traceId),
  );
  return results.map(({ approvalId, ...r }) => ({
    ...r,
    counts: events.get(eventKey({ approvalId, traceId: r.traceId }))?.body.redactions ?? null,
  }));
}

export async function getRedaction(db: Db, id: string): Promise<RedactionDetail | null> {
  const [found] = await db
    .select({ row: schema.toolResults })
    .from(schema.toolResults)
    .leftJoin(schema.approvals, eq(schema.approvals.id, schema.toolResults.approvalId))
    .where(and(eq(schema.toolResults.id, id), ranATool));
  if (!found) return null;
  const { row } = found;
  const event = (await completedEvents(db, [row.traceId])).get(eventKey(row));
  return {
    id: row.id,
    traceId: row.traceId,
    createdAt: row.createdAt,
    quarantined: row.quarantined,
    signalIds: row.signalIds,
    output: row.output,
    counts: event?.body.redactions ?? null,
    outputFp: event?.body.outputFp ?? null,
    auditSeq: event?.seq ?? null,
    tool: event?.body.tool ?? null,
  };
}
