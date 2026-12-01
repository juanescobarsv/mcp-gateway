# Decisions

## ADR-001 Stack pins (2026-12-01)

TypeScript 5.9.3 (typescript-eslint pin, per 2026-11-28 factory ADR), Next 16.4.6, Zod 4, MCP SDK 1.32.2. Market scan: registry/market/2026-12-01.md (reused 2026-11-30 base).

## ADR-002 One Postgres, no extra services (2026-12-01)

Policies, approvals and the audit chain live in Postgres; the gateway is one Node service next to the Next.js admin. No Redis or queue (PRD simplicity rule). Reuse sources: pr-review-copilot (MCP scaffolding), teamboard-saas (audit log, RBAC).

## ADR-003 Terraform omitted (2026-12-01)

terraform CLI is not installed, so no module can be validated; none is shipped or claimed.
