import { resolve } from "node:path";
import { z } from "zod";
import {
  assertAppRole,
  createGateway,
  createUpstreams,
  loadPolicy,
  type Gateway,
} from "@mcpgw/gateway";
import { assertWritable } from "./demo";
import { createDb, DbEnvSchema, readEnv } from "@mcpgw/shared";

export const GatewayEnvSchema = DbEnvSchema.extend({
  GATEWAY_HMAC_KEY: z
    .string()
    .min(16)
    .refine((v) => !v.startsWith("change-me"), "GATEWAY_HMAC_KEY must not be the placeholder"),
  POLICY_PATH: z
    .string()
    .optional()
    .transform((v) => (v ? v : undefined)),
});

const APP_ROLE = "mcpgw_app";

const appDatabaseUrl = (ownerUrl: string, password: string): string => {
  const url = new URL(ownerUrl);
  url.username = APP_ROLE;
  url.password = password;
  return url.toString();
};

const DEFAULT_POLICY = resolve(process.cwd(), "../../packages/gateway/policies/v1.json");

export const hmacKey = (): string =>
  readEnv(GatewayEnvSchema.pick({ GATEWAY_HMAC_KEY: true })).GATEWAY_HMAC_KEY;

let cached: Promise<Gateway> | undefined;

export function getGateway(): Promise<Gateway> {
  assertWritable();
  cached ??= (async () => {
    const env = readEnv(GatewayEnvSchema);
    const { policy, sha } = loadPolicy(env.POLICY_PATH ?? DEFAULT_POLICY);
    const { db, pool } = createDb(appDatabaseUrl(env.DATABASE_URL, env.APP_DB_PASSWORD));
    await assertAppRole(pool);
    return createGateway({
      db,
      policy,
      policySha: sha,
      upstreams: createUpstreams(db),
      hmacKey: env.GATEWAY_HMAC_KEY,
    });
  })().catch((error: unknown) => {
    cached = undefined;
    throw error;
  });
  return cached;
}
