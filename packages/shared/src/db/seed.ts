import { createHash } from "node:crypto";
import { createDb } from "./client.js";
import { agentKeys, operators } from "./schema.js";
import { seedFakes } from "./fakes.js";
import { hashPassword } from "../secrets.js";
import type { SeedEnv } from "../env.js";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export async function seedDatabase(env: SeedEnv): Promise<void> {
  const { db, pool } = createDb(env.DATABASE_URL);
  try {
    const people = [
      { email: "approver@mcpgw.local", role: "approver", password: env.SEED_APPROVER_PASSWORD },
      { email: "viewer@mcpgw.local", role: "viewer", password: env.SEED_VIEWER_PASSWORD },
    ];
    for (const { password, ...person } of people) {
      const passwordHash = await hashPassword(password);
      await db
        .insert(operators)
        .values({ ...person, passwordHash })
        .onConflictDoUpdate({ target: operators.email, set: { passwordHash } });
    }
    const agents = [
      { label: "support", token: env.AGENT_TOKEN_SUPPORT },
      { label: "billing", token: env.AGENT_TOKEN_BILLING },
      { label: "ops", token: env.AGENT_TOKEN_OPS },
    ];
    for (const { label, token } of agents) {
      const tokenHash = sha256(token);
      await db
        .insert(agentKeys)
        .values({ label, role: label, tokenHash })
        .onConflictDoUpdate({ target: agentKeys.label, set: { tokenHash } });
    }
    await seedFakes(db);
  } finally {
    await pool.end();
  }
}
