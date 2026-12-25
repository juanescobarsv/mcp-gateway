import { eq, sql } from "drizzle-orm";
import { schema, type Db, type createDb } from "@mcpgw/shared";
import { append, type AuditRef } from "../audit/chain.js";
import type { PolicyFile } from "../policy/index.js";

const SYSTEM = { type: "operator", operatorId: "system" } as const;

export const APP_ROLE = "mcpgw_app";

/** A connection string can carry its own user, which would bypass the append-only grants. */
export async function assertAppRole(pool: ReturnType<typeof createDb>["pool"]): Promise<void> {
  const { rows } = await pool.query<{ role: string }>("select current_user as role");
  if (rows[0]?.role === APP_ROLE) return;
  await pool.end();
  throw new Error(`the gateway must connect as ${APP_ROLE}`);
}

/** `loaded_at` is the last start with this version, so the newest one is the policy in force. */
export async function bootstrapPolicy(db: Db, policy: PolicyFile, sha: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .insert(schema.policyVersions)
      .values({ version: policy.version, sha, body: policy })
      .onConflictDoUpdate({
        target: schema.policyVersions.version,
        set: { loadedAt: sql`now()` },
        setWhere: eq(schema.policyVersions.sha, sha),
      });
    const [row] = await tx
      .select()
      .from(schema.policyVersions)
      .where(eq(schema.policyVersions.version, policy.version));
    if (row?.sha !== sha) {
      throw new Error(`policy version ${policy.version} is recorded with a different sha`);
    }
    await append(tx, {
      v: 1,
      kind: "policy.loaded",
      at: new Date().toISOString(),
      actor: SYSTEM,
      policy: { version: policy.version, sha },
    });
  });
}

export async function appendAnchor(db: Db): Promise<AuditRef> {
  return db.transaction((tx) =>
    append(tx, { v: 1, kind: "anchor", at: new Date().toISOString(), actor: SYSTEM }),
  );
}
