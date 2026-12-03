# Publishing the public demo (owner steps)

No agent ran any of this. Review the PRs first. Done: the repository and the deployment are public (https://mcp-gateway-kappa.vercel.app/audit).

## 1. Neon: read-only role

```sh
psql "$OWNER_DATABASE_URL" -v demo_password="'$(openssl rand -hex 24)'" -f docs/demo-readonly-role.sql
```

The role reads `audit_events`, `approvals`, `policy_versions`, `tool_results`, `agent_keys(id, label)` and `operators(id, email)`. It cannot read hashes and every transaction is read only (`default_transaction_read_only = on`). Build its URL from the owner URL with the new user and password.

## 2. Vercel env (Production)

```sh
vercel env add PUBLIC_DEMO production        # value: 1
vercel env add DATABASE_URL production       # value: the mcpgw_demo_ro URL
```

`SESSION_SECRET` must stay set (the env schema requires it); the demo never signs a session. Set `GATEWAY_HMAC_KEY` to a fresh random value (the Approvals page redacts tool arguments with it; without it the page fails). Remove `APP_DB_PASSWORD`, agent tokens and any `ANTHROPIC_*` from the project; demo mode needs none of them. Redeploy.

## 3. Rate limit (hard limit)

The in-app limiter is per serverless instance. Add a Vercel Firewall rule: path starts with `/api/` , rate limit 20 requests per 60 s per IP, action deny.

## 4. Visibility

After checking the deployment shows the banner "Public demo: read-only, recorded data", Deployment Protection is now disabled for Production and the Project rules in CLAUDE.md are updated.
