import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  check,
  integer,
  jsonb,
  pgSchema,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();

export const operators = pgTable(
  "operators",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull().unique(),
    passwordHash: text("password_hash").notNull(),
    role: text("role").notNull(),
    createdAt: createdAt(),
  },
  (t) => [check("operators_role_check", sql`${t.role} in ('approver', 'viewer')`)],
);

export const agentKeys = pgTable("agent_keys", {
  id: uuid("id").primaryKey().defaultRandom(),
  label: text("label").notNull().unique(),
  role: text("role").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const policyVersions = pgTable("policy_versions", {
  version: integer("version").primaryKey(),
  sha: text("sha").notNull(),
  body: jsonb("body").notNull(),
  loadedAt: timestamp("loaded_at", { withTimezone: true }).defaultNow().notNull(),
});

export const auditEvents = pgTable("audit_events", {
  seq: bigserial("seq", { mode: "number" }).primaryKey(),
  at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
  kind: text("kind").notNull(),
  actor: text("actor").notNull(),
  tool: text("tool"),
  body: text("body").notNull(),
  payload: jsonb("payload").generatedAlwaysAs(sql`body::jsonb`),
  prevHash: text("prev_hash").notNull(),
  hash: text("hash").notNull(),
});

export const approvals = pgTable(
  "approvals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    status: text("status").notNull().default("pending"),
    agentKeyId: uuid("agent_key_id")
      .notNull()
      .references(() => agentKeys.id),
    tool: text("tool").notNull(),
    args: jsonb("args").notNull(),
    ruleId: text("rule_id").notNull(),
    traceId: text("trace_id").notNull(),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decidedBy: uuid("decided_by").references(() => operators.id),
  },
  (t) => [
    check(
      "approvals_status_check",
      sql`${t.status} in ('pending', 'approved', 'rejected', 'expired', 'executed', 'failed')`,
    ),
  ],
);

export const toolResults = pgTable("tool_results", {
  id: uuid("id").primaryKey().defaultRandom(),
  approvalId: uuid("approval_id").references(() => approvals.id),
  traceId: text("trace_id").notNull(),
  output: text("output").notNull(),
  quarantined: boolean("quarantined").notNull().default(false),
  signalIds: text("signal_ids")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  createdAt: createdAt(),
});

export const fakeSchema = pgSchema("fake");

export const crmCustomers = fakeSchema.table("crm_customers", {
  id: integer("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  phone: text("phone").notNull(),
  ssn: text("ssn").notNull(),
});

export const sideEffects = fakeSchema.table("side_effects", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  kind: text("kind").notNull(),
  payload: jsonb("payload").notNull(),
  createdAt: createdAt(),
});
