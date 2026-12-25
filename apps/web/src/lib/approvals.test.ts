import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import {
  bootstrapPolicy,
  createGateway,
  createUpstreams,
  loadPolicy,
  type Gateway,
} from "@mcpgw/gateway";
import { append } from "@mcpgw/gateway/audit";
import { schema, seedFakes } from "@mcpgw/shared";
import { createTestDb, dbAvailable, type TestDb } from "@mcpgw/test-db";
import { effectiveStatus, ageLabel } from "./approvals";

let gateway: Gateway | undefined;
let sessionRole: "approver" | "viewer" = "approver";
let sessionSub = "";

vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("./auth", () => ({
  ForbiddenError: class ForbiddenError extends Error {},
  requireApprover: async () => {
    if (sessionRole !== "approver") throw new (await import("./auth")).ForbiddenError();
    return { sub: sessionSub, role: sessionRole };
  },
}));
vi.mock("./gateway", () => ({ getGateway: async () => gateway }));

import { decideApprovalAction } from "./approval-actions";
import { listApprovals } from "./approvals";

const TIMEOUT = 60_000;
const POLICY_PATH = resolve(process.cwd(), "../../packages/gateway/policies/v1.json");
const PLANTED = "avery.example@example.com";

describe("effectiveStatus and ageLabel", () => {
  const now = new Date("2026-12-01T12:00:00Z");
  it("lapses a pending approval past its expiry", () => {
    expect(effectiveStatus("pending", new Date(now.getTime() - 1), now)).toBe("expired");
    expect(effectiveStatus("pending", new Date(now.getTime() + 1), now)).toBe("pending");
    expect(effectiveStatus("executed", new Date(now.getTime() - 1), now)).toBe("executed");
  });
  it("formats age", () => {
    expect(ageLabel(new Date(now.getTime() - 45_000), now)).toBe("45s");
    expect(ageLabel(new Date(now.getTime() - 5 * 60_000), now)).toBe("5m");
    expect(ageLabel(new Date(now.getTime() - 135 * 60_000), now)).toBe("2h 15m");
  });
});

