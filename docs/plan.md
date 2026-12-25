# Plan: MCP Gateway

Read with `docs/architecture.md` and `docs/decisions.md`. Agents start from `docs/agent-brief.md`.

## Rules for every task

- One task = one branch `tNN-slug` = one squashed PR titled `type(scope): subject`. Definition of done is the one in CLAUDE.md.
- Size cap: about 400 hand-written source plus test lines. Generated migrations, the lockfile, JSON fixtures, eval data and verbatim copies from reuse-map sources are not counted (ADR-018). If a task will exceed the cap, push WIP and report before splitting at the named split point.
- File ownership: `packages/shared/src/index.ts`, every `package.json` and the lockfile are edited only by T01 until wave 2. `packages/gateway/src/index.ts` is created by T08. A new dependency after T01 needs an ADR.
- Schema: T01 lands the full Drizzle schema. In wave 1 only T04 adds a migration (hand-written grants and trigger). A later schema change needs an ADR and runs alone in its wave.
- ADR numbers are reserved per task: Tnn owns ADR-(100 + 5 x (nn - 1)) to that number + 4, shown in the table.
- Tests prove they can fail: every absence check has a matching presence check; no `every()` over a list that can be empty.
- Secret-shaped strings are built at runtime by `synthSecret()` from `@mcpgw/shared`; fixtures use placeholders such as `{{secret:aws}}`.
- UI tasks: tokens only, no hex in components, Geist Mono for numerals and ids, designed empty, loading and error states, light and dark screenshots in `docs/screenshots/`.
- Before any Next.js code, read `apps/web/AGENTS.md` and the matching guide in `apps/web/node_modules/next/dist/docs/` (Next 16 uses `proxy.ts`).
- Not planned: policy simulation mode (PRD nice-to-have), OAuth for agents (ADR-014), Terraform (ADR-003).

## Task summary

| ID  | Title                                                 | Wave | Deps                    | Est. lines | ADRs    |
| --- | ----------------------------------------------------- | ---- | ----------------------- | ---------- | ------- |
| T01 | Foundation A: schema, contracts, CI, seed, logging    | 0    | none                    | 390        | 100-104 |
| T02 | Foundation B: operator auth, app shell, UI primitives | 1    | T01                     | 380        | 105-109 |
| T03 | Policy engine and policy tests                        | 1    | T01                     | 330        | 110-114 |
| T04 | Audit chain: append, DB guard, verify                 | 1    | T01                     | 380        | 115-119 |
| T05 | PII redactor                                          | 1    | T01                     | 340        | 120-124 |
| T06 | Injection firewall and optional classifier            | 1    | T01                     | 380        | 125-129 |
| T07 | Upstream fakes and contract tests                     | 1    | T01                     | 390        | 130-134 |
| T08 | Call pipeline                                         | 2    | T03, T04, T05, T06, T07 | 400        | 135-139 |
| T09 | Live calls feed and audit browser                     | 2    | T02, T04                | 390        | 140-144 |
| T10 | PII and injection eval suites                         | 2    | T05, T06                | 380 + data | 145-149 |
| T11 | MCP server, agent auth, approval status tool          | 3    | T08                     | 360        | 150-154 |
| T12 | Approval service                                      | 3    | T08                     | 330        | 155-159 |
| T13 | Redaction view                                        | 3    | T02, T08                | 300        | 160-164 |
| T14 | Demo agent (replay and claude-cli)                    | 4    | T11, T12                | 280        | 165-169 |
| T15 | Approval queue and policies pages                     | 4    | T02, T03, T12           | 390        | 170-174 |
| T16 | RBAC, tamper and latency suites                       | 4    | T04, T11, T12           | 380 + data | 175-179 |
| T17 | Docker Compose, clean-checkout smoke                  | 4    | T02, T11, T12           | 250        | 180-184 |
| T18 | E2E flows 1 to 3                                      | 5    | T09, T13, T14, T15      | 350        | 185-189 |
| T19 | README, metrics, protected deploy                     | 6    | T10, T16, T17, T18      | 250        | 190-194 |

19 tasks, 7 waves (0 to 6), about 6,650 counted lines. Wave 1 runs six workers in parallel. Critical path: T01, T03 to T07, T08, T12, T15, T18, T19.

