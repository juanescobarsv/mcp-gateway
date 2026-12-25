# Build log

Note, 2026-12-24: commit hashes, run ids and PR numbers before 2026-12-07 belong to the original archive, not to this repository. See [pr-history.md](pr-history.md).

## 2026-12-01 Scaffold

Monorepo (apps/web, packages/gateway, packages/shared) created from prds/06-mcp-gateway.md. Typecheck, lint, test and build pass. Neon project and protected Vercel project created.

## 2026-12-01 Plan (resume 2)

Architecture, plan (19 tasks), agent brief and ADRs committed.

| Task    | Branch                  | PR                                    | Status                                                                                                                                                                                                                                                                                |
| ------- | ----------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T11-fix | fix-mcp-hardening       | 30                                    | tools/call args bounded (depth 32, 10,000 nodes, no NUL or lone surrogates in keys or values) as an audited `args.rejected` deny; handler catches all errors and returns a trace id; demo agent runs with `--tools ""`; spawnRun fails on non-zero exit; 9 mutations each fail a test |
| T18     | t18-e2e-flows           | see PR                                | one Playwright spec per flow 1-3 driving the replay agent through the real gateway and web, serial, schema reset in CI, CI e2e job; no local Postgres so CI is the runner                                                                                                             |
| T16     | t16-rbac-tamper-latency | see PR                                | RBAC suite over HTTP MCP as the app role, seeded 100-op tamper suite over 8 classes, `mcpgw bench` with CI step; DB-backed suites run in CI only (no local Postgres, the scratch install was blocked)                                                                                 |
| T01     | t01-foundation-a        | see PR                                | schema, contracts, db setup and seed, logger, CI with postgres:18                                                                                                                                                                                                                     |
| T01     | t01-foundation-a        | 3                                     | merged                                                                                                                                                                                                                                                                                |
| T04     | t04-audit-chain         | PR 8 (merged with main, review fixes) | guard migration, append with advisory lock and anchors, verifyChain, mcpgw verify, Date/Error serialization fix, TEMPORARY revoked from PUBLIC, lock_timeout in append, verify exit 3 on errors                                                                                       |
| T03     | t03-policy-engine       | see PR                                | pure decide, loadPolicy with stable sha, v1 policy and expect rows, 43 tests                                                                                                                                                                                                          |

Carry to T04: canonicalJson and logger turn Date/Error into `{}`; fix before hashing audit bodies.
| T02 | t02-foundation-b | see PR | HMAC session cookie, proxy gate, login/logout, guards, shell, UI primitives, 5 stub pages, screenshots |
| T06 | t06-injection-firewall | see PR | firewall signals, wrapper, claude-cli classifier |
| T05 | t05-pii-redactor | see PR | redact/ detectors, longest-match, HMAC fingerprint |
| T07 | t07-upstream-fakes | see PR | five in-memory MCP fakes, contracts.json, seedFakes, side effects in Postgres |
| T10 | t10-evals | 13 | 616 PII entities, 252 attack and 240 benign texts; held-out pinned by sha256; `mcpgw eval` with Wilson intervals; dev CI gate; rules without dev evidence removed after review, held-out re-run once: PII P 0.964 R 0.938, injection block 0.292 FPR 0.000; claude-cli blocked (no credit); supersedes PR 12 (ADR-199) |
| T10 | t10-eval-suites | see PR | partial, injection recall blocked: PII suite dev+held-out (599 entities, pinned sha), injection benign FPR, runner, CI evals job |
| T09 | t09-calls-audit-ui | see PR | /calls polling feed with role and effect filters, /api/calls cursor route, /audit paged browser with event detail, Verify chain action; DB-backed tests run in CI only |
| T08 | t08-call-pipeline | 11 | createGateway/handleCall, rate limit in decision txn, approvals insert, redact then firewall, audit-failure denies |
| T12 | t12-approval-service | see PR | decideApproval/approvalStatus on the gateway, executeCall extracted from the pipeline, lazy expiry, policy re-check, audit-failure keeps pending |
| T13 | t13-redaction-view | see PR | /redactions list and detail, placeholder highlighting, quarantined output withheld, counts and fingerprint from the audit event, screenshots |
| T11 | t11-mcp-server | see PR | POST /mcp stateless server, agent auth from agent_keys, gateway_approval_status, /healthz, mcpgw serve with policy.loaded and SIGTERM anchor, oversize output withheld, traceparent |
| T17 | t17-compose-smoke-4 | 23 | docker-compose.yml (db, setup, gateway, web), two Dockerfiles, Next standalone, compose-smoke.sh; Docker daemon unavailable locally, so smoke not run; task stays open until it passes in an environment with Docker |

