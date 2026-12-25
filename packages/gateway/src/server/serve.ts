import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { ServeEnvSchema, createDb, createLogger, readEnv } from "@mcpgw/shared";
import { createGateway } from "../pipeline/gateway.js";
import { errorFields } from "../pipeline/pipeline.js";
import { loadPolicy } from "../policy/index.js";
import { createUpstreams } from "../upstreams/index.js";
import { APP_ROLE, appendAnchor, assertAppRole, bootstrapPolicy } from "./boot.js";
import { createHttpServer } from "./http.js";

/** Longer than one call can take: three lock waits, the upstream timeout, three tries to record. */
const DRAIN_TIMEOUT_MS = 25_000;
const RESPONSE_TIMEOUT_MS = 1000;
const SWEEP_INTERVAL_MS = 30_000;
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
  await assertAppRole(pool);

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

  const sweep = () =>
    gateway
      .sweepApprovals()
      .catch((error: unknown) => logger.error("approval sweep failed", errorFields(error)));
  void sweep();
  const sweeper = setInterval(sweep, SWEEP_INTERVAL_MS);

  await new Promise<void>((resolve) => {
    process.once("SIGTERM", resolve);
    process.once("SIGINT", resolve);
  });
  clearInterval(sweeper);
  const closed = new Promise((resolve) => server.close(resolve));
  const unfinished = await gateway.drain(DRAIN_TIMEOUT_MS);
  if (unfinished > 0) logger.error("calls still running at shutdown", { unfinished });
  await Promise.race([closed, sleep(RESPONSE_TIMEOUT_MS, undefined, { ref: false })]);
  server.closeAllConnections();
  logger.info("audit anchor", { ...(await appendAnchor(db)) });
  await gateway.close();
  await pool.end();
  return 0;
}