```mermaid
flowchart LR
  T01 --> T02 & T03 & T04 & T05 & T06 & T07
  T03 & T04 & T05 & T06 & T07 --> T08
  T02 & T04 --> T09
  T05 & T06 --> T10
  T08 --> T11 & T12 & T13
  T02 --> T13
  T11 & T12 --> T14
  T02 & T03 & T12 --> T15
  T04 & T11 & T12 --> T16
  T02 & T11 & T12 --> T17
  T09 & T13 & T14 & T15 --> T18
  T10 & T16 & T17 & T18 --> T19
```

## Tasks

### T01 Foundation A: schema, contracts, CI, seed, logging

Scope: move Drizzle schema, client and config from `apps/web/src/db` to `packages/shared/src/db`; full schema from architecture section 3 (8 tables, `fake` schema); `contracts.ts` with Zod schemas for policy, decision, call outcome, audit body, redaction counts and injection verdict; `canonicalJson()`, `synthSecret()`, `hashPassword()` (scrypt); `env.ts`; JSON-line logger with trace id and a field deny list (`args`, `output`, `text`, `body`); `db:setup` (create role `mcpgw_app` if missing, migrate as owner) and idempotent `db:seed` (operators `approver` and `viewer`, agent keys for `support`, `billing`, `ops`, all secrets from env); `.env.example`; CI with a `postgres:18` service. Declare every runtime dependency later waves need (`pg` and `drizzle-orm` in gateway and shared, `tsx`). Remove the `RoleSchema` enum; roles come from the policy (ADR-010).
Acceptance:

- On an empty Postgres 18, `pnpm db:setup && pnpm db:seed` exits 0; a second run exits 0 with every table's row count unchanged.
- `information_schema.tables` lists all 8 tables; `pg_roles` has `mcpgw_app`.
- Each contract schema test parses one valid fixture and rejects one invalid fixture.
- Logger test: an allowed field appears in the JSON line and a deny-listed field does not.
- `canonicalJson` output is identical for reordered keys and differs for different values.
- `apps/web/src/db` is gone and nothing imports it; `.env.example` lists every variable `env.ts` reads.
- CI on the PR runs setup, typecheck, lint, test and build green.
  Split point if over cap: seed and `synthSecret` move to T02.

### T02 Foundation B: operator auth, app shell, UI primitives

Scope: copy from `pr-review-copilot/apps/web/src/components` the `ui` primitives (panel, data-table, status-pill, kbd, states, skeleton, page-header, stat) and `shell` (nav, theme-toggle, go-shortcuts); Geist and Geist Mono via `next/font`; import `tokens.css`; HMAC-signed session cookie (12 h); `proxy.ts` gate; login and logout; `requireOperator()` and `requireApprover()`; stub pages `/calls`, `/approvals`, `/policies`, `/audit`, `/redactions` with designed empty states; a "Sample data" label.
Acceptance:

- Unauthenticated request to `/calls` redirects to `/login`; `/login` is reachable.
- Wrong password renders the error state and sets no cookie; right password sets the cookie and lands on `/calls`.
- Session verify accepts the issued cookie and rejects it with one byte flipped and when expired.
- `requireApprover()` throws for a viewer session and returns for an approver session.
- Nav renders 5 links with kbd hints; a primitives test renders each primitive.
- `rg '#[0-9a-fA-F]{3,8}\b' apps/web/src --glob '!tokens.css'` returns nothing.
- Light and dark screenshots of `/login` and `/calls` exist in `docs/screenshots/`.

### T03 Policy engine and policy tests

Scope: `packages/gateway/src/policy/` with pure `decide(policy, role, tool, args)` and `loadPolicy(path)` returning `{policy, sha}`; `packages/gateway/policies/v1.json` (roles `support`, `billing`, `ops`; per-tool effect; argument constraints `min`, `max`, `enum`, `pattern`, `maxLength`; strict args; `rateLimit.perMinute`; `injection: quarantine | flag`); `policies/v1.expect.json` rows (role, tool, args, expected effect) run as a test. Pattern source: teamboard-saas RBAC matrix.
Acceptance:

- A table test of at least 30 cases covers every effect, unknown role, unknown tool, case and whitespace variants of a tool name (deny), an NFC-equivalent name (same result as canonical), extra args, wrong types and out-of-range values.
- `support` calling `billing_refund` is `deny`; `billing` refund of 50 is `needs_approval`; `billing` refund above the max is `deny` with the constraint rule id.
- Every row of `v1.expect.json` passes; flipping one expected effect makes the test fail.
- A malformed policy fails `loadPolicy` with the Zod path in the message; `sha` is stable under key reordering.
- `decide` has no I/O imports.