describe.skipIf(!dbAvailable)("approval queue on Postgres", () => {
  const hmacKey = randomBytes(16).toString("hex");
  let t: TestDb;
  let approverId = "";
  let viewerId = "";
  let riskyId = "";
  let calmId = "";

  const form = (fields: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    return f;
  };
  const issue = (keyId: string, body: string) =>
    gateway!.handleCall({
      agentKeyId: keyId,
      role: "ops",
      tool: "github_create_issue",
      args: { title: "t", body },
    });

  beforeAll(async () => {
    t = await createTestDb();
    await seedFakes(t.owner.db);
    const operators = await t.owner.db
      .insert(schema.operators)
      .values([
        { email: "a@t15.local", passwordHash: "x", role: "approver" },
        { email: "v@t15.local", passwordHash: "x", role: "viewer" },
      ])
      .returning();
    approverId = operators.find((o) => o.role === "approver")?.id ?? "";
    viewerId = operators.find((o) => o.role === "viewer")?.id ?? "";
    const keys = await t.owner.db
      .insert(schema.agentKeys)
      .values([
        { label: "risky", role: "ops", tokenHash: randomBytes(8).toString("hex") },
        { label: "calm", role: "ops", tokenHash: randomBytes(8).toString("hex") },
      ])
      .returning();
    riskyId = keys.find((k) => k.label === "risky")?.id ?? "";
    calmId = keys.find((k) => k.label === "calm")?.id ?? "";
    const { policy, sha } = loadPolicy(POLICY_PATH);
    await bootstrapPolicy(t.app.db, policy, sha);
    gateway = await createGateway({
      db: t.app.db,
      policy,
      policySha: sha,
      upstreams: createUpstreams(t.app.db),
      hmacKey,
    });
    await t.app.db.transaction((tx) =>
      append(tx, {
        v: 1,
        kind: "call.completed",
        at: new Date().toISOString(),
        actor: { type: "agent", keyId: riskyId, role: "ops" },
        tool: "tickets_list",
        injection: { score: 0.9, verdict: "quarantined", signals: ["override"] },
      }),
    );
    expect((await issue(riskyId, `contact ${PLANTED}`)).status).toBe("pending_approval");
    await t.app.db.transaction((tx) =>
      append(tx, {
        v: 1,
        kind: "call.completed",
        at: new Date().toISOString(),
        actor: { type: "agent", keyId: calmId, role: "ops" },
        tool: "tickets_list",
        injection: { score: 0.01, verdict: "clean", signals: [] },
      }),
    );
    expect((await issue(calmId, "plain")).status).toBe("pending_approval");
  }, TIMEOUT);

  afterAll(async () => {
    await gateway?.close();
    await t.drop();
  }, TIMEOUT);

  it(
    "lists pending rows with redacted args, quarantine counts and an audit link target",
    async () => {
      const { pending } = await listApprovals(t.app.db, hmacKey);
      expect(pending).toHaveLength(2);
      const risky = pending.find((p) => p.agentLabel === "risky");
      const calm = pending.find((p) => p.agentLabel === "calm");
      expect(risky?.quarantined).toBe(1);
      expect(calm?.quarantined).toBe(0);
      for (const p of pending) {
        expect(p.args).not.toContain(PLANTED);
        expect(p.auditSeq).toBeGreaterThan(0);
      }
      expect(risky?.args).toContain("[EMAIL_1]");
      const [event] = await t.owner.db
        .select()
        .from(schema.auditEvents)
        .where(eq(schema.auditEvents.seq, risky?.auditSeq ?? -1));
      expect(event?.kind).toBe("approval.requested");
    },
    TIMEOUT,
  );

  it(
    "counts only quarantined verdicts inside the 15-minute window",
    async () => {
      const later = new Date(Date.now() + 16 * 60_000);
      const lists = await listApprovals(t.app.db, hmacKey, later);
      expect(lists.pending).toHaveLength(0);
      const risky = lists.decided.find((d) => d.agentLabel === "risky");
      const calm = lists.decided.find((d) => d.agentLabel === "calm");
      expect(risky?.status).toBe("expired");
      expect(risky?.quarantined).toBe(0);
      expect(calm?.quarantined).toBe(0);
    },
    TIMEOUT,
  );

  it(
    "gives a viewer a 403 and leaves both rows pending",
    async () => {
      sessionRole = "viewer";
      sessionSub = viewerId;
      const { pending } = await listApprovals(t.app.db, hmacKey);
      const id = pending[0]?.id ?? "";
      const state = await decideApprovalAction({ ok: null }, form({ id, decision: "approve" }));
      expect(state).toMatchObject({ ok: false, status: 403 });
      expect((await listApprovals(t.app.db, hmacKey)).pending).toHaveLength(2);
    },
    TIMEOUT,
  );

  it(
    "keeps the row pending when reject has no reason",
    async () => {
      sessionRole = "approver";
      sessionSub = approverId;
      const { pending } = await listApprovals(t.app.db, hmacKey);
      const id = pending[0]?.id ?? "";
      const state = await decideApprovalAction({ ok: null }, form({ id, decision: "reject" }));
      expect(state).toMatchObject({ ok: false, status: 400 });
      expect((await listApprovals(t.app.db, hmacKey)).pending.map((p) => p.id)).toContain(id);
    },
    TIMEOUT,
  );

  it(
    "approving moves the row out of pending and shows executed",
    async () => {
      sessionRole = "approver";
      sessionSub = approverId;
      const before = await listApprovals(t.app.db, hmacKey);
      const id = before.pending.find((p) => p.agentLabel === "calm")?.id ?? "";
      const state = await decideApprovalAction({ ok: null }, form({ id, decision: "approve" }));
      expect(state).toEqual({ ok: true, status: "executed" });
      const after = await listApprovals(t.app.db, hmacKey);
      expect(after.pending.map((p) => p.id)).not.toContain(id);
      const decided = after.decided.find((d) => d.id === id);
      expect(decided?.status).toBe("executed");
      expect(decided?.decidedBy).toBe("a@t15.local");
    },
    TIMEOUT,
  );

  it(
    "rejecting with a reason records rejected in history",
    async () => {
      const before = await listApprovals(t.app.db, hmacKey);
      const id = before.pending[0]?.id ?? "";
      const state = await decideApprovalAction(
        { ok: null },
        form({ id, decision: "reject", reason: "not today" }),
      );
      expect(state).toEqual({ ok: true, status: "rejected" });
      const after = await listApprovals(t.app.db, hmacKey);
      expect(after.pending).toHaveLength(0);
      expect(after.decided.find((d) => d.id === id)?.status).toBe("rejected");
    },
    TIMEOUT,
  );
});
