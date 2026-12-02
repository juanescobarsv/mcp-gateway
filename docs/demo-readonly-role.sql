-- Read-only role for the public demo. Run as the database owner:
--   psql "$OWNER_DATABASE_URL" -v demo_password="'<generated password>'" -f docs/demo-readonly-role.sql
-- It can SELECT the tables the dashboard shows, plus only agent_keys(id, label) and
-- operators(id, email) for the approvals join. Password and bearer key hashes are not
-- readable, and every transaction is read only.
CREATE ROLE mcpgw_demo_ro LOGIN PASSWORD :demo_password NOSUPERUSER NOCREATEDB NOCREATEROLE;
ALTER ROLE mcpgw_demo_ro SET default_transaction_read_only = on;
GRANT USAGE ON SCHEMA public TO mcpgw_demo_ro;
GRANT SELECT ON audit_events, approvals, policy_versions, tool_results TO mcpgw_demo_ro;
GRANT SELECT (id, label) ON agent_keys TO mcpgw_demo_ro;
GRANT SELECT (id, email) ON operators TO mcpgw_demo_ro;
DO $$ BEGIN EXECUTE format('GRANT CONNECT ON DATABASE %I TO mcpgw_demo_ro', current_database()); END $$;
