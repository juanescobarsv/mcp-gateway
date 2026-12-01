import { z } from "zod";

export const DbEnvSchema = z.object({
  DATABASE_URL: z.string().min(1),
  APP_DB_PASSWORD: z.string().min(1),
});

const agentToken = z
  .string()
  .min(16)
  .refine((v) => !v.startsWith("change-me"), "agent token must not be the placeholder");

export const SeedEnvSchema = DbEnvSchema.extend({
  SEED_APPROVER_PASSWORD: z.string().min(1),
  SEED_VIEWER_PASSWORD: z.string().min(1),
  AGENT_TOKEN_SUPPORT: agentToken,
  AGENT_TOKEN_BILLING: agentToken,
  AGENT_TOKEN_OPS: agentToken,
});

export const ServeEnvSchema = DbEnvSchema.extend({
  GATEWAY_HOST: z.string().min(1).default("127.0.0.1"),
  GATEWAY_PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  GATEWAY_HMAC_KEY: z
    .string()
    .min(16)
    .refine((v) => !v.startsWith("change-me"), "GATEWAY_HMAC_KEY must not be the placeholder"),
  POLICY_PATH: z
    .string()
    .optional()
    .transform((v) => (v ? v : undefined)),
});

export const LogEnvSchema = z.object({
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export const WebEnvSchema = DbEnvSchema.pick({ DATABASE_URL: true }).extend({
  SESSION_SECRET: z
    .string()
    .min(32)
    .refine((v) => !v.startsWith("change-me"), "SESSION_SECRET must not be the placeholder"),
});

export const envKeys = (): string[] =>
  [SeedEnvSchema, ServeEnvSchema, LogEnvSchema, WebEnvSchema].flatMap((schema) =>
    Object.keys(schema.shape),
  );

export type DbEnv = z.infer<typeof DbEnvSchema>;
export type ServeEnv = z.infer<typeof ServeEnvSchema>;
export type SeedEnv = z.infer<typeof SeedEnvSchema>;

export function readEnv<T extends z.ZodType>(schema: T, source: NodeJS.ProcessEnv = process.env) {
  return schema.parse(source) as z.infer<T>;
}
