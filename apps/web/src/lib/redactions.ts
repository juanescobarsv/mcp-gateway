import { and, desc, eq, inArray, sql } from "drizzle-orm";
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
  const byTrace = new Map<string, Completed>();
  if (traceIds.length === 0) return byTrace;
  const rows = await db
    .select({ seq: schema.auditEvents.seq, body: schema.auditEvents.body })
    .from(schema.auditEvents)
    .where(
      and(
        eq(schema.auditEvents.kind, "call.completed"),
        inArray(sql<string>`${schema.auditEvents.payload}->>'traceId'`, traceIds),
      ),
    )
    .orderBy(schema.auditEvents.seq);
  for (const row of rows) {
    const body = parseBody(row.body);
    if (body?.traceId && !byTrace.has(body.traceId))
      byTrace.set(body.traceId, { seq: row.seq, body });
  }
  return byTrace;
}

export async function listRedactions(db: Db): Promise<RedactionSummary[]> {
  const results = await db
    .select({
      id: schema.toolResults.id,
      traceId: schema.toolResults.traceId,
      createdAt: schema.toolResults.createdAt,
      quarantined: schema.toolResults.quarantined,
      signalIds: schema.toolResults.signalIds,
    })
    .from(schema.toolResults)
    .orderBy(desc(schema.toolResults.createdAt))
    .limit(LIST_LIMIT);
  const events = await completedEvents(
    db,
    results.map((r) => r.traceId),
  );
  return results.map((r) => ({ ...r, counts: events.get(r.traceId)?.body.redactions ?? null }));
}

export async function getRedaction(db: Db, id: string): Promise<RedactionDetail | null> {
  const [row] = await db.select().from(schema.toolResults).where(eq(schema.toolResults.id, id));
  if (!row) return null;
  const event = (await completedEvents(db, [row.traceId])).get(row.traceId);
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
