import { append } from "@mcpgw/gateway/audit";
import { schema, type AuditBody, type Db } from "@mcpgw/shared";
import { createTestDb, dbAvailable, type TestDb } from "@mcpgw/test-db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getRedaction, listRedactions, splitPlaceholders } from "./redactions";

describe("splitPlaceholders", () => {
  it("marks every placeholder and keeps the text between them", () => {
    const text = "mail [EMAIL_1] call [PHONE_2], key [API_KEY_1].";
    const parts = splitPlaceholders(text);
    expect(parts.filter((p) => p.placeholder).map((p) => p.text)).toEqual([
      "[EMAIL_1]",
      "[PHONE_2]",
      "[API_KEY_1]",
    ]);
    expect(parts.map((p) => p.text).join("")).toBe(text);
    expect(parts.filter((p) => !p.placeholder).length).toBeGreaterThan(0);
  });

  it("leaves lookalike brackets as plain text", () => {
    const text = "[email_1] [EMAIL_x] [NAME_1] [EMAIL_1";
    expect(splitPlaceholders(text)).toEqual([{ text, placeholder: false }]);
  });

  it("returns no parts for empty text", () => {
    expect(splitPlaceholders("")).toEqual([]);
  });
});

describe("listRedactions", () => {
  const result = (traceId: string) => ({
    id: `id-${traceId}`,
    traceId,
    createdAt: new Date("2026-12-01T10:00:00Z"),
    quarantined: false,
    signalIds: [],
  });
  const body = (traceId: string) =>
    JSON.stringify({
      v: 1,
      kind: "call.completed",
      at: "2026-12-01T10:00:00.000Z",
      traceId,
      actor: { type: "agent", keyId: "k", role: "support" },
      redactions: { email: 3, phone: 0, ssn: 0, card: 0, apiKey: 0 },
    });
  const fakeDb = (events: { seq: number; body: string }[]) => {
    const results = [result("good"), result("bad"), result("junk")];
    let call = 0;
    return {
      select: () => {
        const first = call++ === 0;
        const chain: Record<string, unknown> = {
          from: () => chain,
          leftJoin: () => chain,
          where: () => chain,
          orderBy: () => (first ? chain : Promise.resolve(events)),
          limit: () => Promise.resolve(results),
        };
        return chain;
      },
    } as unknown as Db;
  };

  it("skips malformed audit rows and keeps counts for valid ones", async () => {
    const rows = await listRedactions(
      fakeDb([
        { seq: 1, body: body("good") },
        { seq: 2, body: '{"v":1,"kind":"nope"}' },
        { seq: 3, body: "not json" },
      ]),
    );
    expect(rows.map((r) => r.counts?.email ?? null)).toEqual([3, null, null]);
  });
});

describe.skipIf(!dbAvailable)("approved and refused calls on Postgres", () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb();
  }, 120_000);
  afterAll(() => t.drop(), 30_000);

  it("shows the audit data of an executed approval and leaves refusals out", async () => {
    const { db } = t.owner;
    const [key] = await db
      .insert(schema.agentKeys)
      .values({ label: "redactions-test", role: "billing", tokenHash: "redactions-test" })
      .returning();
    const store = async (status: "executed" | "rejected") => {
      const [approval] = await db
        .insert(schema.approvals)
        .values({
          agentKeyId: key!.id,
          tool: "billing_refund",
          args: {},
          ruleId: "r",
          traceId: "shared-trace",
          status,
          expiresAt: new Date(),
        })
        .returning();
      const [result] = await db
        .insert(schema.toolResults)
        .values({ approvalId: approval!.id, traceId: "shared-trace", output: status })
        .returning();
      return { approvalId: approval!.id, id: result!.id };
    };
    const refused = await store("rejected");
    const ran = await store("executed");
    const body: AuditBody = {
      v: 1,
      kind: "approval.executed",
      at: "2026-12-01T10:00:00.000Z",
      traceId: "shared-trace",
      actor: { type: "operator", operatorId: "op" },
      tool: "billing_refund",
      approvalId: ran.approvalId,
      outputFp: "a".repeat(64),
      redactions: { email: 1, phone: 0, ssn: 0, card: 0, apiKey: 0 },
    };
    const { seq } = await db.transaction((tx) => append(tx, body));

    expect(await listRedactions(db)).toMatchObject([{ id: ran.id, counts: { email: 1 } }]);
    expect(await getRedaction(db, ran.id)).toMatchObject({
      auditSeq: seq,
      tool: "billing_refund",
      outputFp: body.outputFp,
    });
    expect(await getRedaction(db, refused.id)).toBeNull();
  });
});
