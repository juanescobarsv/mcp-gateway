import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import pg from "pg";
import { createDb, synthSecret } from "@mcpgw/shared";

const withDatabase = (url: string, database: string, role?: string) => {
  const u = new URL(url);
  u.pathname = `/${database}`;
  if (role) u.searchParams.set("options", `-c role=${role}`);
  return u.toString();
};

export const dbAvailable = Boolean(process.env.DATABASE_URL);

export interface TestDb {
  name: string;
  ownerUrl: string;
  owner: ReturnType<typeof createDb>;
  app: ReturnType<typeof createDb>;
  reset(): Promise<void>;
  drop(): Promise<void>;
}

export async function createTestDb(): Promise<TestDb> {
  const adminUrl = process.env.DATABASE_URL ?? "";
  const appPassword = synthSecret("api");
  const name = `mcpgw_test_${randomBytes(6).toString("hex")}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const ownerUrl = withDatabase(adminUrl, name);
  execFileSync("pnpm", ["--filter", "@mcpgw/shared", "db:setup"], {
    env: { ...process.env, DATABASE_URL: ownerUrl, APP_DB_PASSWORD: appPassword },
    stdio: "pipe",
  });
  const owner = createDb(ownerUrl);
  const app = createDb(withDatabase(adminUrl, name, "mcpgw_app"));
  return {
    name,
    ownerUrl,
    owner,
    app,
    async reset() {
      await owner.pool.query(
        "ALTER TABLE audit_events DISABLE TRIGGER USER; TRUNCATE audit_events; ALTER TABLE audit_events ENABLE TRIGGER USER",
      );
    },
    async drop() {
      await app.pool.end();
      await owner.pool.end();
      const cleanup = new pg.Client({ connectionString: adminUrl });
      await cleanup.connect();
      await cleanup.query(`DROP DATABASE ${name} WITH (FORCE)`);
      await cleanup.end();
    },
  };
}
