import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { count, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AuditBodySchema,
  createDb,
  createLogger,
  schema,
  seedFakes,
  synthSecret,
} from "@mcpgw/shared";
import { dbAvailable, createTestDb, type TestDb } from "../audit/test-db.js";
import { createGateway, type Gateway } from "../pipeline/gateway.js";
import { loadPolicy } from "../policy/index.js";
import { createUpstreams } from "../upstreams/index.js";
import { bootstrapPolicy } from "./boot.js";
import { createHttpServer } from "./http.js";
import { appDatabaseUrl } from "./serve.js";

const TIMEOUT = 30_000;
const POLICY_PATH = fileURLToPath(new URL("../../policies/v1.json", import.meta.url));
const GATEWAY_DIR = fileURLToPath(new URL("../..", import.meta.url));
const token = () => `tok_${randomBytes(18).toString("hex")}`;
const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");

describe("appDatabaseUrl", () => {
  it("swaps credentials for the app role and keeps host and database", () => {
    const pw = synthSecret("api");
    const owner = "postgres://owner:pw@db.local:5439/mcp?sslmode=disable";
    const url = new URL(appDatabaseUrl(owner, pw));
    expect(url.username).toBe("mcpgw_app");
    expect(url.password).toBe(pw);
    expect(url.host).toBe("db.local:5439");
    expect(url.pathname).toBe("/mcp");
    expect(url.search).toBe("?sslmode=disable");
  });
});

