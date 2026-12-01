import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import { schema, type AuditBody, type Db } from "@mcpgw/shared";
import { append } from "@mcpgw/gateway/audit";
import { createTestDb, dbAvailable, type TestDb } from "@mcpgw/test-db";
import { AUDIT_PAGE_SIZE, CALLS_PAGE_SIZE } from "./audit-rows";
import {
  auditPageQuery,
  callsAfterQuery,
  listAuditPage,
  listCallsAfter,
  listLatestCalls,
} from "./audit-queries";

const mock = drizzle.mock({ schema }) as unknown as Db;

describe("audit queries (rendered SQL)", () => {
  it("filters after seq and call kinds, ordered ascending with a cap", () => {
    const { sql, params } = callsAfterQuery(mock, { after: 41 }).toSQL();
    expect(sql).toContain('"seq" > $1');
    expect(sql).toContain('"kind" in');
    expect(sql).toContain('order by "audit_events"."seq" asc');
    expect(params).toEqual(expect.arrayContaining([41, CALLS_PAGE_SIZE]));
  });

  it("pages the audit log by seq descending and fetches one extra row", () => {
    const first = auditPageQuery(mock, undefined).toSQL();
    expect(first.sql).not.toContain('"seq" <');
    const next = auditPageQuery(mock, 90).toSQL();
    expect(next.sql).toContain('"seq" < $1');
    expect(next.params).toEqual([90, AUDIT_PAGE_SIZE + 1]);
  });
});

const call = (i: number, role: string, effect: "allow" | "deny"): AuditBody => ({
  v: 1,
  kind: "call.decided",
  at: new Date(Date.UTC(2026, 11, 1, 10, 0, i)).toISOString(),
  actor: { type: "agent", keyId: "key-1", role },
  tool: "tickets_get",
  effect,
  ruleId: "r1",
});

const TOTAL = 120;

describe.skipIf(!dbAvailable)("audit queries on Postgres", () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb();
    for (let i = 1; i <= TOTAL; i++) {
      await t.app.db.transaction((tx) =>
        append(tx, call(i, i % 2 ? "support" : "ops", i % 3 ? "allow" : "deny")),
      );
    }
  }, 120_000);
  afterAll(() => t.drop(), 30_000);

  it("caps a page at 100 call events, skips anchors and resumes after the cursor", async () => {
    const first = await listCallsAfter(t.app.db, { after: 0 });
    expect(first).toHaveLength(CALLS_PAGE_SIZE);
    expect(first.every((r) => r.kind !== "anchor")).toBe(true);
    const seqs = first.map((r) => r.seq);
    expect(seqs).toEqual([...seqs].sort((x, y) => x - y));
    const rest = await listCallsAfter(t.app.db, { after: seqs.at(-1)! });
    expect(rest).toHaveLength(TOTAL - CALLS_PAGE_SIZE);
    expect(rest.every((r) => r.seq > seqs.at(-1)!)).toBe(true);
  });

  it("lists the latest calls ascending and pages the audit log", async () => {
    const latest = await listLatestCalls(t.app.db);
    expect(latest).toHaveLength(CALLS_PAGE_SIZE);
    const first = await listAuditPage(t.app.db);
    expect(first.events).toHaveLength(AUDIT_PAGE_SIZE);
    expect(first.nextBefore).not.toBeNull();
    const second = await listAuditPage(t.app.db, first.nextBefore!);
    expect(second.events[0]!.seq).toBeLessThan(first.nextBefore!);
  });
});
