import { z } from "zod";

export const DbEnvSchema = z.object({
  DATABASE_URL: z.string().min(1),
  APP_DB_PASSWORD: z.string().min(1),
});

export const SeedEnvSchema = DbEnvSchema.extend({
  SEED_APPROVER_PASSWORD: z.string().min(1),
  SEED_VIEWER_PASSWORD: z.string().min(1),
  AGENT_TOKEN_SUPPORT: z.string().min(1),
  AGENT_TOKEN_BILLING: z.string().min(1),
  AGENT_TOKEN_OPS: z.string().min(1),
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
  [SeedEnvSchema, LogEnvSchema, WebEnvSchema].flatMap((schema) => Object.keys(schema.shape));

export type DbEnv = z.infer<typeof DbEnvSchema>;
export type SeedEnv = z.infer<typeof SeedEnvSchema>;

export function readEnv<T extends z.ZodType>(schema: T, source: NodeJS.ProcessEnv = process.env) {
  return schema.parse(source) as z.infer<T>;
}