describe.skipIf(!dbAvailable)("MCP server on Postgres", () => {
  let t: TestDb;
  let gw: Gateway;
  let base: string;
  let close: () => Promise<void>;
  const logs: string[] = [];
  const { policy, sha } = loadPolicy(POLICY_PATH);
  const tokens = {
    support: token(),
    billing: token(),
    revoked: token(),
  };
  const keyIds: Record<string, string> = {};

  const connect = async (token: string) => {
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
      }),
    );
    return client;
  };

  const post = (body: unknown, token?: string) =>
    fetch(`${base}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });

  const events = async (kind: string) => {
    const rows = await t.owner.db
      .select()
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.kind, kind))
      .orderBy(schema.auditEvents.seq);
    return rows.map((r) => AuditBodySchema.parse(JSON.parse(r.body)));
  };

  const textOf = (res: unknown) =>
    ((res as { content: { text: string }[] }).content ?? []).map((c) => c.text).join("\n");

  beforeAll(async () => {
    t = await createTestDb();
    await seedFakes(t.owner.db);
    const rows = await t.owner.db
      .insert(schema.agentKeys)
      .values([
        { label: "support", role: "support", tokenHash: sha256(tokens.support) },
        { label: "billing", role: "billing", tokenHash: sha256(tokens.billing) },
        {
          label: "gone",
          role: "support",
          tokenHash: sha256(tokens.revoked),
          revokedAt: new Date(),
        },
      ])
      .returning();
    for (const r of rows) keyIds[r.label] = r.id;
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
      logger: createLogger({ write: (l) => logs.push(l) }),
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
    "lists only the role's callable tools plus the approval status tool",
    async () => {
      const client = await connect(tokens.support);
      const names = (await client.listTools()).tools.map((x) => x.name);
      await client.close();
      expect(names).toContain("tickets_get");
      expect(names).toContain("gateway_approval_status");
      expect(names).not.toContain("billing_refund");
    },
    TIMEOUT,
  );

  it(
    "returns 401 for a missing token and for a revoked token, auditing only the revoked one",
    async () => {
      const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
      const before = (await events("auth.rejected")).length;
      expect((await post(list)).status).toBe(401);
      expect((await events("auth.rejected")).length).toBe(before);
      expect((await post(list, tokens.revoked)).status).toBe(401);
      expect((await post(list, token())).status).toBe(401);
      const rejected = await events("auth.rejected");
      expect(rejected.length).toBe(before + 1);
      expect(
        rejected.filter((e) => e.actor.type === "agent" && e.actor.keyId === keyIds.gone),
      ).toHaveLength(1);
      expect(JSON.stringify(rejected)).not.toContain(tokens.revoked);
    },
    TIMEOUT,
  );

  it(
    "records a revoked key once per minute however often it is used",
    async () => {
      const revoked = token();
      const [key] = await t.owner.db
        .insert(schema.agentKeys)
        .values({ label: "busy", role: "ops", tokenHash: sha256(revoked), revokedAt: new Date() })
        .returning();
      const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
      const responses = await Promise.all(Array.from({ length: 20 }, () => post(list, revoked)));
      expect(responses.map((r) => r.status)).toEqual(Array(20).fill(401));
      const rejected = (await events("auth.rejected")).filter(
        (e) => e.actor.type === "agent" && e.actor.keyId === key?.id,
      );
      expect(rejected).toHaveLength(1);
    },
    TIMEOUT,
  );

  it(
    "takes the role from the key, never from the request",
    async () => {
      const client = await connect(tokens.support);
      const res = await client.callTool({
        name: "billing_refund",
        arguments: { customer_id: "1", amount: 5, role: "billing" },
        _meta: { role: "billing" },
      });
      await client.close();
      expect(res.isError).toBe(true);
      expect(textOf(res)).toContain("support.refund.deny");
      const decided = await events("call.decided");
      const mine = decided.filter(
        (e) =>
          e.tool === "billing_refund" &&
          e.actor.type === "agent" &&
          e.actor.keyId === keyIds.support,
      );
      expect(mine).toHaveLength(1);
      expect(mine[0]?.actor).toMatchObject({ role: "support" });
    },
    TIMEOUT,
  );

  it(
    "reports approval status only to the key that owns the approval",
    async () => {
      const owner = await connect(tokens.billing);
      const pending = await owner.callTool({
        name: "billing_refund",
        arguments: { customer_id: "1", amount: 5 },
      });
      const { approval_id } = JSON.parse(textOf(pending)) as { approval_id: string };
      expect(approval_id).toBeTruthy();
      const mine = await owner.callTool({
        name: "gateway_approval_status",
        arguments: { approval_id },
      });
      expect(JSON.parse(textOf(mine))).toMatchObject({ status: "pending" });
      const other = await connect(tokens.support);
      const theirs = await other.callTool({
        name: "gateway_approval_status",
        arguments: { approval_id },
      });
      const bogus = await other.callTool({
        name: "gateway_approval_status",
        arguments: { approval_id: "not-a-uuid" },
      });
      await owner.close();
      await other.close();
      expect(theirs.isError).toBe(true);
      expect(textOf(theirs)).toContain("not found");
      expect(textOf(bogus)).toContain("not found");
      expect(textOf(theirs)).not.toContain(approval_id);
    },
    TIMEOUT,
  );

  it(
    "maps a malformed call to a clean error without a stack and audits the denial",
    async () => {
      const call = (params: unknown) =>
        post({ jsonrpc: "2.0", id: 7, method: "tools/call", params }, tokens.support);
      const before = (await events("call.decided")).length;
      const nonObject = await call({ name: "tickets_get", arguments: "oops" });
      const emptyName = await call({ name: "", arguments: {} });
      const noParams = await call(undefined);
      const denied = (await events("call.decided")).slice(before);
      expect(denied.map((e) => e.ruleId)).toEqual([
        "request.invalid",
        "tool.invalid",
        "request.invalid",
      ]);
      expect(denied.map((e) => e.effect)).toEqual(["deny", "deny", "deny"]);
      expect(JSON.stringify(denied)).not.toContain("oops");
      for (const res of [nonObject, emptyName, noParams]) {
        expect(res.status).toBeLessThan(500);
        const raw = await res.text();
        expect(raw).not.toMatch(/ZodError|\sat\s.+\.(ts|js):\d+/);
        expect(raw).toMatch(/error/i);
      }
      const [row] = await t.owner.db.select({ n: count() }).from(schema.approvals);
      expect(row?.n).toBeGreaterThanOrEqual(1);
    },
    TIMEOUT,
  );

  it(
    "rejects tool names outside the allowed shape and audits the denial without the name",
    async () => {
      const before = (await events("call.decided")).length;
      const client = await connect(tokens.support);
      const names = ["Tickets_Get", "x".repeat(65), "tickets-get", "a b"];
      for (const name of names) {
        const res = await client.callTool({ name, arguments: {} });
        expect(res.isError).toBe(true);
        expect(textOf(res)).toContain("unknown tool");
      }
      const denied = (await events("call.decided")).slice(before);
      expect(denied).toHaveLength(names.length);
      for (const event of denied) {
        expect(event).toMatchObject({
          effect: "deny",
          ruleId: "tool.invalid",
          actor: { type: "agent", keyId: keyIds.support, role: "support" },
        });
        expect(event.tool).toBeUndefined();
      }
      for (const name of names) expect(JSON.stringify(denied)).not.toContain(name);
      await client.callTool({ name: "tickets_list", arguments: {} });
      await client.close();
      expect((await events("call.decided")).length).toBe(before + names.length + 1);
    },
    TIMEOUT,
  );

  it(
    "answers 413 above 1 MiB and accepts a body under the cap",
    async () => {
      const big = await post({ pad: "x".repeat(1_100_000) }, tokens.support);
      expect(big.status).toBe(413);
      const small = await post({ jsonrpc: "2.0", id: 1, method: "tools/list" }, tokens.support);
      expect(small.status).toBe(200);
    },
    TIMEOUT,
  );

  it(
    "returns the wrapped output of an executed call to the key that asked for it",
    async () => {
      const [operator] = await t.owner.db
        .insert(schema.operators)
        .values({ email: "status-approver@example.invalid", passwordHash: "x", role: "approver" })
        .returning();
      const owner = await connect(tokens.billing);
      const pending = await owner.callTool({
        name: "billing_refund",
        arguments: { customer_id: "3", amount: 7 },
      });
      const { approval_id } = JSON.parse(textOf(pending)) as { approval_id: string };
      await gw.decideApproval({
        id: approval_id,
        operatorId: operator?.id ?? "",
        decision: "approve",
      });
      const ask = async () =>
        JSON.parse(
          textOf(
            await owner.callTool({ name: "gateway_approval_status", arguments: { approval_id } }),
          ),
        ) as Record<string, unknown>;
      const done = await ask();
      expect(done.status).toBe("executed");
      expect(done.content).toContain("refunded 7");
      expect(done.content).toMatch(/untrusted/i);
      await t.owner.db
        .delete(schema.toolResults)
        .where(eq(schema.toolResults.approvalId, approval_id));
      expect(await ask()).toMatchObject({ status: "executed", resultPurged: true });
      await owner.close();
    },
    TIMEOUT,
  );

  it(
    "reports a lapsed pending approval as expired",
    async () => {
      const owner = await connect(tokens.billing);
      const pending = await owner.callTool({
        name: "billing_refund",
        arguments: { customer_id: "2", amount: 5 },
      });
      const { approval_id } = JSON.parse(textOf(pending)) as { approval_id: string };
      const ask = async () =>
        JSON.parse(
          textOf(
            await owner.callTool({ name: "gateway_approval_status", arguments: { approval_id } }),
          ),
        ) as { status: string };
      expect((await ask()).status).toBe("pending");
      await t.owner.pool.query(
        "update approvals set expires_at = now() - interval '1 minute' where id = $1",
        [approval_id],
      );
      expect((await ask()).status).toBe("expired");
      await owner.close();
    },
    TIMEOUT,
  );

  it(
    "uses the traceparent trace id from _meta",
    async () => {
      const traceId = randomBytes(16).toString("hex");
      const client = await connect(tokens.support);
      await client.callTool({
        name: "tickets_list",
        arguments: {},
        _meta: { traceparent: `00-${traceId}-${randomBytes(8).toString("hex")}-01` },
      });
      await client.close();
      const decided = await events("call.decided");
      expect(decided.some((e) => e.traceId === traceId)).toBe(true);
    },
    TIMEOUT,
  );

  it(
    "serves /healthz 200 with the database up and 503 with it down",
    async () => {
      expect((await fetch(`${base}/healthz`)).status).toBe(200);
      const dead = createDb(t.ownerUrl);
      await dead.pool.end();
      const server = createHttpServer({ gateway: gw, db: dead.db, policy });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/healthz`;
      try {
        expect((await fetch(url)).status).toBe(503);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    },
    TIMEOUT,
  );

  it(
    "records policy.loaded on boot and refuses a changed policy under the same version",
    async () => {
      const loaded = await events("policy.loaded");
      expect(loaded).toHaveLength(1);
      expect(loaded[0]?.policy).toEqual({ version: policy.version, sha });
      const [row] = await t.owner.db.select().from(schema.policyVersions);
      expect(row?.sha).toBe(sha);
      await bootstrapPolicy(t.app.db, policy, sha);
      expect(await events("policy.loaded")).toHaveLength(2);
      await expect(bootstrapPolicy(t.app.db, policy, "0".repeat(64))).rejects.toThrow(/sha/);
      expect(await events("policy.loaded")).toHaveLength(2);
    },
    TIMEOUT,
  );

  it(
    "denies and audits arguments nested far beyond the bound, without raw text or a stack error",
    async () => {
      const before = (await events("call.decided")).length;
      const deep = `${"[".repeat(20_000)}${"]".repeat(20_000)}`;
      const raw = JSON.stringify({
        jsonrpc: "2.0",
        id: 8,
        method: "tools/call",
        params: { name: "tickets_get", arguments: { id: "@@" } },
      }).replace('"@@"', deep);
      const bad = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${tokens.support}`,
        },
        body: raw,
      });
      const body = await bad.text();
      expect(body).not.toContain("Maximum call stack");
      expect(body).toContain("args.rejected");
      const decided = (await events("call.decided")).slice(before);
      const mine = decided.filter((e) => e.ruleId === "args.rejected");
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ effect: "deny", tool: "tickets_get" });
      expect(mine[0]?.argsFp).toBeUndefined();
    },
    TIMEOUT,
  );

  it(
    "returns a generic error with a trace id when the approval lookup fails, never SQL",
    async () => {
      const client = await connect(tokens.support);
      await t.owner.pool.query("ALTER TABLE approvals RENAME TO approvals_gone");
      let res: unknown;
      try {
        res = await client.callTool({
          name: "gateway_approval_status",
          arguments: { approval_id: "5f0e3a8a-3d0b-4b86-9a0e-2f4f1c1d9c11" },
        });
      } finally {
        await t.owner.pool.query("ALTER TABLE approvals_gone RENAME TO approvals");
        await client.close();
      }
      const text = textOf(res);
      expect((res as { isError?: boolean }).isError).toBe(true);
      expect(text).toMatch(/internal error \(trace [0-9a-f-]{36}\)/);
      expect(text.toLowerCase()).not.toContain("select");
      expect(text).not.toContain("approvals");
      const failed = logs.filter((l) => l.includes("tools/call failed"));
      expect(failed).toHaveLength(1);
      expect(JSON.parse(failed[0] ?? "{}")).toMatchObject({ error: "Error", code: "42P01" });
      expect(failed[0]).not.toContain("approvals");
      expect(failed[0]).not.toContain("Failed query");
    },
    TIMEOUT,
  );

  it(
    "tells the agent that a call failed after it ran, not that it was denied",
    async () => {
      const reason = "the call ran, do not retry";
      const server = createHttpServer({
        gateway: {
          ...gw,
          catalog: gw.catalog,
          handleCall: async () => ({
            status: "failed",
            traceId: "t",
            ruleId: "audit.unrecorded",
            reason,
          }),
        },
        db: t.app.db,
        policy,
        logger: createLogger({ write: () => undefined }),
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      try {
        const client = new Client({ name: "test", version: "0.0.0" });
        await client.connect(
          new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
            requestInit: { headers: { authorization: `Bearer ${tokens.support}` } },
          }),
        );
        const res = await client.callTool({ name: "tickets_get", arguments: {} });
        await client.close();
        expect((res as { isError?: boolean }).isError).toBe(true);
        expect(textOf(res)).toBe(`failed (audit.unrecorded): ${reason}`);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    },
    TIMEOUT,
  );

  it(
    "turns a throw from handleCall into a generic error with a trace id and no message",
    async () => {
      const lines: string[] = [];
      const throwing = createHttpServer({
        gateway: {
          ...gw,
          catalog: gw.catalog,
          handleCall: () => {
            throw new Error("boom select secret_value");
          },
        },
        db: t.app.db,
        policy,
        logger: createLogger({ write: (l) => lines.push(l) }),
      });
      await new Promise<void>((resolve) => throwing.listen(0, "127.0.0.1", resolve));
      const url = `http://127.0.0.1:${(throwing.address() as AddressInfo).port}`;
      try {
        const client = new Client({ name: "test", version: "0.0.0" });
        await client.connect(
          new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
            requestInit: { headers: { authorization: `Bearer ${tokens.support}` } },
          }),
        );
        const res = await client.callTool({ name: "tickets_get", arguments: { id: "T-100" } });
        await client.close();
        expect((res as { isError?: boolean }).isError).toBe(true);
        expect(textOf(res)).toMatch(/^internal error \(trace [0-9a-f-]{36}\)$/);
        expect(lines.join("\n")).not.toContain("secret_value");
        expect(lines.some((l) => l.includes("tools/call failed"))).toBe(true);
      } finally {
        await new Promise<void>((resolve) => throwing.close(() => resolve()));
      }
    },
    TIMEOUT,
  );

  it(
    "writes an anchor and exits 0 on SIGTERM when run as mcpgw serve",
    async () => {
      const port = 20000 + Math.floor(Math.random() * 20000);
      const child = spawn(process.execPath, ["--import", "tsx", "src/bin.ts", "serve"], {
        cwd: GATEWAY_DIR,
        env: {
          ...process.env,
          DATABASE_URL: t.ownerUrl,
          APP_DB_PASSWORD: t.appPassword,
          GATEWAY_PORT: String(port),
          GATEWAY_HMAC_KEY: randomBytes(16).toString("hex"),
          POLICY_PATH,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      const exited = new Promise<number | null>((resolve) => child.on("exit", resolve));
      try {
        let up = false;
        for (let i = 0; i < 100 && !up; i++) {
          up = await fetch(`http://127.0.0.1:${port}/healthz`).then(
            (r) => r.ok,
            () => false,
          );
          if (!up) await new Promise((r) => setTimeout(r, 200));
        }
        expect(up).toBe(true);
        const before = (await events("anchor")).length;
        child.kill("SIGTERM");
        expect(await exited).toBe(0);
        expect((await events("anchor")).length).toBe(before + 1);
      } finally {
        child.kill("SIGKILL");
      }
    },
    TIMEOUT,
  );
});
