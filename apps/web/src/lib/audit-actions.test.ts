import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuditBody } from "@mcpgw/shared";
import { append } from "@mcpgw/gateway/audit";
import { createTestDb, dbAvailable, type TestDb } from "@mcpgw/test-db";

const requireOperator = vi.fn();
let current: TestDb["app"]["db"] | undefined;
vi.mock("./auth", () => ({ requireOperator: () => requireOperator() }));
vi.mock("./db", () => ({ getDb: () => current }));

import { verifyAuditChain } from "./audit-actions";

const event = (i: number): AuditBody => ({
  v: 1,
  kind: "call.decided",
  at: new Date(Date.UTC(2026, 11, 1, 10, 0, i)).toISOString(),
  actor: { type: "agent", keyId: "key-1", role: "support" },
  tool: "tickets_get",
  effect: "allow",
  ruleId: "r1",
});

describe("verifyAuditChain guard", () => {
  it("rejects before touching the database when there is no operator", async () => {
    requireOperator.mockRejectedValue(new Error("REDIRECT /login"));
    current = undefined;
    await expect(verifyAuditChain()).rejects.toThrow("REDIRECT /login");
  });
});

describe.skipIf(!dbAvailable)("verifyAuditChain on Postgres", () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb();
    current = t.app.db;
  }, 60_000);
  afterAll(() => t.drop(), 30_000);
  beforeEach(async () => {
    requireOperator.mockResolvedValue({ sub: "op" });
    await t.reset();
    for (let i = 1; i <= 5; i++) await t.app.db.transaction((tx) => append(tx, event(i)));
  }, 30_000);

  it("reports a clean chain with its row count", async () => {
    expect(await verifyAuditChain()).toMatchObject({ ok: true, rows: 5 });
  });

  it("reports the first bad seq after an owner tamper", async () => {
    await t.owner.pool.query(
      "ALTER TABLE audit_events DISABLE TRIGGER USER; UPDATE audit_events SET hash = 'bad' WHERE seq = 3; ALTER TABLE audit_events ENABLE TRIGGER USER",
    );
    expect(await verifyAuditChain()).toMatchObject({ ok: false, seq: 3 });
  });
});
