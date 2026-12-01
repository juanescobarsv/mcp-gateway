import { bigserial, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/** Append-only, hash-chained audit trail (see docs/architecture.md once written). */
export const auditEvents = pgTable("audit_events", {
  seq: bigserial("seq", { mode: "number" }).primaryKey(),
  at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
  kind: text("kind").notNull(),
  payload: jsonb("payload").notNull(),
  prevHash: text("prev_hash").notNull(),
  hash: text("hash").notNull(),
});
