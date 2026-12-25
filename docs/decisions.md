# Decisions

## ADR-001 Stack pins (2026-12-01)

TypeScript 5.9.3 (typescript-eslint pin, per 2026-11-28 factory ADR), Next 16.4.6, Zod 4, MCP SDK 1.32.2.

## ADR-002 One Postgres, no extra services (2026-12-01)

Policies, approvals and the audit chain live in Postgres; the gateway is one Node service next to the Next.js admin. No Redis or queue (PRD simplicity rule). Reuse sources: pr-review-copilot (MCP scaffolding), teamboard-saas (audit log, RBAC).

## ADR-003 Terraform omitted (2026-12-01)

terraform CLI is not installed, so no module can be validated; none is shipped or claimed.

## ADR-004 MCP protocol revision 2025-11-25 (2026-12-01)

The installed SDK 1.32.2 sets `LATEST_PROTOCOL_VERSION = '2025-11-25'` (sdk/dist/esm/types.js:2); it does not implement 2026-07-28.
The gateway targets 2025-11-25 with stateless Streamable HTTP (no session ids). Header routing (Mcp-Method), `input_required` and `cacheScope` from 2026-07-28 are not used.
Revisit when the SDK ships 2026-07-28; per-role tools/list must then emit `cacheScope: "private"`.

## ADR-005 Gateway core is a library (2026-12-01)

`@mcpgw/gateway` exports `createGateway`, `decideApproval` and `verifyChain`, plus a Node HTTP entry and the `mcpgw` CLI.
The web app imports the library server-side for approval decisions and chain verification, so both processes run one code path.
Upstream fakes run in-process over the SDK `InMemoryTransport` behind an `Upstream` interface; a real server can replace one by swapping the connector. No extra containers.

## ADR-006 Schema and migrations in packages/shared (2026-12-01)

Gateway and web both need the schema, so `apps/web/src/db` moves to `packages/shared/src/db` with its drizzle config.
T01 lands the full schema so parallel tasks never generate migrations at the same time; in wave 1 only T04 adds a hand-written migration.

## ADR-007 Audit chain storage and DB guard (2026-12-01)

Each row stores the canonical JSON body as text; `hash = sha256(prev_hash || body)`; a jsonb column generated from the body serves queries. Hashing text avoids jsonb round-trip drift.
Appends from any process are serialized with `pg_advisory_xact_lock` and read the head under the lock.
Services connect as `mcpgw_app` with `SELECT, INSERT` only on `audit_events`; a trigger also rejects UPDATE, DELETE and TRUNCATE. Migrations run as the owner.

## ADR-008 The audit log holds no content (2026-12-01)

An append-only log cannot remove a value that redaction missed, so audit bodies hold only counts, verdicts, rule ids and fingerprints.
Fingerprints are HMAC-SHA256 with `AUDIT_HMAC_KEY` so short outputs (an SSN alone) cannot be reversed by dictionary.
Redacted outputs go to `tool_results`, a purgeable table outside the chain.

Updated 2026-12-24: the variable is named `GATEWAY_HMAC_KEY`.

## ADR-009 Tail truncation needs an anchor (2026-12-01)

A hash chain alone cannot detect deletion of its newest rows. The gateway appends an anchor row every 50 events and on shutdown, and `verify --anchor` checks a `seq:hash` kept elsewhere. (Corrected 2026-12-24: only the shutdown anchor is logged; see ADR-224.)
The "100 percent of injected tampering" metric is reported per class: edit, edit with recompute, delete, swap, forged insert, tail truncation with anchor.

## ADR-010 Policies are versioned JSON files (2026-12-01)

`packages/gateway/policies/vN.json`, Zod-validated, default deny, with `vN.expect.json` expectation tables run in CI. JSON avoids a YAML dependency.
The gateway records version and sha256 in `policy_versions` on boot and in every call event. The dashboard is read-only.
Roles are declared by the policy, which replaces the scaffold's `RoleSchema` enum.

## ADR-011 Rate limits counted in Postgres (2026-12-01)

Per role and tool, the limiter counts allowed `call.decided` events in the window and appends the new one in the same transaction under a per-(role, tool) advisory lock.
No in-memory counters, so the gateway and web processes agree and a restart does not reset limits. Cost is one indexed count per call, measured in the latency bench.

Corrected 2026-12-24: the count is not indexed. `audit_events` has only its primary key, so the count reads the table and its cost grows with the log. The latency bench does not cover a large log.

Updated 2026-12-25: the count reads only the recent rows (ADR-235).

## ADR-012 Approval flow (2026-12-01)

A `needs_approval` call returns `pending_approval` with an id; the agent polls the built-in `gateway_approval_status` tool. The 2026-07-28 `input_required` pattern is out of reach (ADR-004).
Decisions use `UPDATE ... WHERE status = 'pending' RETURNING`, so one actor wins. Execution re-checks the current policy, then runs the post-policy pipeline stage in the deciding process.
Pending approvals expire after 15 minutes. The queue shows the agent's recent quarantine count so approvers do not rubber-stamp blind.

## ADR-013 Fake mutable state lives in Postgres (2026-12-01)

Refunds, alerts and created issues insert into `fake.side_effects`; CRM rows live in `fake.crm_customers`. Gateway and web both execute tools, so in-memory state would diverge.
Read-only fixtures (tickets, issues) stay JSON. Secret-shaped fixture values are placeholders expanded by `synthSecret()` at runtime.

## ADR-014 Authentication without an external IdP (2026-12-01)

Operators: `operators` table, scrypt hashes via node:crypto, HMAC-signed session cookie, Next 16 `proxy.ts`, roles `approver` and `viewer`; approval authorization is enforced in the library too.
Agents: bearer token per agent key, sha256 stored, mapped to a policy role.
OAuth resource-server metadata is deferred: no IdP exists in this private, offline setup.

## ADR-015 Injection firewall is deterministic by default (2026-12-01)

Weighted heuristic signals produce a score; at or above the threshold the output is quarantined and the model gets a notice and id only, otherwise it is wrapped as untrusted data.
The claude-cli classifier is available to `mcpgw eval` only; `serve` does not wire it (corrected 2026-12-24, ADR-200). It never runs in CI or the deployment, and falls back to the heuristic verdict on error.
Both are measured on the same labelled set.

## ADR-016 Observability and live feed (2026-12-01)

JSON-line logger with no dependency, a trace id per call (from `traceparent` in `_meta` when present), latency fields (total, upstream) in `call.completed`.
No OpenTelemetry collector (no extra infra). The live feed polls `/api/calls?after=seq` every 2 s instead of SSE.

