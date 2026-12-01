REVOKE ALL ON TABLE "audit_events" FROM "mcpgw_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE "audit_events" TO "mcpgw_app";
--> statement-breakpoint
CREATE FUNCTION "audit_events_reject"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only (% rejected)', TG_OP USING ERRCODE = '42501';
END $$;
--> statement-breakpoint
CREATE TRIGGER "audit_events_guard_row" BEFORE UPDATE OR DELETE ON "audit_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_events_reject"();
--> statement-breakpoint
CREATE TRIGGER "audit_events_guard_truncate" BEFORE TRUNCATE ON "audit_events"
  FOR EACH STATEMENT EXECUTE FUNCTION "audit_events_reject"();
