# Agent brief: mcp-gateway

Goal: an MCP gateway between agents and tools that enforces per-role tool policy, holds risky calls for human approval, redacts PII, quarantines prompt injection, and writes a hash-chained audit trail. Details: `docs/architecture.md`, `docs/plan.md`, `docs/decisions.md`. Read only the sections your task needs.

## Stack

- pnpm workspace + turbo. Node >= 22.12. TypeScript 5.9.3 strict. Zod 4 at every boundary.
- `packages/shared` (`@mcpgw/shared`): contracts, Drizzle schema and migrations, env, logger, `canonicalJson`, `synthSecret`.
- `packages/gateway` (`@mcpgw/gateway`): policy, audit, redact, firewall, upstreams, pipeline, server, approvals, `mcpgw` CLI, `evals/`.
- `apps/web` (`@mcpgw/web`): Next 16.4.6 admin, Tailwind 4, Precision Console tokens (`src/app/tokens.css`, `docs/design.md`).
- MCP SDK 1.32.2, protocol 2025-11-25, stateless Streamable HTTP. Postgres 18, drizzle-orm 0.45, pg 8. Vitest 5, Playwright 1.65.

## Commands

```
pnpm install
pnpm db:setup && pnpm db:seed          # role mcpgw_app, migrations as owner, idempotent seed
pnpm typecheck && pnpm lint && pnpm test && pnpm build
pnpm test:e2e                          # Playwright, starts gateway + web
pnpm --filter @mcpgw/gateway exec mcpgw serve|verify|demo|eval|bench
docker compose up                      # full stack (from T17)
```

Test the affected package per task; run the full suite once per wave.

## Conventions

- One task, one branch `tNN-slug`, one squashed PR, title `type(scope): subject`. PR body per the operating protocol (40 lines max).
- Size cap about 400 counted lines (ADR-018). Push WIP and report before your turn limit.
- Edit only files your task owns. No new dependency without an ADR. No schema change outside T01 and T04.
- ADRs: use only your task's reserved numbers (table in `docs/plan.md`), 3 to 6 lines each. Add one entry to `docs/build-log.md` and rows to `docs/decision-log.tsv`.
- Tests prove they can fail: pair every absence check with a presence check.
- No comments that narrate code. No dead code, speculative options or one-caller wrappers.
- Next.js: read `apps/web/AGENTS.md` and `node_modules/next/dist/docs/` first. `proxy.ts`, not middleware.
- UI: tokens only, Geist Mono for numerals and ids, status = icon + label, designed empty, loading and error states, light and dark screenshots in `docs/screenshots/`.

## Hard rules

- Public repository and public demo. Never commit secrets, personal e-mail addresses or private data; the demo stays read-only (PUBLIC_DEMO). Deploy only with owner go-ahead.
- Never commit secrets. Secret-shaped test strings come from `synthSecret()` at runtime.
- Audit log: append-only, hash-chained, no raw PII or tool content, only counts, verdicts and HMAC fingerprints. The app role cannot UPDATE or DELETE it.
- Gateway is deterministic; the claude-cli classifier runs only in `mcpgw eval`, never in CI.
- Upstreams are local fakes behind the `Upstream` interface, pinned by contract tests.
- Never bypass a red check.

## Tasks

| ID  | Title                                                 | Wave | Deps               |
| --- | ----------------------------------------------------- | ---- | ------------------ |
| T01 | Foundation A: schema, contracts, CI, seed, logging    | 0    | none               |
| T02 | Foundation B: operator auth, app shell, UI primitives | 1    | T01                |
| T03 | Policy engine and policy tests                        | 1    | T01                |
| T04 | Audit chain: append, DB guard, verify                 | 1    | T01                |
| T05 | PII redactor                                          | 1    | T01                |
| T06 | Injection firewall and optional classifier            | 1    | T01                |
| T07 | Upstream fakes and contract tests                     | 1    | T01                |
| T08 | Call pipeline                                         | 2    | T03-T07            |
| T09 | Live calls feed and audit browser                     | 2    | T02, T04           |
| T10 | PII and injection eval suites                         | 2    | T05, T06           |
| T11 | MCP server, agent auth, approval status tool          | 3    | T08                |
| T12 | Approval service                                      | 3    | T08                |
| T13 | Redaction view                                        | 3    | T02, T08           |
| T14 | Demo agent (replay and claude-cli)                    | 4    | T11, T12           |
| T15 | Approval queue and policies pages                     | 4    | T02, T03, T12      |
| T16 | RBAC, tamper and latency suites                       | 4    | T04, T11, T12      |
| T17 | Docker Compose, clean-checkout smoke                  | 4    | T02, T11, T12      |
| T18 | E2E flows 1 to 3                                      | 5    | T09, T13, T14, T15 |
| T19 | README, metrics, protected deploy                     | 6    | T10, T16, T17, T18 |

Acceptance criteria per task: `docs/plan.md`.