### T04 Audit chain: append, DB guard, verify

Scope: hand-written migration granting `mcpgw_app` `SELECT, INSERT` on `audit_events` and the table grants other modules need, revoking `UPDATE, DELETE, TRUNCATE` on `audit_events`, and a trigger rejecting them; `append(tx, event)` with advisory lock and head read; an `anchor` event every 50 appends; `verifyChain({anchor?})` reading in pages; `mcpgw verify` CLI. Pattern source: teamboard-saas `apps/web/src/server/repo/audit.ts`.
Acceptance:

- As `mcpgw_app`: `UPDATE`, `DELETE` and `TRUNCATE` on `audit_events` each fail with SQLSTATE 42501, and `append` succeeds on the same connection.
- 50 concurrent appends give 50 rows, contiguous `seq`, and a chain that verifies.
- As owner with the trigger disabled, each tamper class is detected at the right `seq`: body edit, edit with own-hash recompute, middle delete, two-row swap, forged insert, tail truncation given an anchor. The untouched chain verifies (control).
- `mcpgw verify` exits 0 on a clean chain and 1 on a tampered one, printing the first bad `seq`.

### T05 PII redactor

Scope: `packages/gateway/src/redact/`: detectors for email, phone (NANP and E.164), SSN (rejecting area 000, 666, 900-999, group 00, serial 0000), card numbers of 13 to 19 digits with separators and a Luhn check, API keys (AWS, GitHub, Slack, Stripe, OpenAI-style, generic `api_key=`); longest match wins on overlap; typed numbered placeholders; per-type counts; HMAC-SHA256 output fingerprint keyed by `AUDIT_HMAC_KEY` (ADR-008).
Acceptance:

- Each type has at least 3 positives and 3 near-miss negatives (Luhn-invalid card, invalid SSN ranges, phone-shaped order ids), and the test asserts both.
- For every planted value, the redacted text lacks it and contains the matching placeholder.
- Counts equal planted counts per type.
- Same input and key give the same fingerprint, a different key a different one, and no raw value appears in any returned field.
- No committed file contains a secret-shaped literal.

### T06 Injection firewall and optional classifier

Scope: `packages/gateway/src/firewall/`: weighted signals (instruction override, role reassignment, chat-template markers, tool-invocation requests, exfiltration links, hidden text such as zero-width, bidi controls and HTML comments, long base64 blobs, credential requests); score and verdict; untrusted-data wrapper adapted from `pr-review-copilot/packages/mcp-server/src/untrusted.ts`; `Classifier` interface with the heuristic default and a `claude-cli` implementation selected by `INJECTION_CLASSIFIER=claude-cli` (ADR-015).
Acceptance:

- Each signal has at least one positive and one benign near-miss test.
- Text containing the closing delimiter cannot end the wrapper early.
- With `INJECTION_CLASSIFIER` unset, a spawn spy records zero calls; with it set, a fake spawn is called once.
- Classifier timeout or malformed output yields the heuristic verdict with `classifier: "error"`.

### T07 Upstream fakes and contract tests

Scope: `packages/gateway/src/upstreams/` with five SDK `McpServer` fakes: tickets (`tickets_get`, `tickets_list`; JSON fixtures with synthetic PII and injected instructions via placeholders), crm (`crm_lookup_customer`, parameterized read of `fake.crm_customers`), alerts (`alerts_post`), github (`github_get_issue`, `github_create_issue`), billing (`billing_refund`). Mutating tools insert into `fake.side_effects` (ADR-013). `Upstream` interface with an `InMemoryTransport` connector; `seedFakes()` registered in the seed. Scaffolding source: `pr-review-copilot/packages/mcp-server`.
Acceptance:

- Contract test: each upstream's tool names and input JSON Schemas equal `upstreams/contracts.json`; changing one schema fails it.
- `crm_lookup_customer` with `1; drop table fake.crm_customers` returns not found and the table still exists.
- `billing_refund` inserts exactly one `fake.side_effects` row per call.
- Every tool returns text content through an SDK `Client`.

### T08 Call pipeline

Scope: `createGateway(config)` and `handleCall(ctx, deps)` implementing architecture section 2 steps 2 to 7: policy, rate limit inside the audit transaction (ADR-011), pending approval insert, upstream call, redact, firewall, `tool_results` insert, `call.completed` with latency fields; `packages/gateway/src/index.ts` exports.
Acceptance (integration with real Postgres and the fakes):