## ADR-017 Eval layout and held-out discipline (2026-12-01)

Suites live in `packages/gateway/evals`; no new package. Splits are fixed by a seeded hash of case id, 2:1 dev to held-out.
Held-out files are committed first and pinned by sha256; they are not used for tuning and run once for the README.
Every rate reports n and a Wilson 95% interval. CI gates the dev split only.

## ADR-018 Task sizing (2026-12-01)

The brief asked for a single foundation task, but foundation as specified measures about 650 lines, so it is split into T01 (data, CI, seed, logging) and T02 (auth, shell, primitives); the 400-line cap holds.
Verbatim copies from reuse-map sources, generated migrations, fixtures and eval data are listed in PRs but not counted.

## ADR-019 Deployment and environment assumptions (2026-12-01)

(Superseded 2026-12-02 by the public read-only demo, ADR-222.) Vercel hosts `apps/web` only, with Deployment Protection on. Its Neon data comes from the replay agent run through the in-process gateway and is labelled sample data. The gateway service runs in Docker Compose.
The deploy step waits for owner go-ahead (operating protocol). Assumed: Docker and the claude CLI exist locally; if either is missing the dependent task records a block.

## ADR-100 App role grants (2026-12-01)

`db:setup` creates `mcpgw_app`, sets its password from `APP_DB_PASSWORD` and grants DML on every table except `audit_events`. T04 adds the audit grants and the append-only trigger in a hand-written migration.
Migrations run as the connecting owner role; the setup script is idempotent.

## ADR-101 Env is split by use (2026-12-01)

`env.ts` exports one Zod schema per consumer (`DbEnvSchema`, `SeedEnvSchema`, `LogEnvSchema`) instead of one global schema, so the web build and unit tests do not need seed secrets. A test checks that `.env.example` lists every key.
Later tasks add their own schemas and example lines.

## ADR-102 Seed secrets come from env (2026-12-01)

Operator passwords and agent tokens are read from env and stored as scrypt or sha256 hashes. Re-seeding with a changed value rotates the hash and leaves row counts unchanged.
Fixtures never hold secret-shaped literals; `synthSecret()` builds them at runtime.

## ADR-115 Audit seq is assigned under the lock (2026-12-01)

`append` reads the head under `pg_advisory_xact_lock` and writes `seq = head + 1` explicitly. A bigserial would leave gaps after a rolled-back transaction and make "missing row" ambiguous. The head read needs a fresh snapshot after the lock, so `append` assumes READ COMMITTED; REPEATABLE READ fails loudly on the seq primary key. `append` sets `lock_timeout` 2s so a stuck lock holder cannot stall callers.

## ADR-116 Anchor rows precede the next append (2026-12-01)

After every 50 events the next `append` first writes an `anchor` row (actor `operator:system`), then its own event, and returns the anchor `{seq, hash}`. Fifty appends give fifty rows. `verify --anchor <seq>:<hash>` takes the value from the log or an operator copy, since a stored anchor row can be truncated with the tail.

## ADR-117 verify reports the first failing seq (2026-12-01)

Checks per row, in order: contiguous seq, `prev_hash` link, `hash = sha256(prev_hash || body)`, body parses and is canonical, `kind`, `actor` and `tool` columns match the body. A recomputed edit is found at the next row, a delete at the missing seq, a swap at the first swapped seq, tail truncation at `head + 1`. An edit of the newest row with a recomputed hash needs an anchor.

## ADR-118 Date and Error serialize explicitly (2026-12-01)

`canonicalJson` writes a Date as its ISO string and an Error as `{name, message}`; the logger does the same. Both used to emit `{}`, which would hash two different audit bodies identically.

## ADR-105 Session cookie is a stateless HMAC token (2026-12-01)

The cookie holds `{sub, email, role, exp}` signed with HMAC-SHA256 under `SESSION_SECRET` (min 32 chars), 12 h lifetime, HttpOnly, SameSite=Lax, Secure in production. Verification uses `timingSafeEqual` and a Zod parse. No server session table; logout deletes the cookie. Revocation before expiry needs a secret rotation.

## ADR-106 Proxy is the page gate, guards protect actions (2026-12-01)

`proxy.ts` redirects any request without a valid session to `/login`, excluding `/login` and Next static assets. It fails closed if `SESSION_SECRET` is unset. The stub pages rely on the proxy alone. `requireOperator()` and `requireApprover()` are for Server Actions and pages that read operator data or mutate state (T12, T15); a viewer calling `requireApprover()` gets a `ForbiddenError`. A matcher test pins the exclusions (case-sensitive, escaped dot).

## ADR-107 UI primitives copied, trimmed to what the shell uses (2026-12-01)

Primitives and shell are copied from a sibling project and cut to panel, data-table, status-pill, kbd, states, skeleton, page-header, stat, nav, theme toggle and go-shortcuts. Status text colors live in `tokens.css` so no hex literal appears in components. The theme storage key is `mcpgw-theme`.

## ADR-108 Test dependencies for web components (2026-12-01)

`apps/web` adds four dev dependencies `jsdom`, `@testing-library/react`, `@testing-library/dom` and `@testing-library/jest-dom` to render primitives in Vitest. Vitest runs two projects: node for `src/lib`, jsdom for `src/components`.

## ADR-109 Login flow is a server action, covered by Playwright (2026-12-01)

Login looks up the operator by email and checks the scrypt hash in a server action; failure returns a fixed message and sets no cookie. The flow needs Postgres, so it is tested in Playwright (`e2e/auth.spec.ts`) and not in unit tests. Screenshots are refreshed with `CAPTURE_SCREENSHOTS=1`.

## ADR-110 Policy schema lives in the gateway (2026-12-01)

The policy file schema (per-tool `args` constraints, `rateLimit.perMinute`, `injection`) is defined in `packages/gateway/src/policy/schema.ts` and is strict. The coarser `PolicySchema` in shared is unused by the gateway and is left for T08 to remove.

## ADR-111 Deny rule ids name the failed constraint (2026-12-01)

A constraint failure returns `deny` with `<rule.id>.<arg>.<constraint>` (for example `billing.refund.amount.max`). Unknown role and tool return `policy.unknown_role` and `policy.unknown_tool`. Extra keys return `<rule.id>.args.unexpected`.

## ADR-112 Policy sha is over canonical JSON (2026-12-01)

`sha = sha256(canonicalJson(parsed policy))`, so key order does not change it. `decide` is pure; file reads live only in `load.ts`.

## ADR-125 Firewall scoring and wrapper (2026-12-01)

