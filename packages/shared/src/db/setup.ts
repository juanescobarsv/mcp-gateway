import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb } from "./client.js";
import type { DbEnv } from "../env.js";

export const APP_ROLE = "mcpgw_app";
const MIGRATIONS = fileURLToPath(new URL("../../drizzle", import.meta.url));

const quoteLiteral = (value: string) => `'${value.replaceAll("'", "''")}'`;

const CREATE_ROLE = `
  DO $$ BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${APP_ROLE}') THEN
      CREATE ROLE ${APP_ROLE} LOGIN;
    END IF;
  END $$`;

const GRANTS = `
  DO $$ DECLARE t record; BEGIN
    EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC', current_database());
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO ${APP_ROLE}', current_database());
    GRANT USAGE ON SCHEMA public, fake TO ${APP_ROLE};
    GRANT USAGE ON ALL SEQUENCES IN SCHEMA public, fake TO ${APP_ROLE};
    FOR t IN SELECT schemaname, tablename FROM pg_tables
      WHERE schemaname IN ('public', 'fake') AND tablename <> 'audit_events'
    LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I.%I TO ${APP_ROLE}', t.schemaname, t.tablename);
    END LOOP;
  END $$`;

async function retryCatalogRace(run: () => Promise<unknown>): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await run();
      return;
    } catch (error) {
      const raced = error instanceof Error && /tuple concurrently updated/.test(error.message);
      if (!raced || attempt === 30) throw error;
      await new Promise((resolve) => setTimeout(resolve, 25 + Math.random() * 100));
    }
  }
}

export async function setupDatabase(env: DbEnv): Promise<void> {
  const { db, pool } = createDb(env.DATABASE_URL);
  try {
    await retryCatalogRace(() => pool.query(CREATE_ROLE));
    await retryCatalogRace(() =>
      pool.query(`ALTER ROLE ${APP_ROLE} PASSWORD ${quoteLiteral(env.APP_DB_PASSWORD)}`),
    );
    await migrate(db, { migrationsFolder: MIGRATIONS });
    await retryCatalogRace(() => pool.query(GRANTS));
  } finally {
    await pool.end();
  }
}