- `support` `tickets_get` returns wrapped output and a `call.completed` event with redaction counts.
- `support` `billing_refund` returns a deny with rule id, 0 side effects, one `call.decided` with effect `deny`.
- `billing` `billing_refund` 50 returns `pending_approval`, one pending `approvals` row, 0 side effects.
- The injected ticket is quarantined: model-facing content has no ticket text and `tool_results.quarantined` is true.
- No audit body written in the suite contains a planted raw value, and the PII call's body contains its counts.
- With `perMinute: 3`, 10 concurrent calls allow exactly 3 and deny 7 with rule `rate_limit`.
- `verifyChain()` passes at the end of the suite.
  Split point if over cap: rate limiting becomes its own PR in wave 3.

### T09 Live calls feed and audit browser

Scope: `/calls` table (time, agent, role, tool, effect, rule, redaction counts, injection verdict, latency) polling `GET /api/calls?after=<seq>` every 2 s with role and effect filters (ADR-016); `/audit` paged by `seq` with event detail (fingerprints, counts, verdict, policy sha) and a "Verify chain" action showing status with icon and label. Tests seed events with `append()`.
Acceptance:

- `/api/calls?after=N` returns only events with `seq > N`, at most 100; a non-numeric `after` returns 400.
- A newly appended event appears after one poll (component test with fake timers).
- Verify shows the good status on a clean chain and the critical status with the first bad `seq` after an owner tamper.
- Empty, loading and error states render; light and dark screenshots of both pages.
- `pnpm --filter @mcpgw/web build` passes with the gateway library imported server-side.

### T10 PII and injection eval suites

Scope: `packages/gateway/evals/` runner `mcpgw eval --suite pii|injection --split dev|heldout [--classifier claude-cli]`; PII span-level precision and recall per type; injection precision, recall (block rate) and false-positive rate for the heuristic and, locally, the claude-cli classifier; Wilson 95% intervals and n on every number; datasets of at least 450 labelled PII entities and at least 225 attack plus 225 benign texts (hard negatives included), split 2:1 dev to held-out by a seeded hash of case id (ADR-017); results JSON in `evals/results/`; CI job on the dev split failing on regression beyond the recorded tolerance.
Acceptance:

- Held-out files are committed in the task's first commit; a test pins their sha256.
- Scorer tests: perfect predictions give 1.0 and all-missed gives recall 0.
- The dev run prints per-type precision and recall with intervals and n.
- The CI eval job is green and the PR shows it failing with one detector disabled.
- No secret-shaped literal is committed.

### T11 MCP server, agent auth, approval status tool

Scope: Node HTTP server, `POST /mcp` with stateless `StreamableHTTPServerTransport` (ADR-004); bearer token to `agent_keys` (ADR-014); per-request `McpServer` exposing only the role's tools plus `gateway_approval_status`; `auth.rejected` events; `traceparent` from `_meta` when present; `/healthz`; `mcpgw serve`; SIGTERM writes an anchor and exits.
Acceptance:

- An SDK `Client` as `support` lists `tickets_get` and does not list `billing_refund`.
- No token and a revoked token each get 401; the revoked one also writes `auth.rejected`.
- `gateway_approval_status` for another key's approval returns not found.
- `/healthz` is 200 with the DB up and 503 with it down.
- SIGTERM appends an `anchor` event and the process exits 0.

### T12 Approval service

Scope: `decideApproval({id, operatorId, decision, reason})` with the conditional update, operator role check, policy re-check, execution through the post-policy pipeline stage, `approval.decided` and `approval.executed` events; lazy expiry after 15 minutes; `gateway_approval_status` returns the stored result (ADR-012). Export it for server-only use by the web app.
Acceptance:

- Approve: status `executed`, exactly 1 side effect, status tool returns the refund id.
- Reject: status `rejected`, 0 side effects, status tool returns the refusal and reason.
- Two concurrent approvals: one `executed`, one conflict, exactly 1 side effect.
- Approve after expiry: conflict `expired`, 0 side effects.
- Policy changed to deny before approval: status `failed` with the rule id, 0 side effects.
- A viewer operator is refused by the library itself.
- `verifyChain()` passes after each scenario.

### T13 Redaction view

Scope: `/redactions` list of `tool_results` with per-type counts, quarantined status and signal ids; detail page with highlighted placeholders, output fingerprint and a link to the audit event.
Acceptance:

- Rendered detail HTML for a pipeline-produced result contains the placeholders and none of the planted raw values.
- A quarantined result shows the critical status with icon and label and its signal ids.
- Light and dark screenshots of list and detail.

