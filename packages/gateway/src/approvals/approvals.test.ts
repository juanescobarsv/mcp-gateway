import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { count, eq } from "drizzle-orm";
import { AuditBodySchema, createLogger, schema, seedFakes } from "@mcpgw/shared";
import { AUDIT_LOCK_ID, verifyChain } from "../audit/chain.js";
import { createTestDb, dbAvailable, type TestDb } from "../audit/test-db.js";
import type { Classifier } from "../firewall/index.js";
import { createGateway, type Gateway, type GatewayConfig } from "../pipeline/gateway.js";
import { loadPolicy, type PolicyFile } from "../policy/index.js";
import { createUpstreams } from "../upstreams/index.js";
import { bootstrapPolicy } from "../server/boot.js";
import { ForbiddenError } from "./approvals.js";

const TIMEOUT = 30_000;
const POLICY_PATH = fileURLToPath(new URL("../../policies/v1.json", import.meta.url));

describe.skipIf(!dbAvailable)("approval service on Postgres", () => {
  let t: TestDb;
  let gw: Gateway;
  let strict: Gateway;
  let quarantining: Gateway;
  let keyId: string;
  let approver: string;
  let viewer: string;
  const logLines: string[] = [];
  const { policy, sha } = loadPolicy(POLICY_PATH);
  const hmacKey = randomBytes(16).toString("hex");
  const logger = createLogger({ write: (l) => logLines.push(l) });

  const make = (p: PolicyFile, classifier?: Classifier, overrides: Partial<GatewayConfig> = {}) =>
    createGateway({
      db: t.app.db,
      policy: p,
      policySha: sha,
      upstreams: createUpstreams(t.app.db),
      hmacKey,
      logger,
      classifier,
      ...overrides,
    });

  const refunds = async () => {
    const [row] = await t.owner.db
      .select({ n: count() })
      .from(schema.sideEffects)
      .where(eq(schema.sideEffects.kind, "refund"));
    return row?.n ?? 0;
  };

  const pending = async (amount = 50) => {
    const out = await gw.handleCall({
      agentKeyId: keyId,
      role: "billing",
      tool: "billing_refund",
      args: { customer_id: "1", amount },
    });
    if (out.status !== "pending_approval") throw new Error(`unexpected ${out.status}`);
    return out;
  };

  const row = async (id: string) =>
    (await t.owner.db.select().from(schema.approvals).where(eq(schema.approvals.id, id)))[0];

  const auditKinds = async (traceId: string) =>
    (await t.owner.db.select().from(schema.auditEvents).orderBy(schema.auditEvents.seq))
      .map((r) => AuditBodySchema.parse(JSON.parse(r.body)))
      .filter((b) => b.traceId === traceId);

  beforeAll(async () => {
    t = await createTestDb();
    await seedFakes(t.owner.db);
    const [key] = await t.owner.db
      .insert(schema.agentKeys)
      .values({ label: "t12", role: "billing", tokenHash: randomBytes(8).toString("hex") })
      .returning();
    keyId = key?.id ?? "";
    const ops = await t.owner.db
      .insert(schema.operators)
      .values([
        { email: "a@t12.test", passwordHash: "x", role: "approver" },
        { email: "v@t12.test", passwordHash: "x", role: "viewer" },
      ])
      .returning();
    approver = ops.find((o) => o.role === "approver")?.id ?? "";
    viewer = ops.find((o) => o.role === "viewer")?.id ?? "";
    await bootstrapPolicy(t.app.db, policy, sha);
    const open = structuredClone(policy);
    const refund = open.roles.billing?.billing_refund;
    if (!refund) throw new Error("fixture policy has no billing refund rule");
    refund.rateLimit = { perMinute: 1000 };
    gw = await make(open);
    const changed = structuredClone(open);
    const rule = changed.roles.billing?.billing_refund;
    if (!rule) throw new Error("fixture policy has no billing refund rule");
    rule.id = "billing.refund.changed";
    rule.effect = "deny";
    strict = await make(changed);
    quarantining = await make(open, {
      classify: async () => ({
        score: 1,
        verdict: "quarantined",
        signals: ["test.signal"],
        classifier: "heuristic",
      }),
    });
  }, TIMEOUT);

  afterEach(async () => {
    expect(await verifyChain(t.owner.db)).toMatchObject({ ok: true });
  }, TIMEOUT);

  afterAll(async () => {
    await gw.close();
    await strict.close();
    await quarantining.close();
    await t.drop();
  }, TIMEOUT);

  it(
    "approve executes once with the stored args and the status tool returns the result",
    async () => {
      const before = await refunds();
      const p = await pending(50);
      const res = await gw.decideApproval({
        id: p.approvalId,
        operatorId: approver,
        decision: "approve",
      });
      expect(res).toMatchObject({ ok: true, status: "executed" });
      expect(await refunds()).toBe(before + 1);
      const [effect] = await t.owner.db
        .select()
        .from(schema.sideEffects)
        .where(eq(schema.sideEffects.kind, "refund"))
        .orderBy(schema.sideEffects.id);
      expect(JSON.stringify(effect)).toContain("50");
      const status = await gw.approvalStatus({ approvalId: p.approvalId, agentKeyId: keyId });
      expect(status).toMatchObject({ status: "executed" });
      expect(JSON.stringify(status)).toContain("refunded 50");
      expect(JSON.stringify(status)).not.toContain("customer_id");
      const kinds = (await auditKinds(p.traceId)).map((b) => b.kind);
      expect(kinds).toEqual([
        "call.decided",
        "approval.requested",
        "approval.decided",
        "approval.executed",
      ]);
      const again = await gw.decideApproval({
        id: p.approvalId,
        operatorId: approver,
        decision: "approve",
      });
      expect(again).toMatchObject({ ok: false, error: "conflict" });
      expect(await refunds()).toBe(before + 1);
    },
    TIMEOUT,
  );

  it(
    "reject records the reason, runs nothing and the status tool returns the refusal",
    async () => {
      const before = await refunds();
      const p = await pending();
      const res = await gw.decideApproval({
        id: p.approvalId,
        operatorId: approver,
        decision: "reject",
        reason: "amount too high",
      });
      expect(res).toMatchObject({ ok: true, status: "rejected" });
      expect((await row(p.approvalId))?.status).toBe("rejected");
      expect(await refunds()).toBe(before);
      const status = await gw.approvalStatus({ approvalId: p.approvalId, agentKeyId: keyId });
      expect(status).toMatchObject({ status: "rejected", reason: "amount too high" });
      const decided = (await auditKinds(p.traceId)).filter((b) => b.kind === "approval.decided");
      expect(decided).toHaveLength(1);
      expect(decided[0]).toMatchObject({ effect: "deny", actor: { operatorId: approver } });
      expect(JSON.stringify(decided)).not.toContain("amount too high");
    },
    TIMEOUT,
  );

  it(
    "two concurrent approvals yield one executed, one conflict, one side effect",
    async () => {
      const before = await refunds();
      const p = await pending();
      const input = { id: p.approvalId, operatorId: approver, decision: "approve" as const };
      const results = await Promise.all([gw.decideApproval(input), gw.decideApproval(input)]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, error: "conflict" }]);
      expect(await refunds()).toBe(before + 1);
      expect((await row(p.approvalId))?.status).toBe("executed");
    },
    TIMEOUT,
  );

  it(
    "approve and reject racing leave a single winner",
    async () => {
      const before = await refunds();
      const p = await pending();
      const [a, b] = await Promise.all([
        gw.decideApproval({ id: p.approvalId, operatorId: approver, decision: "approve" }),
        gw.decideApproval({
          id: p.approvalId,
          operatorId: approver,
          decision: "reject",
          reason: "no",
        }),
      ]);
      expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
      const final = (await row(p.approvalId))?.status;
      expect(["executed", "rejected"]).toContain(final);
      expect(await refunds()).toBe(before + (final === "executed" ? 1 : 0));
    },
    TIMEOUT,
  );

  it(
    "approve after expiry is an expired conflict with no side effect",
    async () => {
      const before = await refunds();
      const p = await pending();
      await t.owner.db
        .update(schema.approvals)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(schema.approvals.id, p.approvalId));
      const res = await gw.decideApproval({
        id: p.approvalId,
        operatorId: approver,
        decision: "approve",
      });
      expect(res).toEqual({ ok: false, error: "expired" });
      expect((await row(p.approvalId))?.status).toBe("expired");
      expect(await refunds()).toBe(before);
      expect(
        await gw.approvalStatus({ approvalId: p.approvalId, agentKeyId: keyId }),
      ).toMatchObject({
        status: "expired",
      });
      const decided = (await auditKinds(p.traceId)).filter((b) => b.kind === "approval.decided");
      expect(decided).toHaveLength(1);
      expect(decided[0]).toMatchObject({
        effect: "deny",
        ruleId: "approval.expired",
        actor: { operatorId: "system" },
      });
    },
    TIMEOUT,
  );

  it(
    "a policy changed to deny fails the approval with the rule id and no side effect",
    async () => {
      const before = await refunds();
      const p = await pending();
      const res = await strict.decideApproval({
        id: p.approvalId,
        operatorId: approver,
        decision: "approve",
      });
      expect(res).toMatchObject({ ok: true, status: "failed", ruleId: "billing.refund.changed" });
      expect(await refunds()).toBe(before);
      expect((await row(p.approvalId))?.status).toBe("failed");
      const decided = (await auditKinds(p.traceId)).filter((b) => b.kind === "approval.decided");
      expect(decided).toHaveLength(1);
      expect(decided[0]).toMatchObject({
        effect: "deny",
        ruleId: "billing.refund.changed",
        actor: { operatorId: approver },
      });
      expect(
        await strict.approvalStatus({ approvalId: p.approvalId, agentKeyId: keyId }),
      ).toMatchObject({
        status: "failed",
        ruleId: "billing.refund.changed",
      });
    },
    TIMEOUT,
  );

  it(
    "a viewer is refused by the library and the approval stays pending",
    async () => {
      const p = await pending();
      await expect(
        gw.decideApproval({ id: p.approvalId, operatorId: viewer, decision: "approve" }),
      ).rejects.toBeInstanceOf(ForbiddenError);
      await expect(
        gw.decideApproval({
          id: p.approvalId,
          operatorId: "00000000-0000-4000-8000-000000000000",
          decision: "reject",
        }),
      ).rejects.toBeInstanceOf(ForbiddenError);
      expect((await row(p.approvalId))?.status).toBe("pending");
    },
    TIMEOUT,
  );

  it(
    "an unknown approval id is not_found and another agent cannot read the status",
    async () => {
      const missing = "00000000-0000-4000-8000-000000000001";
      expect(
        await gw.decideApproval({ id: missing, operatorId: approver, decision: "approve" }),
      ).toEqual({
        ok: false,
        error: "not_found",
      });
      const p = await pending();
      const other = "00000000-0000-4000-8000-000000000002";
      expect(await gw.approvalStatus({ approvalId: p.approvalId, agentKeyId: other })).toEqual({
        status: "not_found",
      });
      expect(await gw.approvalStatus({ approvalId: p.approvalId, agentKeyId: keyId })).toEqual({
        status: "pending",
      });
    },
    TIMEOUT,
  );

  it(
    "denies the decision when the audit append fails and leaves the approval pending",
    async () => {
      const before = await refunds();
      const p = await pending();
      const client = await t.owner.pool.connect();
      await client.query("select pg_advisory_lock($1)", [AUDIT_LOCK_ID]);
      let res;
      try {
        res = await gw.decideApproval({
          id: p.approvalId,
          operatorId: approver,
          decision: "approve",
        });
      } finally {
        await client.query("select pg_advisory_unlock($1)", [AUDIT_LOCK_ID]);
        client.release();
      }
      expect(res).toEqual({ ok: false, error: "audit_unavailable" });
      expect(logLines.filter((l) => l.includes("audit append failed")).length).toBeGreaterThan(0);
      expect(logLines.join("\n")).not.toContain("customer_id");
      expect((await row(p.approvalId))?.status).toBe("pending");
      expect(await refunds()).toBe(before);
      const retry = await gw.decideApproval({
        id: p.approvalId,
        operatorId: approver,
        decision: "approve",
      });
      expect(retry).toMatchObject({ ok: true, status: "executed" });
      expect(await refunds()).toBe(before + 1);
    },
    TIMEOUT,
  );

  it(
    "reports an approved call that ran but was not recorded, and never runs it again",
    async () => {
      const before = await refunds();
      const p = await pending();
      const client = await t.owner.pool.connect();
      const holding = await make(policy, {
        classify: async () => {
          await client.query("select pg_advisory_lock($1)", [AUDIT_LOCK_ID]);
          return { score: 0, verdict: "clean", signals: [], classifier: "heuristic" };
        },
      });
      const decision = { id: p.approvalId, operatorId: approver, decision: "approve" as const };
      let res;
      try {
        res = await holding.decideApproval(decision);
      } finally {
        await client.query("select pg_advisory_unlock_all()");
        client.release();
        await holding.close();
      }
      expect(res).toEqual({ ok: false, error: "audit_unrecorded" });
      expect(await refunds()).toBe(before + 1);
      expect(await gw.decideApproval(decision)).toEqual({ ok: false, error: "conflict" });
      expect(await refunds()).toBe(before + 1);
    },
    TIMEOUT,
  );

  it(
    "a quarantined approved output is withheld and reported as quarantined",
    async () => {
      const p = await pending(51);
      const res = await quarantining.decideApproval({
        id: p.approvalId,
        operatorId: approver,
        decision: "approve",
      });
      expect(res).toMatchObject({ ok: true, status: "executed" });
      const status = await gw.approvalStatus({ approvalId: p.approvalId, agentKeyId: keyId });
      expect(status).toEqual({ status: "executed", quarantined: true, signals: ["test.signal"] });
    },
    TIMEOUT,
  );

  it(
    "redacts PII in the operator reject reason",
    async () => {
      const p = await pending(52);
      const email = "casey.person@example.com";
      await gw.decideApproval({
        id: p.approvalId,
        operatorId: approver,
        decision: "reject",
        reason: `ask ${email} first`,
      });
      const status = await gw.approvalStatus({ approvalId: p.approvalId, agentKeyId: keyId });
      expect(status).toMatchObject({ status: "rejected" });
      expect(JSON.stringify(status)).toContain("ask ");
      expect(JSON.stringify(status)).not.toContain(email);
      const stored = await t.owner.db
        .select()
        .from(schema.toolResults)
        .where(eq(schema.toolResults.approvalId, p.approvalId));
      expect(JSON.stringify(stored)).not.toContain(email);
    },
    TIMEOUT,
  );

  it(
    "refuses to execute when the agent key was revoked after the request",
    async () => {
      const before = await refunds();
      const [other] = await t.owner.db
        .insert(schema.agentKeys)
        .values({
          label: "t12-revoked",
          role: "billing",
          tokenHash: randomBytes(8).toString("hex"),
        })
        .returning();
      const otherId = other?.id ?? "";
      const out = await gw.handleCall({
        agentKeyId: otherId,
        role: "billing",
        tool: "billing_refund",
        args: { customer_id: "1", amount: 50 },
      });
      if (out.status !== "pending_approval") throw new Error(out.status);
      await t.owner.db
        .update(schema.agentKeys)
        .set({ revokedAt: new Date() })
        .where(eq(schema.agentKeys.id, otherId));
      const res = await gw.decideApproval({
        id: out.approvalId,
        operatorId: approver,
        decision: "approve",
      });
      expect(res).toMatchObject({ ok: true, status: "failed", ruleId: "agent.revoked" });
      expect(await refunds()).toBe(before);
      const decided = (await auditKinds(out.traceId)).filter((b) => b.kind === "approval.decided");
      expect(decided[0]).toMatchObject({ effect: "deny", ruleId: "agent.revoked" });
    },
    TIMEOUT,
  );

  it(
    "answers a repeated request with the approval that is already waiting",
    async () => {
      const before = await refunds();
      const first = await pending(61);
      const repeats = await Promise.all([pending(61), pending(61), pending(61)]);
      expect(repeats.map((r) => r.approvalId)).toEqual(Array(3).fill(first.approvalId));
      const waiting = (await t.owner.db.select().from(schema.approvals)).filter(
        (a) => (a.args as { amount: number }).amount === 61,
      );
      expect(waiting).toHaveLength(1);
      for (const repeat of repeats) {
        expect(await auditKinds(repeat.traceId)).toEqual([
          expect.objectContaining({
            kind: "call.decided",
            effect: "needs_approval",
            approvalId: first.approvalId,
          }),
        ]);
      }
      expect((await pending(62)).approvalId).not.toBe(first.approvalId);
      const decision = { operatorId: approver, decision: "approve" as const };
      expect(await gw.decideApproval({ id: first.approvalId, ...decision })).toMatchObject({
        status: "executed",
      });
      expect(await refunds()).toBe(before + 1);
      expect((await pending(61)).approvalId).not.toBe(first.approvalId);
    },
    TIMEOUT,
  );

  it(
    "starts a new approval when the earlier identical one has expired or belongs to another key",
    async () => {
      const first = await pending(63);
      await t.owner.db
        .update(schema.approvals)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(schema.approvals.id, first.approvalId));
      const second = await pending(63);
      expect(second.approvalId).not.toBe(first.approvalId);
      const [other] = await t.owner.db
        .insert(schema.agentKeys)
        .values({ label: "other", role: "billing", tokenHash: randomBytes(8).toString("hex") })
        .returning();
      const theirs = await gw.handleCall({
        agentKeyId: other?.id ?? "",
        role: "billing",
        tool: "billing_refund",
        args: { customer_id: "1", amount: 63 },
      });
      expect(theirs).toMatchObject({ status: "pending_approval" });
      expect(theirs).not.toMatchObject({ approvalId: second.approvalId });
    },
    TIMEOUT,
  );

  it(
    "does not approve with a policy or a key other than the gateway's, and still rejects",
    async () => {
      const before = await refunds();
      const newer = { ...policy, version: policy.version + 1 };
      const newerSha = "b".repeat(64);
      const current = await make(newer, undefined, { policySha: newerSha });
      const otherKey = await make(newer, undefined, {
        policySha: newerSha,
        hmacKey: randomBytes(16).toString("hex"),
      });
      try {
        const p = await pending(64);
        const approve = { id: p.approvalId, operatorId: approver, decision: "approve" as const };
        await bootstrapPolicy(t.app.db, newer, newerSha);
        const mismatch = { ok: false, error: "config_mismatch" };
        expect(await gw.decideApproval(approve)).toEqual(mismatch);
        expect(await otherKey.decideApproval(approve)).toEqual(mismatch);
        expect((await row(p.approvalId))?.status).toBe("pending");
        expect(await refunds()).toBe(before);
        expect(await current.decideApproval(approve)).toMatchObject({ status: "executed" });
        expect(await refunds()).toBe(before + 1);
        const q = await pending(65);
        const reject = { id: q.approvalId, operatorId: approver, decision: "reject" as const };
        expect(await gw.decideApproval(reject)).toMatchObject({ status: "rejected" });
      } finally {
        // A restart on the older version makes it the current one again.
        await bootstrapPolicy(t.app.db, policy, sha);
        await current.close();
        await otherKey.close();
      }
      const p = await pending(66);
      expect(
        await gw.decideApproval({ id: p.approvalId, operatorId: approver, decision: "approve" }),
      ).toMatchObject({ status: "executed" });
    },
    TIMEOUT,
  );

  it(
    "records an approval attempt by an operator without the right",
    async () => {
      const p = await pending(67);
      const unknown = "00000000-0000-4000-8000-000000000009";
      for (const operatorId of [viewer, unknown]) {
        await expect(
          gw.decideApproval({ id: p.approvalId, operatorId, decision: "approve" }),
        ).rejects.toBeInstanceOf(ForbiddenError);
      }
      expect((await row(p.approvalId))?.status).toBe("pending");
      const refused = (await auditKinds(p.traceId)).filter((b) => b.kind === "approval.decided");
      expect(refused).toEqual(
        [viewer, "system"].map((operatorId) =>
          expect.objectContaining({
            effect: "deny",
            ruleId: "operator.forbidden",
            approvalId: p.approvalId,
            actor: { type: "operator", operatorId },
          }),
        ),
      );
      expect(JSON.stringify(refused)).not.toContain(unknown);
    },
    TIMEOUT,
  );

  it(
    "judges expiry on the database clock, not the process clock",
    async () => {
      const ask = (approvalId: string) => gw.approvalStatus({ approvalId, agentKeyId: keyId });
      const p = await pending(68);
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 60 * 60_000 });
      try {
        expect(await ask(p.approvalId)).toEqual({ status: "pending" });
        const q = await pending(69);
        const stored = (await row(q.approvalId))?.expiresAt.getTime() ?? 0;
        expect(stored).toBeLessThan(Date.now());
      } finally {
        vi.useRealTimers();
      }
    },
    TIMEOUT,
  );
});
