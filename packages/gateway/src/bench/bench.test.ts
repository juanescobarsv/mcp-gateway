import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLogger, synthSecret } from "@mcpgw/shared";
import { createTestDb, dbAvailable, type TestDb } from "../audit/test-db.js";
import { verifyChain } from "../audit/chain.js";
import { main } from "../cli.js";
import { createGateway, type Gateway } from "../pipeline/gateway.js";
import { loadPolicy } from "../policy/index.js";
import { createUpstreams, ticketsUpstream } from "../upstreams/index.js";
import { BenchOptionsSchema, formatBench, runBench } from "./bench.js";
import { quantile, spread, timeCalls } from "./stats.js";

const TIMEOUT = 60_000;
const POLICY_PATH = fileURLToPath(new URL("../../policies/v1.json", import.meta.url));

describe("bench statistics", () => {
  it("uses nearest-rank quantiles and rejects an empty sample", () => {
    const sample = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(quantile(sample, 0.5)).toBe(50);
    expect(quantile(sample, 0.95)).toBe(95);
    expect(quantile([7], 0.95)).toBe(7);
    expect(quantile([3, 1, 2], 0.5)).toBe(2);
    expect(() => quantile([], 0.5)).toThrow();
  });

  it("reports min, max and range", () => {
    expect(spread([4, 1, 9])).toEqual({ min: 1, max: 9, range: 8 });
    expect(() => spread([])).toThrow();
  });

  it("runs every call once, never above the concurrency limit", async () => {
    let active = 0;
    let peak = 0;
    const seen = new Set<number>();
    const latencies = await timeCalls(30, 4, async (i) => {
      active += 1;
      peak = Math.max(peak, active);
      seen.add(i);
      await new Promise((r) => setTimeout(r, 2));
      active -= 1;
    });
    expect(latencies).toHaveLength(30);
    expect(seen.size).toBe(30);
    expect(peak).toBe(4);
    expect(latencies.every((l) => l > 0)).toBe(true);
  });

  it("defaults to 500 calls, concurrency 10, 5 runs and rejects unknown flags", () => {
    expect(BenchOptionsSchema.parse({})).toEqual({ calls: 500, concurrency: 10, runs: 5 });
    expect(() => BenchOptionsSchema.parse({ calls: "0" })).toThrow();
    expect(() => BenchOptionsSchema.parse({ cals: "5" })).toThrow();
  });
});

describe.skipIf(!dbAvailable)("bench on Postgres", () => {
  let t: TestDb;
  let gw: Gateway;
  const hmacKey = randomBytes(16).toString("hex");

  beforeAll(async () => {
    t = await createTestDb();
    const { policy, sha } = loadPolicy(POLICY_PATH);
    gw = await createGateway({
      db: t.app.db,
      policy,
      policySha: sha,
      upstreams: createUpstreams(t.app.db),
      hmacKey,
      logger: createLogger({ write: () => undefined }),
    });
  }, TIMEOUT);

  afterAll(async () => {
    await gw.close();
    await t.drop();
  }, TIMEOUT);

  it(
    "reports run count, added latency per run, spread and the upstream versus gateway split",
    async () => {
      const direct = await ticketsUpstream().connect();
      const options = { calls: 20, concurrency: 4, runs: 3 };
      const report = await runBench(
        { gateway: gw, direct, db: t.app.db, agentKeyId: randomUUID() },
        options,
      );
      await direct.close();
      expect(report.runs).toHaveLength(3);
      for (const modes of report.runs) {
        expect(modes.map((m) => m.concurrency)).toEqual([1, 4]);
        for (const m of modes) {
          expect(m.gatewayP50).toBeGreaterThan(m.directP50);
          expect(m.gatewayP95).toBeGreaterThanOrEqual(m.gatewayP50);
          expect(m.upstreamP50).toBeGreaterThan(0);
          expect(m.overheadP50).toBeGreaterThan(0);
        }
      }
      const lines = formatBench(report);
      expect(lines[0]).toContain("runs=3");
      expect(lines.filter((l) => l.startsWith("run="))).toHaveLength(6);
      expect(lines.filter((l) => l.startsWith("spread concurrency="))).toHaveLength(2);
      expect(lines.join("\n")).toMatch(/added_p50=-?\d+\.\d\d added_p95=-?\d+\.\d\d/);
      expect((await verifyChain(t.app.db)).ok).toBe(true);
    },
    TIMEOUT,
  );

  it(
    "mcpgw bench prints the report and exits 0, and rejects bad flags",
    async () => {
      const lines: string[] = [];
      const appPassword = synthSecret("api");
      const env = {
        ...process.env,
        DATABASE_URL: t.ownerUrl,
        APP_DB_PASSWORD: appPassword,
        GATEWAY_HMAC_KEY: hmacKey,
      };
      await t.owner.pool.query(`ALTER ROLE mcpgw_app PASSWORD '${appPassword}'`);
      expect(
        await main(["bench", "--calls", "5", "--runs", "1", "--concurrency", "2"], env, (l) =>
          lines.push(l),
        ),
      ).toBe(0);
      expect(lines.some((l) => l.startsWith("run=1 concurrency=2"))).toBe(true);
      const bad: string[] = [];
      expect(await main(["bench", "--calls", "0"], env, (l) => bad.push(l))).toBe(3);
      expect(bad[0]).toMatch(/^error:/);
    },
    TIMEOUT,
  );
});