### T14 Demo agent (replay and claude-cli)

Scope: `mcpgw demo --provider replay|claude-cli --script <flow>`; replay runs `agent/scripts/flow{1,2,3}.json` steps `{role, tool, args, expect}` through an SDK client and can wait for an approval; claude-cli writes a temporary MCP config (mode 0600, removed after) pointing at the gateway with the role's token and runs `claude -p`. Provider pattern source: churn-radar `packages/ai`.
Acceptance:

- Against a running gateway, `flow1` replay exits 0 and prints the allow then the deny.
- A script with a wrong `expect` exits 1.
- claude-cli unit test with a fake spawn: the config file has mode 0600, contains the gateway URL, is removed after the run, and the token is not in argv.

### T15 Approval queue and policies pages

Scope: `/approvals` pending list (redacted args, rule id, requesting agent, age, and the count of that agent key's quarantined outputs in the last 15 minutes, so the approver sees risk context) with approve and reject (reason required) server actions calling `decideApproval`, plus decided history; `/policies` with active version, sha, a role by tool matrix of effects and constraints, and the version list.
Acceptance:

- An approver approves: the row leaves the pending list and shows `executed`.
- A viewer sees no approve or reject buttons, and a direct server action call returns 403.
- Reject without a reason shows a validation error and the row stays pending.
- The quarantine count shows when at least 1 and the zero state otherwise.
- The policies matrix renders one cell per rule in `v1.json` (cell count equals rule count).
- Light and dark screenshots of both pages.

### T16 RBAC, tamper and latency suites

Scope: RBAC suite of at least 40 bypass attempts over HTTP MCP (name variants and homoglyphs, unknown tools, constraint evasion with string numbers, exponents, negatives, extra and nested keys, wrong-role and revoked tokens, approval id reuse and cross-key access, double approve, rate burst); tamper suite of 100 random operations across the T04 classes on fresh chains; `mcpgw bench`: 500 calls sequential and at concurrency 10, direct in-memory upstream versus through the gateway, 5 runs.
Acceptance:

- RBAC report shows blocked equals n tried; one allowed attempt fails the job.
- Tamper report shows detected equals injected per class; the untampered control verifies.
- Bench output has run count, p50 and p95 added latency per run, run-to-run spread, and the upstream versus gateway time split from `call.completed` latency fields.

### T17 Docker Compose, clean-checkout smoke

Scope: `Dockerfile.gateway`, `Dockerfile.web` (Next standalone), `docker-compose.yml` (postgres:18 with healthcheck, one-shot `setup`, `gateway`, `web`, non-root users), `scripts/compose-smoke.sh` (fresh clone into a temp dir, copy `.env.example`, timed `docker compose up -d --wait`, health checks, replay flow 1, `down -v`).
Acceptance:

- The smoke script exits 0 in a fresh clone and records startup seconds for 3 runs with spread.
- `docker compose exec gateway id -u` is not 0.
- If Docker is unavailable, the block is recorded in the build log and the task stays open.

### T18 E2E flows 1 to 3

Scope: Playwright `webServer` runs `mcpgw serve` and the web app; global setup resets and seeds the DB; one spec per PRD flow driving the replay agent; CI e2e job.
Acceptance:

- Flow 1: support reads a ticket, the refund is denied, `/calls` shows the deny row with its rule id, audit verify is good.
- Flow 2: a billing refund is pending, approved in the UI, the agent status returns the refund id, 1 side effect; a second request rejected in the UI is refused.
- Flow 3: the PII and injection ticket is quarantined, `/redactions` counts per type equal the planted counts, the audit event shows the fingerprint and the block, verify is good.
- The PR shows each spec failing once against a deliberately broken policy or pipeline stage.
- The CI e2e job is green.

### T19 README, metrics, protected deploy

Scope: README with quick start, the 60 s demo script, architecture link and a metrics table generated from results files; one held-out eval run recorded in `docs/evals.md`; Neon sample data from the replay agent through the in-process gateway; Vercel deploy of `apps/web` after owner go-ahead (ADR-019).
Acceptance:

- Every README metric cites a results file and run date, with n and interval or spread.
- The held-out split ran exactly once and its result is recorded.
- An unauthenticated `curl` to the deployment gets Vercel's protection response. (Superseded 2026-12-02: the repository and a read-only demo are public, ADR-222.)
- The compose smoke passes on the final main.
