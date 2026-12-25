import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canonicalJson, schema, type AuditBody } from "@mcpgw/shared";
import {
  ANCHOR_EVERY,
  AUDIT_LOCK_ID,
  GENESIS,
  append,
  chainHash,
  verifyChain,
  type AuditRef,
  type VerifyResult,
} from "./chain.js";
import { verifyCommand, main } from "../cli.js";
import { dbAvailable, createTestDb, type TestDb } from "./test-db.js";

const event = (i: number): AuditBody => ({
  v: 1,
  kind: "call.decided",
  at: new Date(Date.UTC(2026, 11, 1, 10, 0, i)).toISOString(),
  traceId: `trace-${i}`,
  actor: { type: "agent", keyId: "key-1", role: "support" },
  tool: "tickets.read",
  effect: "allow",
  ruleId: "r1",
});

const TIMEOUT = 30_000;

describe.skipIf(!dbAvailable)("audit chain on Postgres", () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb();
  }, TIMEOUT);
  afterAll(() => t.drop(), TIMEOUT);

  async function build(n: number): Promise<AuditRef> {
    await t.reset();
    let last: AuditRef = { seq: 0, hash: GENESIS };
    for (let i = 1; i <= n; i++) {
      last = await t.app.db.transaction((tx) => append(tx, event(i)));
    }
    return last;
  }

  const bad = (r: VerifyResult) => (r.ok ? null : r.seq);

  describe("DB guard", () => {
    it(
      "rejects UPDATE, DELETE and TRUNCATE as mcpgw_app with 42501 and still appends",
      async () => {
        await build(2);
        const client = await t.app.pool.connect();
        try {
          const db = drizzle(client, { schema });
          const who = await client.query("SELECT current_user AS u");
          expect(who.rows[0]).toEqual({ u: "mcpgw_app" });
          const priv = await client.query(
            `SELECT has_table_privilege('audit_events', 'SELECT') AS s,
                    has_table_privilege('audit_events', 'INSERT') AS i,
                    has_table_privilege('audit_events', 'UPDATE') AS u,
                    has_table_privilege('audit_events', 'DELETE') AS d,
                    has_table_privilege('audit_events', 'TRUNCATE') AS t,
                    has_table_privilege('audit_events', 'TRIGGER') AS g`,
          );
          expect(priv.rows[0]).toEqual({
            s: true,
            i: true,
            u: false,
            d: false,
            t: false,
            g: false,
          });
          for (const stmt of [
            "UPDATE audit_events SET body = 'x'",
            "DELETE FROM audit_events",
            "TRUNCATE audit_events",
          ]) {
            const err = (await client.query(stmt).catch((e: unknown) => e)) as {
              code?: string;
              message?: string;
            };
            expect(err.code, stmt).toBe("42501");
            expect(err.message, stmt).toMatch(/permission denied/);
          }
          const ref = await db.transaction((tx) => append(tx, event(3)));
          expect(ref.seq).toBe(3);
        } finally {
          client.release();
        }
        expect((await verifyChain(t.app.db)).ok).toBe(true);
      },
      TIMEOUT,
    );

    it(
      "the trigger blocks the owner too until it is disabled",
      async () => {
        await build(2);
        for (const [stmt, op] of [
          ["UPDATE audit_events SET kind = kind", "UPDATE"],
          ["DELETE FROM audit_events", "DELETE"],
          ["TRUNCATE audit_events", "TRUNCATE"],
        ] as const) {
          await expect(t.owner.pool.query(stmt), stmt).rejects.toThrow(
            `audit_events is append-only (${op} rejected)`,
          );
        }
        await t.owner.pool.query("ALTER TABLE audit_events DISABLE TRIGGER USER");
        try {
          const r = await t.owner.pool.query("UPDATE audit_events SET kind = kind");
          expect(r.rowCount).toBe(2);
        } finally {
          await t.owner.pool.query("ALTER TABLE audit_events ENABLE TRIGGER USER");
        }
      },
      TIMEOUT,
    );
  });

  describe("hardening", () => {
    it(
      "mcpgw_app cannot create a temp table that would shadow audit_events",
      async () => {
        const client = await t.app.pool.connect();
        try {
          const err = (await client
            .query("CREATE TEMP TABLE audit_events (seq int)")
            .catch((e: unknown) => e)) as { message?: string };
          expect(err.message).toMatch(/permission denied/);
        } finally {
          client.release();
        }
        const owner = await t.owner.pool.query(
          "SELECT has_database_privilege('mcpgw_app', current_database(), 'TEMPORARY') AS temp",
        );
        expect(owner.rows[0]).toEqual({ temp: false });
        const connect = await t.owner.pool.query(
          "SELECT has_database_privilege('mcpgw_app', current_database(), 'CONNECT') AS c",
        );
        expect(connect.rows[0]).toEqual({ c: true });
      },
      TIMEOUT,
    );

    it(
      "append gives up with a lock timeout when another session holds the audit lock",
      async () => {
        await t.reset();
        const holder = await t.owner.pool.connect();
        try {
          await holder.query("SELECT pg_advisory_lock($1)", [AUDIT_LOCK_ID]);
          const err = (await t.app.db
            .transaction((tx) => append(tx, event(1)))
            .catch((e: unknown) => e)) as { cause?: { code?: string } };
          expect(err.cause?.code).toBe("55P03");
        } finally {
          await holder.query("SELECT pg_advisory_unlock($1)", [AUDIT_LOCK_ID]);
          holder.release();
        }
        expect((await t.app.db.transaction((tx) => append(tx, event(1)))).seq).toBe(1);
      },
      TIMEOUT,
    );
  });

  describe("append", () => {
    it(
      "50 concurrent appends give 50 contiguous rows that verify",
      async () => {
        await t.reset();
        await Promise.all(
          Array.from({ length: 50 }, (_, i) =>
            t.app.db.transaction((tx) => append(tx, event(i + 1))),
          ),
        );
        const rows = await t.owner.pool.query<{ seq: string; prev_hash: string; hash: string }>(
          "SELECT seq, prev_hash, hash FROM audit_events ORDER BY seq",
        );
        expect(rows.rows.map((r) => Number(r.seq))).toEqual(
          Array.from({ length: 50 }, (_, i) => i + 1),
        );
        expect(rows.rows[0]?.prev_hash).toBe(GENESIS);
        expect(new Set(rows.rows.map((r) => r.hash)).size).toBe(50);
        expect(await verifyChain(t.app.db)).toMatchObject({ ok: true, rows: 50 });
      },
      TIMEOUT,
    );

    it(
      "writes an anchor row before the append that follows every 50 events",
      async () => {
        const head = await build(ANCHOR_EVERY);
        const kinds = await t.owner.pool.query<{ kind: string }>("SELECT kind FROM audit_events");
        expect(kinds.rows.some((r) => r.kind === "anchor")).toBe(false);
        const next = await t.app.db.transaction((tx) => append(tx, event(51)));
        expect(next.anchor?.seq).toBe(head.seq + 1);
        expect(next.seq).toBe(head.seq + 2);
        const anchored = await t.owner.pool.query<{ seq: string }>(
          "SELECT seq FROM audit_events WHERE kind = 'anchor'",
        );
        expect(anchored.rows.map((r) => Number(r.seq))).toEqual([51]);
        expect(await verifyChain(t.app.db)).toMatchObject({ ok: true, rows: 52 });
      },
      TIMEOUT,
    );

    it(
      "stores hash = sha256(prev_hash || canonical body) with the genesis first",
      async () => {
        await build(1);
        const row = await t.owner.pool.query<{ body: string; prev_hash: string; hash: string }>(
          "SELECT body, prev_hash, hash FROM audit_events WHERE seq = 1",
        );
        expect(row.rows[0]?.body).toBe(canonicalJson(event(1)));
        expect(row.rows[0]?.hash).toBe(chainHash(GENESIS, canonicalJson(event(1))));
      },
      TIMEOUT,
    );

    it(
      "rejects a malformed event before touching the table",
      async () => {
        await t.reset();
        const broken = { ...event(1), kind: "nope" } as unknown as AuditBody;
        await expect(t.app.db.transaction((tx) => append(tx, broken))).rejects.toThrow();
        const n = await t.owner.pool.query("SELECT 1 FROM audit_events");
        expect(n.rowCount).toBe(0);
      },
      TIMEOUT,
    );
  });

  describe("tamper detection as owner with the trigger disabled", () => {
    const TARGET = 5;
    async function tamper(
      run: (q: (text: string, params?: unknown[]) => Promise<unknown>) => Promise<void>,
    ) {
      const c = await t.owner.pool.connect();
      try {
        await c.query("ALTER TABLE audit_events DISABLE TRIGGER USER");
        await run((text, params) => c.query(text, params));
        await c.query("ALTER TABLE audit_events ENABLE TRIGGER USER");
      } finally {
        c.release();
      }
    }

    it(
      "control: an untouched chain verifies",
      async () => {
        await build(10);
        expect(await verifyChain(t.app.db)).toMatchObject({ ok: true, rows: 10 });
        expect(await verifyChain(t.app.db, { pageSize: 3 })).toMatchObject({ ok: true, rows: 10 });
      },
      TIMEOUT,
    );

    it(
      "body edit is found at the edited seq",
      async () => {
        await build(10);
        await tamper(async (q) => {
          await q("UPDATE audit_events SET body = replace(body, 'allow', 'deny') WHERE seq = $1", [
            TARGET,
          ]);
        });
        expect(bad(await verifyChain(t.app.db))).toBe(TARGET);
      },
      TIMEOUT,
    );

    it(
      "edit with its own hash recomputed is found at the next row",
      async () => {
        await build(10);
        const forged = canonicalJson({ ...event(TARGET), effect: "deny" });
        const prev = await t.owner.pool.query<{ hash: string }>(
          "SELECT hash FROM audit_events WHERE seq = $1",
          [TARGET - 1],
        );
        await tamper(async (q) => {
          await q("UPDATE audit_events SET body = $1, hash = $2 WHERE seq = $3", [
            forged,
            chainHash(prev.rows[0]?.hash ?? "", forged),
            TARGET,
          ]);
        });
        expect(bad(await verifyChain(t.app.db))).toBe(TARGET + 1);
      },
      TIMEOUT,
    );

    it(
      "middle delete is found at the missing seq",
      async () => {
        await build(10);
        await tamper(async (q) => {
          await q("DELETE FROM audit_events WHERE seq = $1", [TARGET]);
        });
        expect(bad(await verifyChain(t.app.db))).toBe(TARGET);
      },
      TIMEOUT,
    );

    it(
      "two-row swap is found at the first swapped seq",
      async () => {
        await build(10);
        await tamper(async (q) => {
          await q(
            `UPDATE audit_events a SET body = b.body, prev_hash = b.prev_hash, hash = b.hash
             FROM audit_events b WHERE a.seq IN ($1, $2) AND b.seq = CASE a.seq WHEN $1 THEN $2 ELSE $1 END`,
            [TARGET, TARGET + 1],
          );
        });
        expect(bad(await verifyChain(t.app.db))).toBe(TARGET);
      },
      TIMEOUT,
    );

    it(
      "forged insert is found at its seq",
      async () => {
        await build(10);
        const body = canonicalJson(event(99));
        await tamper(async (q) => {
          await q(
            "INSERT INTO audit_events (seq, kind, actor, tool, body, prev_hash, hash) VALUES (11, 'call.decided', 'key-1', 'tickets.read', $1, 'a', 'b')",
            [body],
          );
        });
        expect(bad(await verifyChain(t.app.db))).toBe(11);
      },
      TIMEOUT,
    );

    it(
      "edit of an unhashed column is found",
      async () => {
        await build(10);
        await tamper(async (q) => {
          await q("UPDATE audit_events SET actor = 'someone-else' WHERE seq = $1", [TARGET]);
        });
        expect(bad(await verifyChain(t.app.db))).toBe(TARGET);
      },
      TIMEOUT,
    );

    it(
      "tail truncation passes without an anchor and is found with one",
      async () => {
        const head = await build(ANCHOR_EVERY + 10);
        await tamper(async (q) => {
          await q("DELETE FROM audit_events WHERE seq > $1", [head.seq - 3]);
        });
        expect((await verifyChain(t.app.db)).ok).toBe(true);
        const result = await verifyChain(t.app.db, { anchor: head });
        expect(bad(result)).toBe(head.seq - 2);
      },
      TIMEOUT,
    );

    it(
      "a body that fails the schema or is not canonical is found even with a valid hash",
      async () => {
        for (const [body, reason] of [
          ['{"v":1}', "body fails the audit schema"],
          [`${canonicalJson(event(TARGET))} `, "body is not canonical"],
        ] as const) {
          await build(10);
          const prev = await t.owner.pool.query<{ hash: string }>(
            "SELECT hash FROM audit_events WHERE seq = $1",
            [TARGET - 1],
          );
          await tamper(async (q) => {
            await q("UPDATE audit_events SET body = $1, hash = $2 WHERE seq = $3", [
              body,
              chainHash(prev.rows[0]?.hash ?? "", body),
              TARGET,
            ]);
          });
          expect(await verifyChain(t.app.db)).toMatchObject({ ok: false, seq: TARGET, reason });
        }
      },
      TIMEOUT,
    );

    it(
      "an anchor matching the chain passes and a wrong anchor hash fails",
      async () => {
        const head = await build(10);
        expect((await verifyChain(t.app.db, { anchor: head })).ok).toBe(true);
        const wrong = await verifyChain(t.app.db, {
          anchor: { seq: head.seq, hash: "0".repeat(64) },
        });
        expect(bad(wrong)).toBe(head.seq);
      },
      TIMEOUT,
    );
  });

  describe("mcpgw verify", () => {
    const bin = fileURLToPath(new URL("../bin.ts", import.meta.url));
    const run = (args: string[] = []) =>
      spawnSync("pnpm", ["exec", "tsx", bin, "verify", ...args], {
        env: { ...process.env, DATABASE_URL: t.ownerUrl },
        encoding: "utf8",
      });

    it(
      "exits 0 on a clean chain and 1 with the first bad seq on a tampered one",
      async () => {
        const head = await build(10);
        const clean = run(["--anchor", `${head.seq}:${head.hash}`]);
        expect(clean.status).toBe(0);
        expect(clean.stdout).toContain("ok rows=10");

        await t.owner.pool.query(
          "ALTER TABLE audit_events DISABLE TRIGGER USER; UPDATE audit_events SET body = replace(body, 'allow', 'deny') WHERE seq = 4; ALTER TABLE audit_events ENABLE TRIGGER USER",
        );
        const tampered = run();
        expect(tampered.status).toBe(1);
        expect(tampered.stdout).toContain("first bad seq=4");
      },
      TIMEOUT,
    );

    it(
      "verifyCommand reports ok, tampered and bad anchor arguments in process",
      async () => {
        const head = await build(6);
        const out: string[] = [];
        const env = { DATABASE_URL: t.ownerUrl };
        const anchorArg = `${head.seq}:${head.hash}`;
        expect(await verifyCommand(["--anchor", anchorArg], env, (l) => out.push(l))).toBe(0);
        expect(out.at(-1)).toBe("ok rows=6 head=6 anchor=6");
        const wrong = `${head.seq}:${"0".repeat(64)}`;
        expect(await verifyCommand(["--anchor", wrong], env, (l) => out.push(l))).toBe(1);
        expect(out.at(-1)).toContain("first bad seq=6");
        const errors: string[] = [];
        const argError = await main(["verify", "--anchor", "junk"], env, (l) => errors.push(l));
        expect(argError).toBe(3);
        expect(errors).toEqual(["error: ZodError"]);
        expect(await main(["verify", "--anchor"], env, () => undefined)).toBe(3);
        const dbError = await main(
          ["verify"],
          { DATABASE_URL: "postgres://x:y@127.0.0.1:1/z" },
          (l) => errors.push(l),
        );
        expect(dbError).toBe(3);
        expect(await main(["nope"], env)).toBe(2);
        await t.reset();
        expect(await verifyCommand([], env, (l) => out.push(l))).toBe(0);
        expect(out.at(-1)).toMatch(/^ok rows=0 head=0 anchor=none/);
      },
      TIMEOUT,
    );

    it(
      "a full rewrite with every hash recomputed passes alone and is found with an anchor file",
      async () => {
        await build(6);
        const dir = mkdtempSync(join(tmpdir(), "mcpgw-anchor-"));
        const file = join(dir, "head");
        const env = { DATABASE_URL: t.ownerUrl };
        const out: string[] = [];
        const verify = (...args: string[]) => verifyCommand(args, env, (l) => out.push(l));

        expect(await verify("--create-anchor-file", file)).toBe(0);
        expect(out.at(-1)).toContain("anchor=none");
        await t.app.db.transaction((tx) => append(tx, event(7)));
        expect(await verify("--anchor-file", file)).toBe(0);
        expect(out.at(-1)).toBe("ok rows=7 head=7 anchor=6");
        const saved = readFileSync(file, "utf8");
        expect(saved).toMatch(/^7:[0-9a-f]{64}\n$/);

        const rows = await t.owner.pool.query<{ seq: string; body: string }>(
          "SELECT seq, body FROM audit_events ORDER BY seq",
        );
        await t.owner.pool.query("ALTER TABLE audit_events DISABLE TRIGGER USER");
        let prev = GENESIS;
        for (const row of rows.rows) {
          const body = row.seq === "2" ? row.body.replace("allow", "deny") : row.body;
          const hash = chainHash(prev, body);
          await t.owner.pool.query(
            "UPDATE audit_events SET body = $1, prev_hash = $2, hash = $3 WHERE seq = $4",
            [body, prev, hash, row.seq],
          );
          prev = hash;
        }
        await t.owner.pool.query("ALTER TABLE audit_events ENABLE TRIGGER USER");

        expect(await verify()).toBe(0);
        expect(out.at(-1)).toContain("a full rewrite would not be detected");
        expect(await verify("--anchor-file", file)).toBe(1);
        expect(out.at(-1)).toBe("TAMPERED first bad seq=7: anchor hash mismatch");
        expect(readFileSync(file, "utf8")).toBe(saved);
        await expect(verify("--anchor-file", file, "--anchor", saved.trim())).rejects.toThrow(
          "only one of",
        );
        rmSync(dir, { recursive: true });
      },
      TIMEOUT,
    );

    it(
      "a missing anchor file fails and only --create-anchor-file writes a new one",
      async () => {
        const dir = mkdtempSync(join(tmpdir(), "mcpgw-anchor-"));
        const file = join(dir, "head");
        const out: string[] = [];
        const verify = (...args: string[]) =>
          main(["verify", ...args], { DATABASE_URL: t.ownerUrl }, (l) => out.push(l));

        await t.reset();
        expect(await verify("--create-anchor-file", file)).toBe(3);
        expect(out.at(-1)).toContain("audit log is empty");
        expect(existsSync(file)).toBe(false);

        const head = await build(3);
        expect(await verify("--anchor-file", file)).toBe(3);
        expect(out.at(-1)).toContain(`anchor file not found: ${file}`);
        expect(out.some((l) => l.startsWith("ok"))).toBe(false);
        expect(existsSync(file)).toBe(false);

        expect(await verify("--create-anchor-file", file)).toBe(0);
        expect(readFileSync(file, "utf8")).toBe(`${head.seq}:${head.hash}\n`);
        expect(await verify("--anchor-file", file)).toBe(0);
        expect(out.at(-1)).toBe("ok rows=3 head=3 anchor=3");

        const stale = `1:${"0".repeat(64)}\n`;
        writeFileSync(file, stale);
        expect(await verify("--create-anchor-file", file)).toBe(3);
        expect(out.at(-1)).toContain("already exists");
        expect(readFileSync(file, "utf8")).toBe(stale);

        writeFileSync(file, "");
        expect(await verify("--anchor-file", file)).toBe(3);
        rmSync(dir, { recursive: true });
      },
      TIMEOUT,
    );

    it(
      "exits 2 on an unknown command",
      () => {
        const r = spawnSync("pnpm", ["exec", "tsx", bin, "nope"], { encoding: "utf8" });
        expect(r.status).toBe(2);
      },
      TIMEOUT,
    );
  });
});