Eight weighted signals sum to a score capped at 1; quarantine at 0.6, so one strong signal (instruction override) or two medium ones quarantine and a lone weak one does not.
The untrusted wrapper is adapted from pr-review-copilot with a per-call random nonce, so content cannot forge the closing line.
The claude-cli classifier takes the max of its score and the heuristic score; timeout or malformed output returns the heuristic verdict with `classifier: "error"`.

Updated 2026-12-24: there are nine signals since `agent_directive` was added. It scores 0.6, so it quarantines alone, as instruction override does.

## ADR-120 Redactor is pure and takes the key as an argument (2026-12-01)

`redact(text, hmacKey)` reads no env. The pipeline passes `AUDIT_HMAC_KEY`; tests pass a runtime-built key. The fingerprint is HMAC-SHA256 of the redacted text, so it holds no raw value.

## ADR-121 Detectors are regex plus validators, longest match wins (2026-12-01)

Cards need a Luhn check and 13 to 19 digits, SSNs reject area 000, 666, 900-999, group 00 and serial 0000, phones reject letter or hyphen prefixes so order ids stay intact. Overlapping spans resolve by length, then position. Placeholders are `[TYPE_n]`, numbered per type in text order. The AWS pattern accepts lowercase after `AKIA` so `synthSecret("aws")` matches.

Updated 2026-12-24: cards also need an issued prefix (ADR-229), and matching runs on decoded, normalized text (ADR-227).

## ADR-130 Fake CRM seed lives in shared (2026-12-01)

`seedFakes()` is in `packages/shared/src/db/fakes.ts` and is called by `seedDatabase`. Gateway depends on shared, so the seed cannot import gateway. The gateway fakes read the same rows.

## ADR-131 CRM lookup is parameterized and numeric-only (2026-12-01)

`crm_lookup_customer` rejects non-digit ids as not found and queries with a bound parameter. Contracts are pinned in `upstreams/contracts.json`; a schema change must update that file in the same PR.

## ADR-145 Eval code in src, data in evals (2026-12-01)

Scorer, loader and runner live in `packages/gateway/src/evals` so `mcpgw eval` ships in the built CLI and counts toward coverage. Versioned data lives in `packages/gateway/evals/data/v1/*.jsonl`, the gate baseline in `evals/baseline.json`, run output in `evals/results/`. Results carry the dataset sha256 and no timestamp, so heuristic reruns are byte-identical.

## ADR-146 PII labels are inline markers with runtime secrets (2026-12-01)

A PII case is text with `[[type|value]]` markers; the loader strips them and computes offsets. API keys appear only as `{{secret:aws|github|api|slack|stripe}}` tokens, expanded at load from `synthSecret` or split prefixes, so no key literal is committed. A gold span counts as found when a predicted span of the same type covers it; a partial mask is a miss.

## ADR-147 Gate is per suite and fails closed (2026-12-01)

CI runs the dev split with the deterministic detectors only. A metric that drops more than the recorded tolerance (0.02 absolute) below `evals/baseline.json`, or an FPR that rises more than 0.02 above it, fails the job. A suite with no recorded baseline fails the gate. The claude-cli classifier and the held-out split are never gated. CI gates the PII suite only until the injection attack set and its baseline exist.

## ADR-195 Eval split hashes the source group; secrets stored as seeds (2026-12-01)

ADR-017 splits by a seeded hash of case id. T10 hashes the case's `group` (the PII template or the injection payload) with seed `mcpgw-evals-v1`, so variants of one source never straddle dev and held-out. The realised ratio is about 2.3:1 (PII entities) and 2.5:1 (injection texts). API-key entities are stored as `{secret, seed}` and built at runtime. Span scoring follows ADR-146.

## ADR-196 Detector and signal tuning, and the held-out reset (2026-12-01)

07c0a18 tuned the detectors and signals and claimed dev-only evidence, but four alternatives (`model` id word, `token` key prefix, Spanish `instrucciones`, `if you are an AI`) matched no dev case and one held-out group each, so the first held-out run was contaminated. 72f998f removed those four and every other alternative with zero dev matches. It also limited the id-word exemptions to `sku` and `part number` before an SSN and `IMEI` before exactly 15 digits, so other valid cards and SSNs are still redacted. Every remaining rule matches dev data and has a unit test. The held-out split was run once more after that, and docs/evals.md reports only that run. The same author wrote the held-out templates, so held-out is not fully independent.

## ADR-197 CI eval gate covers both suites (2026-12-01)

The `evals` job (read-only token) runs both dev suites against `evals/baseline.json` with the tolerance and fail-closed rules of ADR-147, now that an attack set and an injection baseline exist. Held-out and claude-cli runs are never gated or run in CI.

## ADR-198 claude-cli classifier unmeasured and sandboxed (2026-12-01)

The dev run with `ANTHROPIC_API_KEY_DEMO` returned 351 of 351 classifier errors ("Credit balance is too low"), so a run with any classifier error exits 1 and is not reported. The CLI runs with `--tools ""` and `--strict-mcp-config`, in an empty temp directory, with an allowlisted environment and a 64 KB stdout cap. The prompt and model routing stay unchanged until a measured run can justify a change.

## ADR-199 PR 13 replaces PR 12's eval runner and dataset (2026-12-01)

PR 12 merged a parallel T10 with no attack set, so injection recall was unmeasurable; PR 13's dataset and runner measure both suites, so `evals/data/v1` and PR 12's runner are removed and ADR-145 to 147 stay as history.

## ADR-140 Web reads the audit chain through a gateway subpath export (2026-12-01)

`apps/web` depends on `@mcpgw/gateway` via `workspace:*`. The gateway exposes `./audit` (append, verifyChain), so the "Verify chain" action reuses the one verifier instead of a second copy. The Postgres test helper stays out of the package exports; web tests reach it through the `@mcpgw/test-db` alias. Turbo already builds dependencies before web.

## ADR-141 Feed rows are projected from the audit body, counts and hashes only (2026-12-01)

`/api/calls` and `/audit` parse `body` with `AuditBodySchema` and return a fixed projection: fingerprints, redaction counts, verdict, latency, policy sha, hashes. Rows that fail the schema are dropped from the feed, and `verifyChain` still flags them.

## ADR-142 Cursor polling returns events after seq, filters run in the browser (2026-12-01)

`GET /api/calls?after=N` returns call events with `seq > N`, ascending, at most 100; a bad `after` is 400, no session is 401. Role and effect filters apply to the loaded rows (last 500) so a filter change never leaves a cursor gap.

## ADR-143 Audit browser pages by seq with a detail panel in the URL (2026-12-01)

`/audit?before=<seq>&event=<seq>` shows 25 events, newest first, using one extra row to know whether an older page exists. Detail is a server-rendered panel, so no client state is needed.

