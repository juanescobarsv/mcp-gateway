# Project rules (copied from the portfolio factory)

Follow the factory rules: TypeScript strict, pnpm, Zod at boundaries, tests with every change, conventional commits, one PR per task (squash).
PRIVACY: this repo is PRIVATE and must stay private. Never run `gh repo edit --visibility public`, never publish anything externally. The Vercel project keeps Deployment Protection ON for all deployments. Never commit secrets; use `.env` (gitignored) and `.env.example`. Build secret-shaped test strings at runtime; a committed literal makes GitGuardian flag the PR.
Definition of done: typecheck, lint, tests, build, e2e on touched flows, evals not regressed, reviewers approved, docs updated, build-log entry.
Log every phase to docs/build-log.md; record decisions in docs/decisions.md (ADR, 3-6 lines).

## Operating protocol (always on)

@docs/operating-protocol.md
Token efficiency: keep reports short (at most 15 lines), delegate heavy reading to subagents, test the affected scope per task and the full suite once per wave, do not re-plan on resume (rebuild state from the branch ledger and docs/decision-log.tsv).

## Lessons from teamboard-saas (retro)

- Add `docs/build-log.md merge=union` and `docs/decisions.md merge=union` to `.gitattributes`; reserve ADR numbers per task to avoid clashes.
- Implementers push WIP and send a report before their turn limit.
- Reviewers must show every new test can fail (no `every()` on possibly-empty lists, no absence-only checks without a matching presence check).
- Tenant-filter regression tests run as the owner role so RLS cannot mask a missing `organization_id` filter.
- Never bypass a red check; fix or stabilise the gate and record an ADR.

## PRD-specific (mcp-gateway)

- Gateway is deterministic wherever possible; any model classifier is optional (claude-cli provider) and measured.
- Audit log is append-only with hash chaining; the app DB role must not UPDATE or DELETE it. Never log raw PII values, only counts and hashes.
- Upstream tools are local fakes behind interfaces, pinned by contract tests. No Terraform unless `terraform validate` can run.
- Package scope: @mcpgw/*. Packages: gateway, shared; web in apps/web.
