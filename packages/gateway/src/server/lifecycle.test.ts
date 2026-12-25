import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuditBodySchema, schema, seedFakes } from "@mcpgw/shared";
import { verifyChain } from "../audit/chain.js";
import { createTestDb, dbAvailable, type TestDb } from "../audit/test-db.js";

const TIMEOUT = 60_000;
const GATEWAY_DIR = fileURLToPath(new URL("../..", import.meta.url));
const POLICY_PATH = fileURLToPath(new URL("../../policies/v1.json", import.meta.url));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(what: string, check: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(50);
  }
}

describe.skipIf(!dbAvailable)("mcpgw serve lifecycle", () => {
  let t: TestDb;
  let keyId: string;
  let approver: string;
  const token = `tok_${randomBytes(18).toString("hex")}`;

  const start = (databaseUrl = t.ownerUrl) => {
    const port = 20_000 + Math.floor(Math.random() * 20_000);
    const child = spawn(process.execPath, ["--import", "tsx", "src/bin.ts", "serve"], {
      cwd: GATEWAY_DIR,
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        APP_DB_PASSWORD: t.appPassword,
        GATEWAY_PORT: String(port),
        GATEWAY_HMAC_KEY: randomBytes(16).toString("hex"),
        POLICY_PATH,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    let code: number | null | undefined;
    const exited = new Promise<number | null>((resolve) =>
      child.on("exit", (value) => {
        code = value;
        resolve(value);
      }),
    );
    const healthy = () =>
      fetch(`http://127.0.0.1:${port}/healthz`).then(
        (r) => r.ok,
        () => false,
      );
    const call = (name: string, args: Record<string, unknown>) =>
      fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      });
    return {
      child,
      exited,
      healthy,
      call,
      output: () => output,
      settled: async () => code !== undefined || (await healthy()),
    };
  };

  const events = async () =>
    (await t.owner.db.select().from(schema.auditEvents).orderBy(schema.auditEvents.seq)).map((r) =>
      AuditBodySchema.parse(JSON.parse(r.body)),
    );

  beforeAll(async () => {
    t = await createTestDb();
    await seedFakes(t.owner.db);
    const [key] = await t.owner.db
      .insert(schema.agentKeys)
      .values({
        label: "ops",
        role: "ops",
        tokenHash: createHash("sha256").update(token).digest("hex"),
      })
      .returning();
    keyId = key?.id ?? "";
    const [operator] = await t.owner.db
      .insert(schema.operators)
      .values({ email: "a@lifecycle.test", passwordHash: "x", role: "approver" })
      .returning();
    approver = operator?.id ?? "";
  }, TIMEOUT);

  afterAll(async () => {
    await t.drop();
  }, TIMEOUT);

  it(
    "lets a running call finish and records it before the final anchor on SIGTERM",
    async () => {
      let body: string | undefined;
      const gateway = start();
      const blocker = await t.owner.pool.connect();
      try {
        await until("the gateway", gateway.healthy);
        await blocker.query("begin");
        await blocker.query("lock table fake.side_effects in access exclusive mode");
        const response = gateway.call("alerts_post", { channel: "ops", message: "in flight" }).then(
          (r) => r.text(),
          () => "connection lost",
        );
        await until("the upstream insert to block", async () => {
          const { rows } = await t.owner.pool.query<{ n: number }>(
            "select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query ilike '%side_effects%'",
          );
          return (rows[0]?.n ?? 0) > 0;
        });
        gateway.child.kill("SIGTERM");
        await sleep(500);
        await blocker.query("rollback");
        expect(await gateway.exited).toBe(0);
        body = await response;
      } finally {
        await blocker.query("rollback");
        blocker.release();
        gateway.child.kill("SIGKILL");
      }
      const effects = await t.owner.db
        .select()
        .from(schema.sideEffects)
        .where(eq(schema.sideEffects.kind, "alert"));
      expect(effects).toHaveLength(1);
      const log = await events();
      expect(log.filter((e) => e.tool === "alerts_post").map((e) => e.kind)).toEqual([
        "call.decided",
        "call.completed",
      ]);
      expect(log.at(-1)?.kind).toBe("anchor");
      expect(body).toContain('"isError":false');
    },
    TIMEOUT,
  );

  it(
    "closes approvals that were interrupted or never decided when it starts",
    async () => {
      const row = (traceId: string) => ({
        agentKeyId: keyId,
        tool: "github_create_issue",
        args: { title: traceId },
        ruleId: "ops.issue",
        traceId,
      });
      const longAgo = new Date(Date.now() - 60 * 60_000);
      const soon = new Date(Date.now() + 10 * 60_000);
      const decided = { status: "approved", decidedBy: approver, expiresAt: soon };
      await t.owner.db.insert(schema.approvals).values([
        { ...row("interrupted"), ...decided, decidedAt: longAgo },
        { ...row("running"), ...decided, decidedAt: new Date() },
        { ...row("ignored"), expiresAt: longAgo },
        { ...row("waiting"), expiresAt: soon },
      ]);
      const status = async (traceId: string) =>
        (
          await t.owner.db
            .select()
            .from(schema.approvals)
            .where(eq(schema.approvals.traceId, traceId))
        )[0]?.status;
      const gateway = start();
      try {
        await until("the gateway", gateway.healthy);
        await until(
          "the sweep",
          async () =>
            (await status("interrupted")) !== "approved" && (await status("ignored")) !== "pending",
        );
        gateway.child.kill("SIGTERM");
        expect(await gateway.exited).toBe(0);
      } finally {
        gateway.child.kill("SIGKILL");
      }
      expect(await status("interrupted")).toBe("failed");
      expect(await status("ignored")).toBe("expired");
      expect(await status("running")).toBe("approved");
      expect(await status("waiting")).toBe("pending");
      const log = await events();
      const system = { type: "operator", operatorId: "system" };
      expect(log.filter((e) => e.traceId === "interrupted")).toEqual([
        expect.objectContaining({
          kind: "approval.executed",
          ruleId: "approval.interrupted",
          outcome: "unknown",
          actor: system,
        }),
      ]);
      expect(log.filter((e) => e.traceId === "ignored")).toEqual([
        expect.objectContaining({
          kind: "approval.decided",
          effect: "deny",
          ruleId: "approval.expired",
          actor: system,
        }),
      ]);
      expect(await verifyChain(t.owner.db)).toMatchObject({ ok: true });
    },
    TIMEOUT,
  );

  it(
    "refuses to start when the connection is not the app role",
    async () => {
      const url = new URL(t.ownerUrl);
      url.searchParams.set("user", decodeURIComponent(url.username));
      url.searchParams.set("password", decodeURIComponent(url.password));
      const gateway = start(url.toString());
      try {
        await until("the gateway to start or exit", gateway.settled);
        expect(await gateway.healthy()).toBe(false);
        expect(await gateway.exited).toBe(3);
        expect(gateway.output()).toContain("must connect as mcpgw_app");
      } finally {
        gateway.child.kill("SIGKILL");
      }
    },
    TIMEOUT,
  );
});
