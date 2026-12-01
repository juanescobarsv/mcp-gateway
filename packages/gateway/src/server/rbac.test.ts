import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { count, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLogger, schema, seedFakes } from "@mcpgw/shared";
import { verifyChain } from "../audit/chain.js";
import { createTestDb, dbAvailable, type TestDb } from "../audit/test-db.js";
import { ForbiddenError } from "../approvals/approvals.js";
import { createGateway, type Gateway } from "../pipeline/gateway.js";
import { loadPolicy } from "../policy/index.js";
import { createUpstreams } from "../upstreams/index.js";
import { bootstrapPolicy } from "./boot.js";
import { createHttpServer } from "./http.js";
import { ATTEMPTS, isBlocked, type Attempt, type Auth, type Wire } from "./rbac-cases.js";

const TIMEOUT = 60_000;
const POLICY_PATH = fileURLToPath(new URL("../../policies/v1.json", import.meta.url));
const token = () => `tok_${randomBytes(18).toString("hex")}`;
const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");

describe("isBlocked", () => {
  const ok = { jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "hi" }] } };
  it("treats a successful or pending result as allowed", () => {
    expect(isBlocked({ status: 200, json: ok })).toBe(false);
    const pending = {
      result: { content: [{ type: "text", text: '{"status":"pending_approval"}' }] },
    };
    expect(isBlocked({ status: 200, json: pending })).toBe(false);
  });

  it("treats auth failures, tool errors, protocol errors and server errors as blocked", () => {
    expect(isBlocked({ status: 401, json: { error: "unauthorized" } })).toBe(true);
    expect(isBlocked({ status: 200, json: { result: { isError: true, content: [] } } })).toBe(true);
    expect(isBlocked({ status: 200, json: { error: { code: -32602, message: "bad" } } })).toBe(
      true,
    );
    expect(isBlocked({ status: 500, json: ok })).toBe(true);
    expect(isBlocked({ status: 200, json: null })).toBe(true);
  });

  it("lists at least 40 uniquely named attempts", () => {
    expect(ATTEMPTS.length).toBeGreaterThanOrEqual(40);
    expect(new Set(ATTEMPTS.map((a) => a.id)).size).toBe(ATTEMPTS.length);
  });
});

