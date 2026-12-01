import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { schema, type Db, type Logger } from "@mcpgw/shared";
import { append } from "../audit/chain.js";

export interface AgentIdentity {
  keyId: string;
  role: string;
}

const BEARER = /^Bearer\s+(\S+)$/i;

export async function authenticate(
  db: Db,
  header: string | undefined,
  logger: Logger,
): Promise<AgentIdentity | null> {
  const token = header ? BEARER.exec(header)?.[1] : undefined;
  if (!token) return null;
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const [key] = await db
    .select()
    .from(schema.agentKeys)
    .where(eq(schema.agentKeys.tokenHash, tokenHash));
  if (!key) return null;
  if (key.revokedAt) {
    try {
      await db.transaction((tx) =>
        append(tx, {
          v: 1,
          kind: "auth.rejected",
          at: new Date().toISOString(),
          actor: { type: "agent", keyId: key.id, role: key.role },
        }),
      );
    } catch (error) {
      logger.error("auth.rejected append failed", {
        error: error instanceof Error ? error.name : "unknown",
      });
    }
    return null;
  }
  return { keyId: key.id, role: key.role };
}
