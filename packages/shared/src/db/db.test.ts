import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDb } from "./client.js";
import { setupDatabase } from "./setup.js";
import { seedDatabase } from "./seed.js";
import { synthSecret, type SeedEnv } from "../index.js";

const url = process.env.DATABASE_URL;
const env: SeedEnv = {
  DATABASE_URL: url ?? "",
  APP_DB_PASSWORD: synthSecret("api"),
  SEED_APPROVER_PASSWORD: synthSecret("github"),
  SEED_VIEWER_PASSWORD: synthSecret("github"),
  AGENT_TOKEN_SUPPORT: `${synthSecret("api")}-s`,
  AGENT_TOKEN_BILLING: `${synthSecret("api")}-b`,
  AGENT_TOKEN_OPS: `${synthSecret("api")}-o`,
};

const TABLES = [
  "public.operators",
  "public.agent_keys",
  "public.policy_versions",
  "public.audit_events",
  "public.approvals",
  "public.tool_results",
  "fake.crm_customers",
  "fake.side_effects",
];

const SEEDED = TABLES.filter((t) => t !== "fake.side_effects");

describe.skipIf(!url)("db:setup and db:seed", () => {
  const { db, pool } = createDb(env.DATABASE_URL);
  afterAll(() => pool.end());

  async function counts(): Promise<number[]> {
    return Promise.all(
      SEEDED.map(async (t) => {
        const r = await db.execute<{ n: number }>(sql.raw(`select count(*)::int as n from ${t}`));
        return r.rows[0]?.n ?? -1;
      }),
    );
  }

  it("survives concurrent setup runs on one cluster", async () => {
    await setupDatabase(env);
    await Promise.all(Array.from({ length: 12 }, () => setupDatabase(env)));
  }, 60_000);

  it("is idempotent and creates all tables and the app role", async () => {
    await setupDatabase(env);
    await seedDatabase(env);
    const first = await counts();
    await setupDatabase(env);
    await seedDatabase(env);
    expect(await counts()).toEqual(first);
    expect(first.slice(0, 2)).toEqual([2, 3]);

    const tables = await db.execute<{ t: string }>(
      sql`select table_schema || '.' || table_name as t from information_schema.tables where table_schema in ('public', 'fake') and table_type = 'BASE TABLE'`,
    );
    expect(TABLES.filter((t) => !tables.rows.some((r) => r.t === t))).toEqual([]);
    expect(tables.rows.filter((r) => TABLES.includes(r.t))).toHaveLength(8);
    const role = await db.execute(sql`select 1 from pg_roles where rolname = 'mcpgw_app'`);
    expect(role.rows).toHaveLength(1);
  }, 30_000);
});
