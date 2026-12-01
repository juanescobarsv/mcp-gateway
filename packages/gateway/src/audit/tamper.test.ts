import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canonicalJson, type AuditBody } from "@mcpgw/shared";
import { append, chainHash, verifyChain, type AuditRef } from "./chain.js";
import { createTestDb, dbAvailable, type TestDb } from "./test-db.js";

const SEED = 20_261_201;
const OPERATIONS = 100;
const TIMEOUT = 180_000;

const CLASSES = [
  "body-edit",
  "rehash-edit",
  "middle-delete",
  "row-swap",
  "forged-insert",
  "tail-truncation",
  "column-edit",
  "noncanonical-body",
] as const;
type TamperClass = (typeof CLASSES)[number];

type Query = (text: string, params?: unknown[]) => Promise<unknown>;
interface Row {
  seq: number;
  body: string;
  prev_hash: string;
  hash: string;
}
interface Operation {
  cls: TamperClass;
  expectedSeq: number;
  anchor?: AuditRef;
  run: (q: Query) => Promise<void>;
}

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const EFFECTS = ["allow", "deny", "needs_approval"] as const;
const TOOLS = ["tickets_get", "tickets_list", "billing_refund", "alerts_post"];

describe.skipIf(!dbAvailable)("audit tamper suite on Postgres", () => {
  let t: TestDb;
  const rand = mulberry32(SEED);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)] as T;
  const between = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));

  beforeAll(async () => {
    t = await createTestDb();
  }, TIMEOUT);
  afterAll(() => t.drop(), TIMEOUT);

  async function freshChain(): Promise<{ n: number; head: AuditRef; rows: Map<number, Row> }> {
    await t.reset();
    const n = between(8, 30);
    let head = { seq: 0, hash: "" };
    for (let i = 1; i <= n; i++) {
      const body: AuditBody = {
        v: 1,
        kind: "call.decided",
        at: new Date(Date.UTC(2026, 11, 1, 10, 0, i)).toISOString(),
        traceId: `trace-${SEED}-${i}`,
        actor: { type: "agent", keyId: `key-${between(1, 3)}`, role: "support" },
        tool: pick(TOOLS),
        effect: pick(EFFECTS),
        ruleId: `rule-${between(1, 9)}`,
      };
      head = await t.app.db.transaction((tx) => append(tx, body));
    }
    const res = await t.owner.pool.query<Row>(
      "SELECT seq, body, prev_hash, hash FROM audit_events",
    );
    return { n, head, rows: new Map(res.rows.map((r) => [Number(r.seq), r])) };
  }

  function plan(cls: TamperClass, n: number, head: AuditRef, rows: Map<number, Row>): Operation {
    const target = between(2, n - 1);
    const row = rows.get(target) as Row;
    const prev = rows.get(target - 1) as Row;
    const parsed = JSON.parse(row.body) as AuditBody;
    const rewrite =
      (body: string, hash: string): Operation["run"] =>
      async (q) => {
        await q("UPDATE audit_events SET body = $1, hash = $2 WHERE seq = $3", [
          body,
          hash,
          target,
        ]);
      };
    switch (cls) {
      case "body-edit":
        return {
          cls,
          expectedSeq: target,
          run: async (q) => {
            const edited = canonicalJson({ ...parsed, ruleId: `forged-${between(1, 999)}` });
            await q("UPDATE audit_events SET body = $1 WHERE seq = $2", [edited, target]);
          },
        };
      case "rehash-edit": {
        const flipped = EFFECTS[(EFFECTS.indexOf(parsed.effect ?? "allow") + 1) % 3];
        const forged = canonicalJson({ ...parsed, effect: flipped });
        return {
          cls,
          expectedSeq: target + 1,
          run: rewrite(forged, chainHash(prev.hash, forged)),
        };
      }
      case "middle-delete":
        return {
          cls,
          expectedSeq: target,
          run: async (q) => {
            await q("DELETE FROM audit_events WHERE seq = $1", [target]);
          },
        };
      case "row-swap":
        return {
          cls,
          expectedSeq: target,
          run: async (q) => {
            await q(
              `UPDATE audit_events a SET body = b.body, prev_hash = b.prev_hash, hash = b.hash
               FROM audit_events b WHERE a.seq IN ($1, $2) AND b.seq = CASE a.seq WHEN $1 THEN $2 ELSE $1 END`,
              [target, target + 1],
            );
          },
        };
      case "forged-insert": {
        const gap = rand() < 0.5 ? 1 : 2;
        const forged = canonicalJson({ ...parsed, ruleId: "forged-insert" });
        return {
          cls,
          expectedSeq: n + 1,
          run: async (q) => {
            await q(
              "INSERT INTO audit_events (seq, kind, actor, tool, body, prev_hash, hash) VALUES ($1, $2, $3, $4, $5, $6, $7)",
              [
                n + gap,
                parsed.kind,
                (parsed.actor as { keyId: string }).keyId,
                parsed.tool,
                forged,
                head.hash,
                chainHash("0".repeat(64), forged),
              ],
            );
          },
        };
      }
      case "tail-truncation": {
        const dropped = between(1, 3);
        return {
          cls,
          expectedSeq: n - dropped + 1,
          anchor: head,
          run: async (q) => {
            await q("DELETE FROM audit_events WHERE seq > $1", [n - dropped]);
          },
        };
      }
      case "column-edit": {
        const column = pick(["actor", "tool", "kind"] as const);
        return {
          cls,
          expectedSeq: target,
          run: async (q) => {
            await q(`UPDATE audit_events SET ${column} = 'tampered' WHERE seq = $1`, [target]);
          },
        };
      }
      case "noncanonical-body": {
        const body = rand() < 0.5 ? `${row.body} ` : '{"v":1}';
        return { cls, expectedSeq: target, run: rewrite(body, chainHash(prev.hash, body)) };
      }
    }
  }

  async function asOwner(op: Operation) {
    const c = await t.owner.pool.connect();
    try {
      await c.query("ALTER TABLE audit_events DISABLE TRIGGER USER");
      await op.run((text, params) => c.query(text, params));
    } finally {
      await c.query("ALTER TABLE audit_events ENABLE TRIGGER USER");
      c.release();
    }
  }

  async function inject(cls: TamperClass) {
    const { n, head, rows } = await freshChain();
    const control = await verifyChain(t.app.db, { pageSize: 7 });
    const op = plan(cls, n, head, rows);
    await asOwner(op);
    const result = await verifyChain(t.app.db, { anchor: op.anchor, pageSize: 7 });
    return { op, control, result };
  }

  it(
    `detects ${OPERATIONS} random operations across ${CLASSES.length} classes at the right seq`,
    async () => {
      const order: TamperClass[] = Array.from(
        { length: OPERATIONS },
        (_, i) => CLASSES[i % CLASSES.length] as TamperClass,
      );
      for (let i = order.length - 1; i > 0; i--) {
        const j = between(0, i);
        [order[i], order[j]] = [order[j] as TamperClass, order[i] as TamperClass];
      }
      const report = new Map<TamperClass, { injected: number; detected: number; controls: number }>(
        CLASSES.map((c) => [c, { injected: 0, detected: 0, controls: 0 }]),
      );
      const misses: string[] = [];
      for (const cls of order) {
        const { op, control, result } = await inject(cls);
        const row = report.get(op.cls);
        if (!row) throw new Error("unknown class");
        row.injected += 1;
        row.controls += control.ok ? 1 : 0;
        if (!result.ok && result.seq === op.expectedSeq) row.detected += 1;
        else misses.push(`${op.cls} expected ${op.expectedSeq} got ${JSON.stringify(result)}`);
      }
      const lines = [`tamper seed=${SEED} operations=${OPERATIONS}`];
      for (const [cls, r] of report) {
        lines.push(
          `${cls.padEnd(18)} injected=${r.injected} detected=${r.detected} controls_ok=${r.controls}`,
        );
      }
      console.info(lines.join("\n"));
      expect(misses).toEqual([]);
      for (const r of report.values()) {
        expect(r.injected).toBeGreaterThanOrEqual(Math.floor(OPERATIONS / CLASSES.length));
        expect(r.detected).toBe(r.injected);
        expect(r.controls).toBe(r.injected);
      }
      expect([...report.values()].reduce((sum, r) => sum + r.injected, 0)).toBe(OPERATIONS);
    },
    TIMEOUT,
  );

  it(
    "can fail: a truncation checked without an anchor is not detected, and verify says so",
    async () => {
      const { n, head, rows } = await freshChain();
      const op = plan("tail-truncation", n, head, rows);
      await asOwner(op);
      expect((await verifyChain(t.app.db)).ok).toBe(true);
      expect((await verifyChain(t.app.db, { anchor: op.anchor })).ok).toBe(false);
    },
    TIMEOUT,
  );

  describe("as the app role", () => {
    const rewriting = CLASSES.filter((c) => c !== "forged-insert");

    it("holds SELECT and INSERT on audit_events and no UPDATE, DELETE or TRUNCATE grant", async () => {
      const held = async (privilege: string) => {
        const res = await t.owner.pool.query<{ held: boolean }>(
          "SELECT has_table_privilege('mcpgw_app', 'audit_events', $1) AS held",
          [privilege],
        );
        return res.rows[0]?.held;
      };
      expect(await held("SELECT")).toBe(true);
      expect(await held("INSERT")).toBe(true);
      for (const privilege of ["UPDATE", "DELETE", "TRUNCATE"]) {
        expect(await held(privilege), privilege).toBe(false);
      }
    });

    it.each(rewriting)(
      "%s is refused by the database with 42501 and the chain still verifies",
      async (cls) => {
        const { n, head, rows } = await freshChain();
        const op = plan(cls, n, head, rows);
        await expect(
          op.run((text, params) => t.app.pool.query(text, params)),
        ).rejects.toMatchObject({ code: "42501" });
        expect(await verifyChain(t.app.db, { anchor: head })).toMatchObject({ ok: true, rows: n });
      },
      TIMEOUT,
    );

    it(
      "forged-insert is the one class INSERT permits, and verify detects it",
      async () => {
        const { n, head, rows } = await freshChain();
        const op = plan("forged-insert", n, head, rows);
        await op.run((text, params) => t.app.pool.query(text, params));
        expect(await verifyChain(t.app.db)).toMatchObject({ ok: false, seq: op.expectedSeq });
      },
      TIMEOUT,
    );
  });
});
