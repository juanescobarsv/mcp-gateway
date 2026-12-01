import { randomUUID } from "node:crypto";
import { ServeEnvSchema, createDb, createLogger, readEnv } from "@mcpgw/shared";
import { createGateway } from "../pipeline/gateway.js";
import { loadPolicy } from "../policy/index.js";
import { createUpstreams, ticketsUpstream } from "../upstreams/index.js";
import { DEFAULT_POLICY, appDatabaseUrl } from "../server/serve.js";
import { BenchOptionsSchema, formatBench, runBench } from "./bench.js";

export async function benchCommand(
  flags: Record<string, string | undefined>,
  env: NodeJS.ProcessEnv,
  write: (line: string) => void,
): Promise<number> {
  const options = BenchOptionsSchema.parse(
    Object.fromEntries(Object.entries(flags).filter(([, v]) => v !== undefined)),
  );
  const config = readEnv(ServeEnvSchema, env);
  const { db, pool } = createDb(appDatabaseUrl(config.DATABASE_URL, config.APP_DB_PASSWORD));
  const { policy, sha } = loadPolicy(config.POLICY_PATH ?? DEFAULT_POLICY);
  const gateway = await createGateway({
    db,
    policy,
    policySha: sha,
    upstreams: createUpstreams(db),
    hmacKey: config.GATEWAY_HMAC_KEY,
    logger: createLogger({ write: () => undefined }),
  });
  const direct = await ticketsUpstream().connect();
  try {
    const report = await runBench({ gateway, direct, db, agentKeyId: randomUUID() }, options);
    formatBench(report).forEach((line) => write(line));
    return 0;
  } finally {
    await direct.close();
    await gateway.close();
    await pool.end();
  }
}