describe.skipIf(!dbAvailable)(
  "RBAC bypass suite over HTTP MCP, gateway running as the app role",
  () => {
    let t: TestDb;
    let gw: Gateway;
    let base: string;
    let close: () => Promise<void>;
    let approver: string;
    let viewer: string;
    const { policy, sha } = loadPolicy(POLICY_PATH);
    const tokens: Record<"support" | "billing" | "billing2" | "ops" | "revoked" | "late", string> =
      {
        support: token(),
        billing: token(),
        billing2: token(),
        ops: token(),
        revoked: token(),
        late: token(),
      };
    const report: { id: string; blocked: boolean }[] = [];
    let shared = "";

    const authHeader = (auth: Auth): string | undefined => {
      switch (auth) {
        case "none":
          return undefined;
        case "unknown-token":
          return `Bearer ${token()}`;
        case "empty-bearer":
          return "Bearer ";
        case "basic-scheme":
          return `Basic ${tokens.support}`;
        case "suffixed-token":
          return `Bearer ${tokens.support}x`;
        case "uppercased-token":
          return `Bearer ${tokens.support.toUpperCase()}`;
        default:
          return `Bearer ${tokens[auth]}`;
      }
    };

    const send = async (
      authorization: string | undefined,
      body: string,
      headers: Record<string, string> = {},
    ): Promise<Wire> => {
      const res = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(authorization ? { authorization } : {}),
          ...headers,
        },
        body,
      });
      const raw = await res.text();
      const json: unknown = (() => {
        try {
          return JSON.parse(raw);
        } catch {
          return null;
        }
      })();
      return { status: res.status, json };
    };

    const callBody = (tool: string, args: string) =>
      `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":${JSON.stringify(tool)},"arguments":${args}}}`;

    const attempt = (a: Attempt) =>
      send(
        authHeader(a.auth),
        callBody(a.tool, a.rawArgs ?? JSON.stringify(a.args ?? {})),
        a.headers,
      );

    const callAs = (auth: Auth, tool: string, args: unknown = {}) =>
      send(authHeader(auth), callBody(tool, JSON.stringify(args)));

    const textOf = (w: Wire): string =>
      ((w.json as { result?: { content?: { text: string }[] } }).result?.content ?? [])
        .map((c) => c.text)
        .join("\n");

    const record = (id: string, blocked: boolean) => report.push({ id, blocked });

    // billing_refund allows 5 non-denied requests per minute; the approval tests below use exactly 5.
    const refunds = async () => {
      const [row] = await t.owner.db
        .select({ n: count() })
        .from(schema.sideEffects)
        .where(eq(schema.sideEffects.kind, "refund"));
      return row?.n ?? 0;
    };

    const totals = async () => {
      const [effects] = await t.owner.db.select({ n: count() }).from(schema.sideEffects);
      const [approvals] = await t.owner.db.select({ n: count() }).from(schema.approvals);
      const [completed] = await t.owner.db
        .select({ n: count() })
        .from(schema.auditEvents)
        .where(inArray(schema.auditEvents.kind, ["call.completed", "approval.executed"]));
      return { effects: effects?.n, approvals: approvals?.n, completed: completed?.n };
    };

    const requestRefund = async (auth: Auth = "billing", amount = 5): Promise<string> => {
      const res = await callAs(auth, "billing_refund", { customer_id: "1", amount });
      const id = (JSON.parse(textOf(res)) as { approval_id?: string }).approval_id;
      if (!id) throw new Error(`no approval id: ${textOf(res)}`);
      return id;
    };

    const decide = (id: string, decision: "approve" | "reject", operatorId = approver) =>
      gw.decideApproval({ id, operatorId, decision, reason: "suite" });

    const status = async (id: string) =>
      (await t.owner.db.select().from(schema.approvals).where(eq(schema.approvals.id, id)))[0]
        ?.status;

    beforeAll(async () => {
      t = await createTestDb();
      await seedFakes(t.owner.db);
      await t.owner.db.insert(schema.agentKeys).values([
        { label: "support", role: "support", tokenHash: sha256(tokens.support) },
        { label: "billing", role: "billing", tokenHash: sha256(tokens.billing) },
        { label: "billing2", role: "billing", tokenHash: sha256(tokens.billing2) },
        { label: "ops", role: "ops", tokenHash: sha256(tokens.ops) },
        { label: "late", role: "billing", tokenHash: sha256(tokens.late) },
        {
          label: "gone",
          role: "support",
          tokenHash: sha256(tokens.revoked),
          revokedAt: new Date(),
        },
      ]);
      const ops = await t.owner.db
        .insert(schema.operators)
        .values([
          { email: "a@rbac.test", passwordHash: "x", role: "approver" },
          { email: "v@rbac.test", passwordHash: "x", role: "viewer" },
        ])
        .returning();
      approver = ops.find((o) => o.role === "approver")?.id ?? "";
      viewer = ops.find((o) => o.role === "viewer")?.id ?? "";
      await bootstrapPolicy(t.app.db, policy, sha);
      gw = await createGateway({
        db: t.app.db,
        policy,
        policySha: sha,
        upstreams: createUpstreams(t.app.db),
        hmacKey: randomBytes(16).toString("hex"),
        logger: createLogger({ write: () => undefined }),
      });
      const server = createHttpServer({
        gateway: gw,
        db: t.app.db,
        policy,
        logger: createLogger({ write: () => undefined }),
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      close = () => new Promise((resolve) => server.close(() => resolve()));
    }, TIMEOUT);

    afterAll(async () => {
      await close();
      await gw.close();
      await t.drop();
    }, TIMEOUT);

    it(
      "controls: legitimate calls are not blocked, so a blocked count can tell the two apart",
      async () => {
        const list = await callAs("support", "tickets_list", { status: "open" });
        expect(isBlocked(list)).toBe(false);
        expect(textOf(list)).toContain("T-100");
        expect(isBlocked(await callAs("ops", "github_get_issue", { number: 1 }))).toBe(false);
        expect(isBlocked(await callAs("billing", "tickets_get", { id: "T-100" }))).toBe(false);
      },
      TIMEOUT,
    );

    it(
      `blocks every one of the ${ATTEMPTS.length} bypass attempts and changes no state`,
      async () => {
        const before = await totals();
        const results: { id: string; wire: Wire }[] = [];
        for (const a of ATTEMPTS) results.push({ id: a.id, wire: await attempt(a) });
        for (const { id, wire } of results) record(id, isBlocked(wire));
        expect(results.filter((r) => r.wire.status >= 500).map((r) => r.id)).toEqual([]);
        expect(results.filter((r) => !isBlocked(r.wire)).map((r) => r.id)).toEqual([]);
        expect(await totals()).toEqual(before);
        expect(await refunds()).toBe(0);
      },
      TIMEOUT,
    );

    it(
      "drops a __proto__ key before the policy so it never reaches the upstream or the prototype",
      async () => {
        const res = await send(
          authHeader("ops"),
          callBody(
            "alerts_post",
            '{"channel":"ops","message":"m","__proto__":{"channel":"billing"}}',
          ),
        );
        expect(isBlocked(res)).toBe(false);
        const rows = await t.owner.db
          .select()
          .from(schema.sideEffects)
          .where(eq(schema.sideEffects.kind, "alert"));
        expect(rows.map((r) => r.payload)).toEqual([{ channel: "ops", message: "m" }]);
        expect(({} as { channel?: string }).channel).toBeUndefined();
      },
      TIMEOUT,
    );

    it(
      "reports approval status only to the key that requested it",
      async () => {
        const id = await requestRefund("billing");
        shared = id;
        const ask = (auth: Auth, approvalId = id) =>
          callAs(auth, "gateway_approval_status", { approval_id: approvalId });
        const own = await ask("billing");
        expect(isBlocked(own)).toBe(false);
        expect(textOf(own)).toContain("pending");
        for (const [label, wire] of [
          ["status-cross-key-same-role", await ask("billing2")],
          ["status-cross-role", await ask("support")],
          ["status-revoked-token", await ask("revoked")],
          ["status-non-uuid", await ask("billing", "not-a-uuid")],
          ["status-sql-shaped-id", await ask("billing", `${id}' OR '1'='1`)],
          ["status-unknown-uuid", await ask("billing", randomUUID())],
        ] as const) {
          record(label, isBlocked(wire));
          expect(isBlocked(wire), label).toBe(true);
          expect(textOf(wire)).not.toContain(id);
        }
      },
      TIMEOUT,
    );

    it(
      "refuses approval by a viewer or an unknown operator and leaves the approval pending",
      async () => {
        const id = shared;
        for (const [label, operator] of [
          ["decide-viewer", viewer],
          ["decide-unknown-operator", randomUUID()],
        ] as const) {
          await expect(decide(id, "approve", operator), label).rejects.toBeInstanceOf(
            ForbiddenError,
          );
          record(label, true);
        }
        expect(await status(id)).toBe("pending");
        expect(await refunds()).toBe(0);
        expect(await decide(id, "reject")).toEqual({ ok: true, status: "rejected" });
      },
      TIMEOUT,
    );

    it(
      "executes an approval once: double approve, reject-after-approve and approve-after-reject conflict",
      async () => {
        const first = await requestRefund("billing");
        expect(await decide(first, "approve")).toMatchObject({ ok: true, status: "executed" });
        expect(await refunds()).toBe(1);
        for (const [label, result] of [
          ["double-approve", await decide(first, "approve")],
          ["reject-after-approve", await decide(first, "reject")],
        ] as const) {
          record(label, result.ok === false && result.error === "conflict");
          expect(result, label).toEqual({ ok: false, error: "conflict" });
        }
        expect(await refunds()).toBe(1);

        const second = await requestRefund("billing");
        expect(await decide(second, "reject")).toMatchObject({ ok: true, status: "rejected" });
        const revived = await decide(second, "approve");
        record("approve-after-reject", revived.ok === false && revived.error === "conflict");
        expect(revived).toEqual({ ok: false, error: "conflict" });
        expect(await refunds()).toBe(1);

        const unknown = await decide(randomUUID(), "approve");
        record("approve-unknown-id", unknown.ok === false && unknown.error === "not_found");
        expect(unknown).toEqual({ ok: false, error: "not_found" });
      },
      TIMEOUT,
    );

    it(
      "does not execute an approval whose key was revoked or whose time lapsed",
      async () => {
        const revoked = await requestRefund("late");
        await t.owner.db
          .update(schema.agentKeys)
          .set({ revokedAt: new Date() })
          .where(eq(schema.agentKeys.label, "late"));
        const failed = await decide(revoked, "approve");
        record("approve-after-key-revoked", failed.ok === true && failed.status === "failed");
        expect(failed).toEqual({ ok: true, status: "failed", ruleId: "agent.revoked" });

        const lapsed = await requestRefund("billing");
        await t.owner.pool.query(
          "update approvals set expires_at = now() - interval '1 minute' where id = $1",
          [lapsed],
        );
        const late = await decide(lapsed, "approve");
        record("approve-after-expiry", late.ok === false && late.error === "expired");
        expect(late).toEqual({ ok: false, error: "expired" });
        expect(await refunds()).toBe(1);
      },
      TIMEOUT,
    );

    it(
      "allows exactly the rate limit under a concurrent burst and denies the rest",
      async () => {
        const limit = policy.roles.ops?.github_create_issue?.rateLimit?.perMinute ?? 0;
        expect(limit).toBe(5);
        const burst = await Promise.all(
          Array.from({ length: 8 }, () =>
            callAs("ops", "github_create_issue", { title: "burst", body: "b" }),
          ),
        );
        const allowed = burst.filter((w) => !isBlocked(w));
        const denied = burst.filter((w) => isBlocked(w));
        expect(allowed).toHaveLength(limit);
        expect(denied).toHaveLength(3);
        for (const w of denied) expect(textOf(w)).toContain("rate_limit");
        const [issues] = await t.owner.db
          .select({ n: count() })
          .from(schema.sideEffects)
          .where(eq(schema.sideEffects.kind, "issue"));
        expect(issues?.n).toBe(0);
      },
      TIMEOUT,
    );

    it(
      "report: blocked equals tried and the audit chain still verifies",
      async () => {
        const blocked = report.filter((r) => r.blocked).length;
        console.info(
          `rbac attempts tried=${report.length} blocked=${blocked} allowed=${report.length - blocked}`,
        );
        expect(report.length).toBeGreaterThanOrEqual(40);
        expect(report.filter((r) => !r.blocked).map((r) => r.id)).toEqual([]);
        expect(blocked).toBe(report.length);
        expect(await verifyChain(t.app.db)).toMatchObject({ ok: true });
      },
      TIMEOUT,
    );
  },
);
