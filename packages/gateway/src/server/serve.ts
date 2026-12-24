import { fileURLToPath } from "node:url";
import { ServeEnvSchema, createDb, createLogger, readEnv } from "@mcpgw/shared";
import { createGateway } from "../pipeline/gateway.js";
import { loadPolicy } from "../policy/index.js";
import { createUpstreams } from "../upstreams/index.js";
import { appendAnchor, bootstrapPolicy } from "./boot.js";
import { createHttpServer } from "./http.js";

const APP_ROLE = "mcpgw_app";
export const DEFAULT_POLICY = fileURLToPath(new URL("../../policies/v1.json", import.meta.url));

export function appDatabaseUrl(ownerUrl: string, password: string): string {
  const url = new URL(ownerUrl);
  url.username = APP_ROLE;
  url.password = password;
  return url.toString();
}

export async function serve(env: NodeJS.ProcessEnv): Promise<number> {
  const config = readEnv(ServeEnvSchema, env);
  const logger = createLogger();
  const { db, pool } = createDb(appDatabaseUrl(config.DATABASE_URL, config.APP_DB_PASSWORD));

  const { policy, sha } = loadPolicy(config.POLICY_PATH ?? DEFAULT_POLICY);
  await bootstrapPolicy(db, policy, sha);
  const gateway = await createGateway({
    db,
    policy,
    policySha: sha,
    upstreams: createUpstreams(db),
    hmacKey: config.GATEWAY_HMAC_KEY,
    logger,
  });
  const server = createHttpServer({ gateway, db, policy, logger });
  await new Promise<void>((resolve) =>
    server.listen(config.GATEWAY_PORT, config.GATEWAY_HOST, resolve),
  );
  logger.info("gateway listening", { port: config.GATEWAY_PORT, policyVersion: policy.version });

  await new Promise<void>((resolve) => {
    process.once("SIGTERM", resolve);
    process.once("SIGINT", resolve);
  });
  server.close();
  server.closeAllConnections();
  logger.info("audit anchor", { ...(await appendAnchor(db)) });
  await gateway.close();
  await pool.end();
  return 0;
}