T17 CI smoke (GitHub runner, PR 23 run 46745058519, 3 runs): startup 106s, 13s, 13s; min 13, mean 44.0, max 106, spread 93. Run 1 builds images cold; runs 2 and 3 reuse the Docker layer cache, so only run 1 measures a cold start.
| T15 | t15-approvals-policies-ui | see PR | /approvals pending queue (redacted args, rule, agent, age, 15-min quarantine count, audit link) with approve/reject server action, decided history; /policies active version, sha, role by tool matrix, versions; screenshots; DB-backed tests run in CI only |
| T14 | t14-demo-agent | see PR | mcpgw demo replay (flows 1-3, approval wait) and claude-cli (0600 temp MCP config), scripts validated by Zod |
| harden | harden-web | 24 | 404 page, route and global error boundaries, static OG image, title template and per-page titles, aria-live shown count on the feed, axe e2e (6 routes, light and dark, 0 serious or critical), Lighthouse record in docs/lighthouse.md, ADR-200 to 202 |
| flake | fix-pipeline-test-flake | see PR | test db drop waits for backends to exit before DROP DATABASE (no FORCE); slow-proxy repro test; ADR-220 |
| T19 | t19-readme-metrics | see PR | README with a metrics table citing results files, case study, held-out record in evals.md, `mcpgw sample` replay seed, metadataBase from the Vercel host, ADR-205 to 207; the Vercel deploy is left to the release step |
| release | v1.0.0-deploy | see PR | gate green on a19f00f (shared 33, web 123, gateway 335 tests; pii and injection dev evals pass); apps/web deployed to Vercel production with Deployment Protection (ssoProtection all); anonymous request redirected to Vercel login; bypass smoke: /login 200, approver login, /calls sample events, /audit chain verified (13 rows); tag v1.0.0 on a19f00f |
| demo-1 | feat/demo-guard | 38 | PUBLIC_DEMO=1: proxy guard (deny by default, 403 demo_read_only, 413 body cap, per-IP limit), synthetic viewer session, banner, read-only DB role SQL, ADR-222; reviews found missing column grants and two untested guards, fixed |
| demo-2 | feat/demo-egress | see PR | fetch stub in demo mode, source scan test, Playwright demo e2e (read flow, replay path, blocked mutation, DB role cannot write), ADR-223; suite with mode off green (web 173, e2e 13) |
| audit | fix/audit-2026-12 | see PR | `mcpgw verify --anchor-file` and a full-rewrite test (ADR-224); executed approval output over MCP (ADR-225); redaction view covers approved calls; security headers and login limit; recorded feed no longer polls; claims, counts and dead references corrected |
| audit-2 | fix/audit-2026-12-b | see PR | `mcpgw verify --anchor-file` fails on a missing file, `--create-anchor-file` creates it (ADR-224); redaction view states that undetected values can remain |
| audit-sec | fix/audit-2026-12-sec | see PR | detection on decoded and normalized text, hidden characters marked in output and approvals (ADR-227); one `auth.rejected` row per revoked key per minute (ADR-228); four eval suites re-run, results identical |
| review-4 | fix/code-review-4 | see PR | cards need an issued prefix and placeholders for JSON numbers are strings (ADR-229); calls that reached the upstream return `failed`, not `denied` (ADR-230); four eval suites re-run, results identical; `pnpm format:check` in CI |
| audit-final | fix/hardening-2026-12b | see PR | digits after a decimal point are exempt from redaction only in a bare JSON number (ADR-231); the demo limit groups IPv6 clients by /64 |
| lifecycle | fix/call-lifecycle-2026-12 | see PR | shutdown waits for running calls (ADR-232); sweep of lapsed and interrupted approvals (ADR-233); approvals need the gateway's policy and key (ADR-234); repeats share one approval, rate window read by key (ADR-235); call outcome, completion time and malformed calls in the log (ADR-236); app role checked at startup; no migration |