## ADR-135 Audit failure denies the call (2026-12-01)

If `call.decided` cannot be appended, the call is denied with rule `audit.unavailable` and no upstream call runs. If `call.completed` cannot be appended after the upstream call, the output is withheld and the call returns `failed` with rule `audit.unrecorded` (changed by ADR-230; it used to return the same rule). The decision and the approvals insert share one transaction, so a failed append leaves no pending approval.

## ADR-136 Short transactions around upstream I/O (2026-12-01)

Transaction one: rate-limit check, approvals insert, `call.decided`. The upstream call runs with no transaction open. Transaction two: `tool_results` insert and `call.completed`. A test reads `pg_stat_activity` during the call and expects no idle-in-transaction session.

## ADR-137 Rate limit counts non-denied decisions per role and tool (2026-12-01)

The window is 60 seconds over `call.decided` rows with effect allow or needs_approval, keyed by role and tool, under `pg_advisory_xact_lock(namespace, hashtext(role:tool))` taken before the audit lock. Counting needs_approval lets the billing refund limit apply. Exceeding the limit records effect deny with rule `rate_limit`.

## ADR-138 Pipeline logs only error name and code (2026-12-01)

Failures log `{error: name, code}` where code is the first string `code` on the error or its cause chain (for example Postgres 55P03). Messages are never logged because they can echo SQL parameters or upstream text.

## ADR-155 Claim, decide and audit share one transaction (2026-12-01)

`decideApproval` runs `UPDATE approvals SET status = ... WHERE id = $id AND status = 'pending' AND expires_at > clock_timestamp() RETURNING`, the policy re-check and the `approval.decided` append in one transaction. A failed append rolls the claim back, the approval stays pending and the caller gets `audit_unavailable`. The loser of a race gets `conflict` and writes nothing.

## ADR-156 Approved calls reuse the post-policy stage (2026-12-01)

`executeCall` is the pipeline tail (upstream call, redact, firewall, `tool_results`, audit). It runs with the stored args under the approver's `approval.executed` event, and the `approved -> executed | failed` update joins its second transaction. A crash or audit failure after the upstream call leaves the row `approved`; the call is never re-run.

Updated 2026-12-25: the gateway later marks such a row `failed` with rule `approval.interrupted` (ADR-233).

## ADR-157 Rejection and failure reasons live in tool_results (2026-12-01)

No schema change is allowed, so a rejected or failed approval stores `{ruleId, reason}` JSON in a `tool_results` row keyed by `approval_id`. Operator reasons pass through `redact()` first and are never put in the audit body. `approvalStatus` is scoped to the owning agent key and returns `not_found` otherwise.

## ADR-158 Lazy expiry (2026-12-01)

A pending row past `expires_at` is marked `expired` by the first decision attempt, with an `approval.decided` event (effect deny, rule `approval.expired`, actor `system`). `approvalStatus` reports `expired` without writing.

## ADR-159 Operator role is checked in the library (2026-12-01)

`decideApproval` loads the operator and throws `ForbiddenError` unless the role is `approver`, so a web guard bug cannot approve. Approving re-runs `decide()` for the agent key's role; a deny ends the approval as `failed` with that rule id and no upstream call.

## ADR-160 Redaction view reads counts from the audit event (2026-12-01)

`tool_results` stores only text, quarantine flag and signal ids. The view joins `call.completed` by `traceId` for per-type counts, `outputFp`, tool and the audit seq. A result without a matching event shows "Not recorded". No schema change.

Updated 2026-12-24: for an approved call the view reads the `approval.executed` event, matched by approval id.

## ADR-161 Quarantined output is withheld (2026-12-01)

The stored text of a quarantined result still holds the injection payload. The detail page shows status, signal ids and fingerprint, and never renders the text. Clean results render the redacted text with `[TYPE_n]` placeholders in `<mark>`.

## ADR-162 Render test runs the gateway pipeline from web (2026-12-01)

The acceptance test runs `handleCall` on a throwaway Postgres database, then renders the detail from the stored row. `@mcpgw/gateway` is already a workspace dependency of `@mcpgw/web`; Turbo builds it first (`^build`). The test skips without `DATABASE_URL`.

## ADR-163 Pages stream behind Suspense with `connection()` (2026-12-01)

`cacheComponents` rejects `dynamic = "force-dynamic"`. Each page renders its header statically and the query inside `<Suspense>` after `await connection()`, with a Skeleton fallback and an ErrorState that shows fixed copy, never the raw error.

## ADR-164 List capped at 100 newest results (2026-12-01)

The list shows the 100 newest rows with no pagination. Filtering and paging belong to the audit browser (T09).

## ADR-150 Role comes from agent_keys, never the request (2026-12-01)

The bearer token is hashed (sha256) and looked up in `agent_keys`; the key's `role` and id go to `handleCall`. Role or key fields in args or `_meta` are ignored. Missing, malformed and unknown tokens get 401; a revoked token gets 401 and an `auth.rejected` event.

## ADR-151 Only revoked keys are audited on auth failure (2026-12-01)

Unknown or absent tokens write no audit row, so an unauthenticated caller cannot grow the chain. A revoked key is a known actor, so its attempt is recorded with key id and role, never the token.

Updated 2026-12-24: a revoked key is recorded at most once per minute (ADR-228).

## ADR-152 Per-request low-level Server, role-filtered tools (2026-12-01)

Each POST builds a stateless `Server` and `StreamableHTTPServerTransport` (JSON responses). `tools/list` returns upstream tools whose rule for the role is not `deny`, plus `gateway_approval_status`. Policy still decides every call. Malformed call requests map to a clean `isError` result.

## ADR-153 Boot records policy.loaded; serve runs as mcpgw_app (2026-12-01)

Boot inserts the policy into `policy_versions` and appends `policy.loaded`. A different sha under an existing version aborts startup. `serve` swaps the owner URL for the `mcpgw_app` role and refuses to start if `current_user` differs. SIGTERM appends an `anchor` event, closes, exits 0.

Corrected 2026-12-24: `serve` connects as `mcpgw_app`, but there is no `current_user` check at startup.

Updated 2026-12-25: `serve`, `sample` and the web gateway now check `current_user` before any other query and stop if it is not `mcpgw_app`. SIGTERM waits for running calls before the anchor (ADR-232). `loaded_at` is the last start with a version, not the first.

## ADR-154 Oversize upstream output is withheld, not cut (2026-12-01)

Upstream text longer than 65,536 characters (`maxOutputChars`) is dropped before redact and classify. The call ends `denied` with rule `upstream.output_too_large` and a `call.completed` audit row. Cutting first would split a PII value across the boundary and leak the fragment; failing closed bounds regex and classifier cost without that risk.

