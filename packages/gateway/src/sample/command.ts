import { ServeEnvSchema, createDb, createLogger, readEnv } from "@mcpgw/shared";
import { createGateway } from "../pipeline/gateway.js";
import { loadPolicy } from "../policy/index.js";
import { assertAppRole, bootstrapPolicy } from "../server/boot.js";
import { DEFAULT_POLICY, appDatabaseUrl } from "../server/serve.js";
import { createUpstreams } from "../upstreams/index.js";
import { runSample } from "./sample.js";

export async function sampleCommand(
  env: NodeJS.ProcessEnv,
  write: (line: string) => void,
): Promise<number> {
  const config = readEnv(ServeEnvSchema, env);
  const { db, pool } = createDb(appDatabaseUrl(config.DATABASE_URL, config.APP_DB_PASSWORD));
  await assertAppRole(pool);
  try {
    const { policy, sha } = loadPolicy(config.POLICY_PATH ?? DEFAULT_POLICY);
    await bootstrapPolicy(db, policy, sha);
    const gateway = await createGateway({
      db,
      policy,
      policySha: sha,
      upstreams: createUpstreams(db),
      hmacKey: config.GATEWAY_HMAC_KEY,
      logger: createLogger({ write: () => undefined }),
    });
    try {
      const result = await runSample(gateway, db, write);
      write(
        result.skipped
          ? "sample: skipped"
          : `sample: calls=${result.calls} decided=${result.decided}`,
      );
      return 0;
    } finally {
      await gateway.close();
    }
  } finally {
    await pool.end();
  }
}
