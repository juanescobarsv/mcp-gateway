import { createDb, readEnv, WebEnvSchema } from "@mcpgw/shared";

let cached: ReturnType<typeof createDb> | undefined;

export function getDb() {
  cached ??= createDb(readEnv(WebEnvSchema).DATABASE_URL);
  return cached.db;
}