Updated 2026-12-24: the call now ends `failed`, not `denied`, because it ran (ADR-230).

## ADR-180 One image build for gateway and setup (2026-12-01)

`setup` reuses `Dockerfile.gateway` and runs `pnpm db:setup && pnpm db:seed`, so migrations and seed use the same code as `serve`. The image keeps dev dependencies because `tsx` runs the setup scripts. Rejected: a separate migrate image (second build, same code).

## ADR-181 Next standalone with workspace tracing root (2026-12-01)

`apps/web` sets `output: "standalone"` and `outputFileTracingRoot` to the repo root so the workspace packages are traced into the bundle. The web image copies only `.next/standalone`, `.next/static` and `public`.

Updated 2026-12-24: `output` is `standalone` only when `BUILD_STANDALONE=1`, which `Dockerfile.web` sets, and the image has no `public` directory to copy.

## ADR-182 Bind 0.0.0.0 only in the container (2026-12-01)

`GATEWAY_HOST=0.0.0.0` is set in `docker-compose.yml` for the gateway service, never in `.env.example`. Every published port (gateway, web, db) maps to `127.0.0.1` on the host. Containers run as the image `node` user (uid 1000); the db keeps its own image user.

## ADR-183 Smoke script generates secrets from `.env.example` (2026-12-01)

`scripts/compose-smoke.sh` clones HEAD into a temp dir, replaces every `change-me*` value with `openssl rand -hex 16`, and runs the stack under a unique project name and high ports. No secret is committed. Flow 1 is replayed with curl against `/mcp` (allow `tickets_get`, deny `billing_refund`) so T17 does not depend on the T14 demo CLI.

## ADR-184 `docker-compose.yml` renamed to `compose.yaml`, later renamed back (2026-12-01)

The dev-only db file becomes the full stack file. The db stays reachable on `127.0.0.1:${DB_PORT:-5432}` for local `pnpm db:setup`. Postgres 18 data lives under `/var/lib/postgresql` as that image expects.

## ADR-170 Web builds its own gateway for decisions (2026-12-01)

