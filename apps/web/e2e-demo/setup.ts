import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Client } from "pg";

const root = resolve(__dirname, "../../..");
const roPassword = process.env.DEMO_RO_PASSWORD ?? "demo-ro-e2e";

const run = (cmd: string, args: string[], env: Record<string, string> = {}) =>
  execFileSync(cmd, args, { cwd: root, stdio: "inherit", env: { ...process.env, ...env } });

export default async function setup(): Promise<void> {
  run("pnpm", ["exec", "tsx", "apps/web/e2e/support/reset.mts"], { E2E_RESET_DB: "1" });
  run("pnpm", ["-w", "run", "db:setup"]);
  run("pnpm", ["-w", "run", "db:seed"]);
  run("node", ["packages/gateway/dist/bin.js", "sample"]);

  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query(
      `insert into approvals (agent_key_id, tool, args, rule_id, trace_id, expires_at)
       select id, 'billing.refund', '{"orderId":"demo-order-1"}'::jsonb, 'demo-pending', 'demo-trace', now() + interval '1 day'
       from agent_keys where label = 'billing'`,
    );
    const { rowCount } = await client.query(
      "select 1 from pg_roles where rolname = 'mcpgw_demo_ro'",
    );
    if (rowCount) await client.query("drop owned by mcpgw_demo_ro; drop role mcpgw_demo_ro;");
    const sql = readFileSync(resolve(root, "docs/demo-readonly-role.sql"), "utf8").replace(
      ":demo_password",
      `'${roPassword}'`,
    );
    await client.query(sql);
  } finally {
    await client.end();
  }
}
