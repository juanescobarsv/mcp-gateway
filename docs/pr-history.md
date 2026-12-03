# Pull request history

This repository was rebuilt from a cleaned copy of its Git history. The original pull request pages live in a private archive, so this file keeps the written trail: one entry per merged pull request, in order, with the stated reason for the change.

Merged pull requests: 29. Dependabot updates are left out.

## #3 feat(shared): foundation schema, contracts, seed, logging (T01) (2026-12-01)

Land the shared foundation (T01): full schema, contracts, db setup and seed, logger, CI with Postgres 18, so wave-1 tasks can run in parallel.

## #4 feat(gateway): PII redactor (T05) (2026-12-01)

Redact PII and API keys from tool output before it reaches the agent, deterministically, with per-type counts and a keyed fingerprint for the audit trail (T05).

## #5 feat(gateway): injection firewall and optional classifier (T06) (2026-12-01)

Quarantine prompt injection in tool output deterministically, with an opt-in claude-cli classifier (ADR-015).

## #6 feat(gateway): policy engine and policy tests (T03) (2026-12-01)

Goal: a pure, default-deny policy engine so the gateway enforces per-role tool rules (T03).

## #7 feat(gateway): upstream fakes and contract tests (T07) (2026-12-01)

Provide the five local upstream fakes the call pipeline (T08) will route to, pinned by contract tests (T07).

## #8 feat(gateway): audit chain, DB guard and verify (T04) (2026-12-01)

Make the audit log tamper-evident: append-only for the app role, hash-chained, verifiable by `mcpgw verify`. Also fixes the T01 carry-over where `canonicalJson` and the logger turned Date and Error into `{}`.

## #9 feat(web): operator auth, app shell, UI primitives (T02) (2026-12-01)

Give the admin app a sign-in gate and a shell that later pages (T09, T13, T15) build on.

## #10 feat(web): live calls feed and audit browser (T09) (2026-12-01)

Operators need to watch gateway calls live and inspect the audit chain (T09).

## #11 feat(gateway): call pipeline (T08) (2026-12-01)

Goal: run a tool call through policy, rate limit, approval hold, upstream, redaction and firewall with an audit trail, and fail closed when the audit log is unavailable (T08, carry-overs from T04 review).

## #12 test(gateway): PII eval suite and injection FPR (T10) (2026-12-01)

Goal: measure the PII redactor and the injection firewall with a versioned dataset and gate regressions in CI (T10, ADR-017). This PR ships what is measured. Injection recall, precision and all claude-cli numbers are UNMEASURED because the attack set was blocked: a safety classifier stopped the subagent that was...

## #13 feat(gateway): PII and injection eval suites (T10) (2026-12-01)

Goal: measure the PII redactor and the injection firewall with real, reproducible scores, and gate regressions in CI (T10). This PR replaces the runner and dataset from PR 12, which had no attack set (ADR-199).

## #14 feat(gateway): approval service (T12) (2026-12-01)

Hold risky calls for a human and run the approved call exactly once, with every decision audited (T12).

## #15 feat(gateway): MCP server and agent auth (T11) (2026-12-01)

Agents need an authenticated MCP endpoint in front of the call pipeline (T08), with approval polling and the T08 review carry-overs closed.

## #16 feat(web): redaction view (T13) (2026-12-01)

Operators need to see what the gateway redacted and quarantined without any raw PII reaching the browser or logs (T13).

## #18 feat(gateway): demo agent (T14) (2026-12-01)

Goal: a demo agent that drives the gateway through the three PRD flows, deterministic in replay mode and optional via `claude -p`.

## #19 feat(web): approval queue and policies pages (T15) (2026-12-01)

Give approvers a queue to decide risky calls with risk context, and show the active policy as a role by tool matrix (T15).

## #20 test(gateway): RBAC, tamper and latency suites (T16) (2026-12-01)

Prove the gateway's role policy, audit chain and latency claims with suites that can fail (T16).

## #23 feat(infra): docker compose and clean-checkout smoke (T17) (2026-12-01)

Run the full stack with `docker compose up` and prove a clean checkout starts and passes flow 1 (T17).

## #26 fix(gateway): bound call tool and role, rate-limit and probe tests (T08) (2026-12-01)

Close the T08 review follow-ups on current main: a caller-supplied `tool` or `role` reached the audit body unbounded, and a few guards had no failing test.

## #27 feat(web): harden 404, errors, OG, a11y gate, lighthouse (harden) (2026-12-01)

Harden the web app: designed 404 and error screens, social metadata, an accessibility gate, measured Lighthouse scores, and a recorded decision on model spend.

## #29 test(web): e2e flows 1 to 3 (T18) (2026-12-01)

Prove flows 1 to 3 (deny, approval, quarantine) end to end through the real gateway and web (plan T18). Supersedes #24 and #28, whose history held password literals that GitGuardian flags.

## #30 fix(gateway): harden tools/call errors and demo agent sandbox (T11) (2026-12-01)

Fix the two blocking findings in docs/security-review-postmerge.md: unaudited, leaky `tools/call` failures (B1) and a demo agent with built-in tools (B2).

## #33 docs: README, case study, metrics, sample seed (T19) (2026-12-01)

Goal: ship the README with measured metrics, the case study and a sample-data path for the deployed database (T19, minus the Vercel deploy, which the release step handles).

## #34 test(gateway): stop pg 57P01 teardown flake in pipeline tests (2026-12-02)

Stop the unhandled pg 57P01 that failed CI verify twice (main run 46767208462 at 4c27e5e, and a T18 run) from pipeline.test.ts teardown.

## #35 docs: record v1.0.0 deploy (release) (2026-12-02)

Record the v1.0.0 production deploy of apps/web, which sits behind Vercel Deployment Protection.

## #36 docs: add retro (retro) (2026-12-02)

Close out mcp-gateway v1.0.0 with a record of what worked, what failed and what the factory should change.

## #37 docs(readme): meet README standard (2026-12-02)

Why: bring the README to the factory standard after an independent check found six gaps. What changed - README: inline Mermaid diagram, Key decisions section (5 entries linking ADRs), demo GIF with alt text and static fallback, Reproduce column in the metrics table. - scripts/build-demo-gif.mjs and `pnpm demo:gif`:...

## #38 feat(web): public demo mode guard (PUBLIC_DEMO=1) (2026-12-02)

Make the admin UI safe to expose publicly: one switch, read-only, no secrets.

## #39 feat(web): demo egress block and demo e2e (2026-12-02)

Finish the public demo mode: no outbound calls, proven end to end.