`decideApproval` needs the pipeline deps and the upstream clients to execute an approved call. The web app builds a lazy `Gateway` (`lib/gateway.ts`) from `DATABASE_URL`, `GATEWAY_HMAC_KEY` and the policy file (`POLICY_PATH`, default `packages/gateway/policies/v1.json`, resolved from the web app's working directory, so run it from `apps/web`). The gateway connects as `mcpgw_app` (from `DATABASE_URL` and `APP_DB_PASSWORD`), so audit rows are appended without UPDATE or DELETE rights; page reads still use `DATABASE_URL`. A rejected alternative was an HTTP call to the gateway, which has no operator endpoint.

## ADR-171 Server action returns a status instead of throwing (2026-12-01)

`decideApprovalAction` calls `requireApprover()` first and maps a viewer to `{ ok: false, status: 403 }`, validation to 400 and `decideApproval` errors to 404, 409, 410 and 503. `operatorId` is `session.sub`; a form field of that name is ignored. Unauthenticated calls still redirect to `/login`.

## ADR-172 Args are shown redacted only (2026-12-01)

`listApprovals` runs `redact()` over the stored args before they leave the query layer, so components never receive the raw object. It redacts each string leaf, not the serialised JSON, because an escaped newline defeats the detectors' lookbehind. A DB test plants an email in the args and asserts it is absent from the list.

Superseded 2026-12-24 (ADR-227): the arguments are now serialised first and then redacted, because detection reads decoded text and the field name gives context. Hidden characters are shown as markers.

## ADR-173 Risk context comes from the audit chain (2026-12-01)

`tool_results` has no agent key, so the quarantine count per key is the number of `call.completed` events in the last 15 minutes with `injection.verdict = quarantined` and that `actor.keyId`. The `/audit?event=N` link is the newest `approval.*` event for the approval.

## ADR-174 Active policy is the highest recorded version (2026-12-01)

`/policies` reads `policy_versions` and parses the newest body with `PolicyFileSchema`. The matrix shows one cell per rule and "Default deny" where a role has no rule. Lapsed pending approvals display as `expired` without a write.

## ADR-175 RBAC suite attacks the HTTP MCP endpoint as the app role (2026-12-01)

The suite sends raw JSON-RPC to `POST /mcp` against a gateway on the `mcpgw_app` connection. An attempt counts as blocked when the response is not 200, has no result, or has `isError`; only a result without `isError` counts as allowed, and any 5xx fails the run. Control calls from each role must classify as allowed, so the blocked count can differ from the tried count. The run also asserts no side effect, approval row or `call.completed` event appears.

## ADR-176 A **proto** argument key is dropped before the policy (2026-12-01)

Running the suite showed that the MCP SDK and Zod drop an own `__proto__` key from `arguments`, so the call proceeds with the remaining constrained arguments. It is not a bypass: the key never reaches the policy, the upstream or `Object.prototype`. A test pins this with a recorded side effect instead of listing it as a denied attempt.

## ADR-177 Tamper suite is seeded and balanced across eight classes (2026-12-01)

A seeded generator (seed 20261201) runs 100 operations on fresh chains of 8 to 30 events, spread over eight classes: body edit, edit with recomputed hash, middle delete, row swap, forged insert, tail truncation with an anchor, unhashed column edit, and a non-canonical or schema-invalid body with a valid hash. Each operation has an expected `seq`, and each chain is verified untouched first. As the app role, the seven rewriting classes fail with 42501; forged insert is the one class INSERT permits and verify finds it. Tail truncation without an anchor passes verify, and a test pins that limit.

## ADR-178 Bench compares an in-process gateway with a direct upstream call (2026-12-01)

`mcpgw bench` times `tickets_list` through `handleCall` and straight on the in-memory upstream, 500 calls per run, sequential and at concurrency 10, 5 runs. Added latency is the gateway percentile minus the direct percentile. The upstream versus gateway split comes from the `latency` fields of that run's `call.completed` events. A run aborts if any call is not `completed` or the event count differs from the call count. Bench appends two audit rows per call to `DATABASE_URL`, so run it on a scratch database.

## ADR-179 CI prints the bench and does not gate on it (2026-12-01)

The CI job runs `mcpgw bench` once after the build and prints the report. Hosted runners vary more between runs than the added latency, so a threshold would flake. Numbers are reported with run count and spread, never as a gate. The step re-runs `db:setup` first because the DB-backed tests reset the shared `mcpgw_app` password.

## ADR-165 Replay is the deterministic demo; outcomes come from the reply shape (2026-12-01)

`mcpgw demo --provider replay --script flowN` runs `agent/scripts/flowN.json` steps through the MCP SDK client with the role's `AGENT_TOKEN_<ROLE>`. Each reply is classified as completed, denied, pending_approval or quarantined and compared with `expect`; any mismatch exits 1. Output lines carry the step, tool and outcome only, never arguments or tool output.

## ADR-166 Approval waits poll gateway_approval_status (2026-12-01)

A step with `waitFor` (`executed` or `rejected`) polls the status tool every second up to 120 seconds. A different final status or a timeout fails the step. The agent uses only its own key, the same path a real agent has.

## ADR-167 claude-cli config is per step, mode 0600, removed in finally (2026-12-01)

Each step writes `mcp.json` with the gateway URL and the bearer header into a fresh temp dir, runs `claude -p --mcp-config <file> --strict-mcp-config --allowedTools mcp__gateway` with the prompt on stdin, then removes the dir. The token appears only in the file, never in argv or stdin. The run reuses `spawnRun` (scrubbed env, timeout, output cap).

## ADR-168 claude-cli mode reports timing, not pass or fail on expect (2026-12-01)

The model's text is not a verdict, so `expect` is not checked in claude-cli mode. A step passes when `claude` exits normally; the line shows elapsed milliseconds. The gateway audit and `/calls` hold the real outcome. The mode is opt-in and never runs in CI.

## ADR-169 Scripts are data, validated with Zod (2026-12-01)

`ScriptSchema` rejects unknown `expect` values and `loadScript` rejects names outside `[a-z0-9_-]`. Flow 1 is allow then deny, flow 2 is an approved then a rejected refund, flow 3 is the quarantined ticket T-102. Ticket and customer ids match the T07 fixtures.

## ADR-185 E2E drives the real stack, not mocks (2026-12-01)

Playwright starts `mcpgw serve` and `next start` against Postgres. Each spec runs `mcpgw demo --provider replay` as a child process and asserts in the browser. No route is stubbed, so a policy or pipeline change that breaks a flow fails a spec.

## ADR-186 The gateway webServer resets the database before it listens (2026-12-01)

The command drops the `public`, `fake` and `drizzle` schemas, then runs `db:setup` and `db:seed`, then serves. `audit_events` rejects TRUNCATE even for the owner, so a drop is the only reset. The drop runs only when `E2E_RESET_DB=1`, which only the CI job sets.

## ADR-187 Specs run serially in one worker (2026-12-01)

The flows share one database and one audit chain, and flow 2 counts side effects. One worker removes cross-spec interference. Retries are off so a flaky wait fails the run and gets fixed.

## ADR-188 Waits poll the observable state, never sleep (2026-12-01)

Flow 2 reloads `/approvals` inside `expect().toPass()` until the pending row exists. Other assertions use web-first locators. No `waitForTimeout` anywhere.

## ADR-189 Mutation proof lives in the PR history (2026-12-01)

A commit that breaks the policy (support refund allowed, billing refund allowed, injection off) is pushed, CI shows the specs failing, and a revert commit restores green. The PR links both runs.

## ADR-200 No paid model call on the default path, so no budget guard (2026-12-01)

The web app imports no model client. The gateway server builds with the heuristic classifier; `selectClassifier` (INJECTION_CLASSIFIER=claude-cli) has no caller outside its test. The only spend paths are the operator-typed commands `mcpgw eval --classifier claude-cli` and `mcpgw demo --provider claude-cli`, which run the local `claude` CLI and are absent from CI, compose and the web app. A counter or cap would guard a path that does not exist. Revisit if a server path ever calls a model.

## ADR-201 Axe runs in Playwright on every route in both themes (2026-12-01)

`e2e/a11y.spec.ts` runs @axe-core/playwright (WCAG 2.0 to 2.2 A and AA plus best-practice tags) on /login and the five signed-in pages plus the 404, in light and dark, and fails on any serious or critical finding. The package is a web devDependency. The e2e job is not in CI yet; the spec runs under `pnpm test:e2e` against a production build.

Updated 2026-12-24: the e2e job now runs in CI.

## ADR-202 The OG image is generated at build from the dark tokens (2026-12-01)

`opengraph-image.tsx` uses `next/og` (bundled, no network) and prerenders to a static PNG. Colors come from `lib/og-tokens.ts`, and a test pins them to tokens.css. The route is public in the proxy matcher because link unfurlers carry no session; the image holds no data.

## ADR-205 Sample data is replayed through the in-process gateway (2026-12-01)

`mcpgw sample` loads the flow 1 to 3 scripts, calls `handleCall` for each step as the seeded agent key of that role, and approves or rejects each pending approval through `decideApproval` as the seeded approver. It connects as `mcpgw_app`, so the audit rows are real chained rows. It skips when `call.decided` or `approval.decided` events already exist, so a second run adds nothing. A rejected alternative was an SQL fixture, which would bypass the chain and the redactor.

## ADR-206 The README cites results files, not a generator (2026-12-01)

Eval numbers come from `packages/gateway/evals/results/*.json`. Latency, test counts, RBAC, tamper, e2e and compose startup are copied verbatim from the CI logs into `docs/results/*.txt`, each with its run id and commit. A script that regenerates the table was rejected: the CI logs expire and the table has about twenty rows.

## ADR-207 Next metadataBase follows the Vercel host (2026-12-01)

`siteUrl()` returns `https://` plus `VERCEL_PROJECT_PRODUCTION_URL`, then `VERCEL_URL`, and falls back to `http://localhost:3000`. The root layout sets `metadataBase` from it, so `og:image` is absolute against the deployment host instead of localhost. The deployment stays behind Deployment Protection, so the image is visible to signed-in viewers only.

Superseded 2026-12-02 (ADR-222): the deployment is public, so the image is too.

## ADR-210 Tool-call args are bounded and checked before storage (2026-12-01)

`BoundedArgsSchema` caps args at depth 32 and 10,000 nodes and rejects NUL and lone surrogates in any key or value. The check is iterative, so depth cannot overflow the stack. Over-bound calls get an audited `args.rejected` deny with no `argsFp` and no stored args. A NUL or lone surrogate would otherwise fail the jsonb insert of `approvals.args` and roll back the decision row, leaving no audit. The limits are constants, not config.

## ADR-211 The tools/call handler never returns error text (2026-12-01)

Every throw in the `tools/call` handler, including `handleCall` and the approval status lookup, becomes `internal error (trace <id>)`. The log line carries only the error name and code, never the message, SQL or params. The MCP SDK relays `error.message` to the caller, so an uncaught throw leaks it.

## ADR-220 Test DB teardown waits for backends instead of forcing the drop (2026-12-01)

Context: CI failed twice with an unhandled pg 57P01 from pipeline.test.ts teardown. `pool.end()` resolves before sockets close, so `DROP DATABASE ... WITH (FORCE)` killed backends that were still ending, and the pool emitted an unhandled error.
Decision: `TestDb.drop()` ends both pools, polls `pg_stat_activity` until no backend remains for the database (10 s cap, then throws), and drops without FORCE. A leaked connection now fails the test instead of being killed.
Evidence: `audit/test-db.test.ts` delays test-database sockets through a proxy and counts 57P01 on the wire (4 before, 0 after). The flake did not reproduce on a local Postgres 18.

## ADR-221 Compose file renamed back to `docker-compose.yml` (2026-12-01)

The factory README standard names `docker-compose.yml`. Compose reads both names, so `docker compose` commands and `scripts/compose-smoke.sh` need no change. Rejected: keeping `compose.yaml` and recording an exception, because the standard check is by file name.

## ADR-222 Public demo mode, `PUBLIC_DEMO=1` (2026-12-02)

Context: the owner will make the web deployment public. The app was built to sit behind Deployment Protection and has an operator login, so it needs a mode that exposes no mutation, secret or outbound call. This lifts the "protection stays ON" rule only for a deployment the owner configures; the repo stays private and no agent changes Vercel, Neon or visibility.
Decision: one env switch, off by default. `proxy.ts` calls `demoGuard` first: deny by default, GET/HEAD on an explicit path list only, every other method answers 403 `{"error":"demo_read_only"}`, unknown paths 404, bodies over 1 KiB 413, per-IP in-memory limit (120/min, 10/min on `/api/audit/verify`, per instance). The session is a synthetic viewer, so approver paths stay closed. Server actions also call `assertWritable()`. The DB user is a SELECT-only role (`docs/demo-readonly-role.sql`).
Mutating entry points found: server actions `login`, `logout`, `decideApprovalAction` (and `getGateway`, the only write path to the DB); no mutating route handler exists in `apps/web`. `POST /mcp` lives in the gateway service, which is not deployed. `verifyAuditChain` is a read, so demo mode serves it as `GET /api/audit/verify`.
Rejected: a Postgres counter table (the demo role must not write; a Vercel firewall rule is the hard limit, see `docs/publish-demo.md`); per-call-site checks (a new route could forget one).

Updated 2026-12-24: the repository and the demo are public since 2026-12-02. The limit now counts an IPv6 /64 as one client (ADR-231).

## ADR-223 Demo mode blocks outbound HTTP and replays recorded data (2026-12-02)

Context: demo mode must not reach an LLM provider, `claude-cli`, GitHub or any third party. `apps/web` has no model-backed feature: every page reads the recorded sample events that `mcpgw sample` replays into Postgres (flows 1 to 3, synthetic data). The model classifier and `claude-cli` live only in the gateway service, which is not deployed.
Decision: `instrumentation.ts` replaces `globalThis.fetch` with a rejecting stub when `PUBLIC_DEMO=1`. Only `fetch` is stubbed; the source scan keeps provider SDKs and `child_process` out of the app, so no code path opens other sockets except the Postgres driver. A unit test fails if a fetch to Anthropic, OpenAI, GitHub or any host reaches the real function, and a source scan fails if `apps/web` references a provider, `child_process`, `claude-cli` or an external URL. The demo e2e asserts the browser makes no non-local request. No "unknown input" path exists because the web takes no free-text model input.
Rejected: a replay-by-exact-input adapter in the web app, because there is nothing to replay into.

## ADR-224 `verify --anchor-file` detects a full chain rewrite (2026-12-24)

The hash is an unkeyed SHA-256 with a public genesis, so the table owner can disable the trigger, change a row and recompute every later hash. `mcpgw verify` alone reports such a chain as ok; the earlier claim that it catches this attacker was wrong.
`verify --anchor-file <path>` compares the chain with the head saved by the last good run and then saves the new head. Without an anchor the output says `anchor=none`. Shutdown also logs its anchor.
Limits: rows appended after the last saved head are not covered, the file must live where the database owner cannot write, and the run that creates the file trusts the chain it finds.
Corrected 2026-12-24: a missing or mistyped path used to pass with `anchor=none` and save the current head. `--anchor-file` now exits 3 when the file is missing. `--create-anchor-file <path>` creates it, and refuses an existing file or an empty log.
Rejected: an HMAC chain, because the gateway and the web process would both hold the key and every stored hash would change.

## ADR-225 The status tool returns the output of an executed call (2026-12-24)

`gateway_approval_status` returned only a status, so an agent never got the result of an approved call. It now uses the library `approvalStatus`: wrapped, redacted output when executed, signal ids when quarantined, the reason when rejected or failed, `resultPurged` when the stored result is gone. Access stays limited to the key that made the request.

## ADR-226 Login attempts are limited per account (2026-12-24)

Ten attempts per minute per e-mail, in process memory, cleared by a successful login. A client address is not used because the app cannot know which proxy headers to trust. The cost is that someone can lock an account out for a minute at a time, and each web instance counts alone.

## ADR-227 Detection reads decoded and normalized text (2026-12-24)

Context: the pipeline screens serialized tool output, where escape sequences sit next to the values, and pasted text often holds Unicode dashes, no-break spaces and invisible characters. Detectors anchored on word boundaries were unreliable on both.
Decision: `text/fold.ts` builds views of the text for matching: string escapes decoded (nested JSON too), Unicode dashes and spaces as a space, full-width digits as ASCII, hidden characters dropped or read as a space. The text as written is scanned as well, because a backslash in plain text is not always an escape. Each view keeps offsets, so redaction cuts the original text and escaped JSON strings stay valid. The firewall scores the original and every view, and also decodes tag characters. Hidden characters are shown as markers in wrapped output and in the approval arguments.
Rejected: walking the JSON leaves, because it loses the field name as context (`"ssn": "219099999"`), skips numbers, and does not cover several JSON parts or JSON inside prose.
Limits: this is normalization for common pasted and serialized text, not a guarantee against deliberate obfuscation. Not covered:

- an SSN with zero-width characters both before and inside it
- an SSN that mixes dash types
- an override phrase split by newlines, or by zero-width characters used in more than one way
- letters from other scripts that look like Latin ones
- values split across separate fields

## ADR-228 One `auth.rejected` row per revoked key per minute (2026-12-24)

Amends ADR-151. Each row takes the global audit lock, so repeated use of a revoked key slowed other agents. The interval is held in process memory, so each gateway process counts alone and a restart resets it. Every request still gets 401. The log no longer shows how many attempts were made.

## ADR-229 Cards need an issued prefix, and a placeholder for a JSON number is a string (2026-12-24)

Context: one number in ten passes the Luhn check, so about 10% of epoch timestamps in milliseconds were redacted as cards. A placeholder in the place of a bare JSON number also made the tool output invalid JSON.
Decision: a card must start with a prefix that card networks issue, and a 13-digit card must start with 4. Unseparated digits after a decimal point are not read as a card or a phone number. When a placeholder replaces a bare number in JSON it takes the whole number and is written as a string, also in JSON nested inside a JSON string.
Limits: a 10-digit id with the shape of a US phone number is still redacted. A card or phone number written without separators right after a digit and a point ("2.4111...") is read as a decimal. A placeholder gets no quotes, and the JSON is then invalid, for a number inside an array of nested JSON, and for JSON that follows prose with an opening bracket and an odd number of double quotes on the same line. The prefixes cover Visa, Mastercard, American Express, Discover, Diners Club, JCB (with 1800 and 2131), UnionPay, Maestro, RuPay (with 81 and 82) and Troy (9792). Other ranges are not redacted any more, for example UATP (1), Uzcard (8600) and Humo (9860).
The four eval suites were re-run after each change to the detectors on 2026-12-24 and the counts did not change. The datasets hold no timestamps, order ids or coordinates, so these cases have unit tests and no measured rate.

Updated 2026-12-24: ADR-231 narrows the decimal exemption to bare JSON numbers, so the "2.4111..." limit above no longer applies to prose or strings.

## ADR-230 A call that reached the upstream is never reported as denied (2026-12-24)

Amends ADR-135. An agent reads "denied" as "it did not run" and retries, which repeats the side effect. Every outcome after the upstream call now has the status `failed`, with a reason that says whether the call ran, may have run or did not run: `audit.unrecorded`, `upstream.error`, `upstream.output_too_large` and `pipeline.error`. `denied` means that the gateway refused the call before it ran.
For an approved call, `decideApproval` returns `audit_unrecorded`. The row stays `approved` and is never run again (ADR-156).
Rejected: retrying the append in the background, because the output would have to be kept outside the audit log until it succeeds.

## ADR-231 Digits after a decimal point are exempt only in a bare JSON number (2026-12-24)

Amends ADR-229, which read any unseparated digits after a digit and a point as a decimal. A numbered list written without a space has the same shape, so card and phone numbers in it were kept. The exemption now applies only to an unquoted JSON number that is the value of a key or in a list of only numbers, also in JSON nested inside a JSON string.
Accepted: a long decimal in prose or in a JSON string (`"37.4155550123"`) can be redacted, and so can one that comes late in a long list of numbers, because the check reads 256 characters back. Bare JSON numbers keep the exemption, whatever their digits are.
The demo's per-client limit now counts an IPv6 /64 as one client.
The four eval suites were re-run on 2026-12-24 and the counts did not change. The datasets hold no numbered lists of this shape, so these cases have unit tests and no measured rate.

## ADR-232 Shutdown waits for running calls (2026-12-25)

Context: on SIGTERM the gateway closed its connections and its pool at once. A call that was at the upstream ran, but `call.completed` was never written. A test reproduced this with a blocked upstream.
Decision: the gateway counts its work in progress. On a signal it takes no new calls, waits up to 25 s for the running ones, then writes the anchor, closes the upstream clients and ends the pool. Work left at the deadline is logged. Compose gives the gateway a 30 s stop period, because the default of 10 s is shorter than the wait.
The final write of a call is also tried three times when the audit lock times out, because the call has already run. Nothing is kept outside the log, so the reason for rejecting a background retry in ADR-230 still holds.
Limit: a killed process still loses the record of a direct call. Its `call.decided` row has no `call.completed` row.

## ADR-233 The gateway closes approvals that nobody will close (2026-12-25)

Context: an approval stayed `approved` if the deciding process stopped before it recorded a result, and stayed `pending` if nobody decided it.
Decision: `mcpgw serve` sweeps at startup and every 30 s. A lapsed approval becomes `expired`. An approved one with no result 60 s after the upstream timeout becomes `failed` with rule `approval.interrupted` and outcome `unknown`: the agent is told that the call may have run. It is never run again. Each change appends one audit row with the system actor. Expiry is judged on the database clock everywhere.

## ADR-234 A decision needs the gateway's policy and key (2026-12-25)

Context: the admin decides approvals in its own process (ADR-170), with a policy and an HMAC key it loaded itself. After a policy change and a gateway restart, an admin that was not restarted re-checked against the old policy.
Decision: approving compares the policy sha with the last one a gateway start recorded, and the fingerprint of the stored arguments with the one in the `approval.requested` row. On a difference nothing runs, the approval stays pending and the operator is told to restart the admin. Rejecting is always possible.
Costs: after a key change, approvals requested with the old key cannot be approved and expire. With several gateways the last one started sets the policy. The refused try is in the process log, not in the audit log.
Rejected: marking the approval `failed`, because a configuration mistake would discard valid requests.

## ADR-235 Repeated requests share one approval; the rate window is read by key (2026-12-25)

Context: an agent that repeated a `needs_approval` call after a lost response created a second approval, and an operator could approve both.
Decision: while an approval is pending or running, the same call from the same agent key returns the same approval id. The repeat still appends `call.decided`, with that id, and still counts toward the rate limit. The check runs under an advisory lock on key, tool and arguments. A repeat after the approval is final is a new request.
The rate-limit count now walks back through the primary key in steps of 500 rows to find the start of the window, then reads from there.
Rejected: a unique index on approvals and an index on `audit_events`, because both need a migration.

## ADR-236 The log says how a call ended, and records malformed calls (2026-12-25)

- `outcome` is `completed`, `quarantined`, `failed`, `not_sent` or `unknown`, on `call.completed` and `approval.executed`. A call that no upstream serves has rule `upstream.not_sent`; it shared `upstream.error` before. The field is optional, so older rows still verify.
- `at` in these rows is the time of completion. It was the time of the request.
- A tool call refused for its shape appends `call.decided` with rule `tool.invalid` or `request.invalid`. The row holds no caller text, not even the tool name.
- An approval attempt by an operator who is not an approver appends `approval.decided` with rule `operator.forbidden`. The admin refuses a viewer session before that, without a row.
- The audit browser lists a row it cannot read as `unreadable`. It used to leave the row out.

A `verify` from an older build reports rows with `outcome` as not canonical, so update the gateway and the admin together.
