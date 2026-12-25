import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { count, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLogger, schema, seedFakes } from "@mcpgw/shared";
import { verifyChain } from "../audit/chain.js";
import { createTestDb, dbAvailable, type TestDb } from "../audit/test-db.js";
import { createGateway, type Gateway } from "../pipeline/gateway.js";
import { loadPolicy } from "../policy/index.js";
import { bootstrapPolicy } from "../server/boot.js";
import { createUpstreams } from "../upstreams/index.js";
import { SAMPLE_FLOWS, runSample } from "./sample.js";
import { loadScript } from "../demo/script.js";

const TIMEOUT = 60_000;
const POLICY_PATH = fileURLToPath(new URL("../../policies/v1.json", import.meta.url));
const RAW_EMAIL = "avery.example@example.com";

describe.skipIf(!dbAvailable)("sample data through the in-process gateway", () => {
  let t: TestDb;
  let gw: Gateway;

  const auditCount = async () => {
    const [row] = await t.owner.db.select({ n: count() }).from(schema.auditEvents);
    return row?.n ?? 0;
  };

  beforeAll(async () => {
    t = await createTestDb();
    await seedFakes(t.owner.db);
    await t.owner.db.insert(schema.agentKeys).values(
      ["support", "billing", "ops"].map((role) => ({
        label: role,
        role,
        tokenHash: randomBytes(8).toString("hex"),
      })),
    );
    await t.owner.db
      .insert(schema.operators)
      .values({ email: "approver@sample.test", passwordHash: "x", role: "approver" });
    const { policy, sha } = loadPolicy(POLICY_PATH);
    await bootstrapPolicy(t.app.db, policy, sha);
    gw = await createGateway({
      db: t.app.db,
      policy,
      policySha: sha,
      upstreams: createUpstreams(t.app.db),
      hmacKey: randomBytes(16).toString("hex"),
      logger: createLogger({ write: () => undefined }),
    });
  }, TIMEOUT);

  afterAll(async () => {
    await gw.close();
    await t.drop();
  }, TIMEOUT);

  it(
    "replays flows 1 to 3 once, decides the approvals, and a second run adds nothing",
    async () => {
      const expected = SAMPLE_FLOWS.flatMap((f) => loadScript(f).steps);
      const first = await runSample(gw, t.app.db, () => undefined);
      expect(first).toEqual({
        skipped: false,
        calls: expected.length,
        decided: expected.filter((s) => s.waitFor).length,
      });
      expect(first.decided).toBeGreaterThan(0);

      const rows = await t.owner.db.select().from(schema.approvals);
      expect(rows.map((r) => r.status).sort()).toEqual(["executed", "rejected"]);

      const before = await auditCount();
      expect(before).toBeGreaterThan(0);
      const second = await runSample(gw, t.app.db, () => undefined);
      expect(second.skipped).toBe(true);
      expect(await auditCount()).toBe(before);
      const [approvalRows] = await t.owner.db.select({ n: count() }).from(schema.approvals);
      expect(approvalRows?.n).toBe(2);
    },
    TIMEOUT,
  );

  it(
    "leaves a verifying chain with no raw PII in the audit bodies",
    async () => {
      expect((await verifyChain(t.app.db)).ok).toBe(true);
      const decided = await t.owner.db
        .select()
        .from(schema.auditEvents)
        .where(eq(schema.auditEvents.kind, "call.decided"));
      expect(decided.length).toBeGreaterThan(0);
      const bodies = (await t.owner.db.select().from(schema.auditEvents))
        .map((r) => r.body)
        .join("\n");
      expect(bodies).not.toContain(RAW_EMAIL);

      const outputs = (await t.owner.db.select().from(schema.toolResults))
        .map((r) => r.output)
        .join("\n");
      expect(outputs).toContain("Avery Example");
      expect(outputs).toContain("[EMAIL_1]");
      expect(outputs).not.toContain(RAW_EMAIL);
    },
    TIMEOUT,
  );

  it(
    "fails before calling anything when the seed is missing",
    async () => {
      const empty = await createTestDb();
      try {
        await expect(runSample(gw, empty.app.db, () => undefined)).rejects.toThrow(/db:seed/);
      } finally {
        await empty.drop();
      }
    },
    TIMEOUT,
  );
});
