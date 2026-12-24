import { eq } from "drizzle-orm";
import { schema, type Db } from "@mcpgw/shared";
import { append, type AuditRef } from "../audit/chain.js";
import type { PolicyFile } from "../policy/index.js";

const SYSTEM = { type: "operator", operatorId: "system" } as const;

export async function bootstrapPolicy(db: Db, policy: PolicyFile, sha: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .insert(schema.policyVersions)
      .values({ version: policy.version, sha, body: policy })
      .onConflictDoNothing();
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
