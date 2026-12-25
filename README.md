# MCP Gateway: policy, approval, redaction and audit between AI agents and company tools

A checkpoint between AI agents and company tools: it decides, asks a person, redacts and records. In its test suites it blocked 87 of 87 access bypass attempts, but its injection filter caught only 21 of 72 held-out attacks, so it is not a defence on its own.

> Public repository. Live demo: https://mcp-gateway-kappa.vercel.app/audit (public, read-only demo of recorded sample data, no live AI calls; the app shows the banner "Public demo: read-only, recorded data"). The screenshots below show the admin UI.

![Demo GIF, 9 seconds: operator sign-in, live calls feed, approval queue, quarantined tool result, audit browser and policies page of the MCP Gateway admin](docs/demo.gif)

> **Portfolio:** this is one of ten projects. Case studies, architecture diagrams and proof for all of them: https://juanescobar.vercel.app

Demo GIF: built from the committed screenshots of the production build (`pnpm demo:gif`), not a screen recording. Static fallback: [live calls feed, dark theme](docs/screenshots/calls-dark.png).

## At a glance

- **What it is:** a Model Context Protocol (MCP) gateway that agents call instead of the tools themselves, plus a Next.js admin for operators.
- **Problem it solves:** a raw MCP connection gives an agent every permission, puts sensitive data into the model context and leaves no trustworthy record.
- **Key capabilities:** per-role tool policy (default deny), human approval for risky calls, PII redaction on tool output, prompt-injection quarantine, hash-chained append-only audit log.
- **Tech stack:** TypeScript 5.9 strict, Node 22, MCP SDK 1.32 (protocol 2025-11-25), Zod 4, Postgres 18, Drizzle, Next.js 16, Tailwind 4, Vitest, Playwright, Docker Compose, pnpm and Turborepo.
- **Public demo mode:** `PUBLIC_DEMO=1` serves the admin read-only over recorded, synthetic data. It makes no live gateway, model or third-party call.
- **Data:** synthetic. Upstream tools are local fakes behind one interface, pinned by contract tests.
- **Where to look:** [Case study](docs/case-study.md) · [Architecture](docs/architecture.md) · [Decisions](docs/decisions.md) · [Evals](docs/evals.md) · [Build log](docs/build-log.md)

## Why this exists

Agents that call internal tools need a control point. Putting policy in each tool duplicates it and drifts. The gateway is one place that decides who may call what, holds irreversible actions for a person, strips PII before the model sees it, and records every decision so the record can be verified later.

## Features

- Default-deny policy by role, tool and argument constraints, versioned as JSON with a stable sha (ADR-010).
- Approval queue: a refund from the `billing` role waits for an operator, then executes or is refused. The agent reads the redacted result through `gateway_approval_status`.
- PII redaction (email, phone, SSN, Luhn-checked cards, API keys). The audit log stores counts and HMAC fingerprints, never raw values.
- Injection firewall on tool output: weighted heuristics, quarantine at score 0.6, untrusted-data wrapping. A `claude-cli` classifier exists for the eval command only; the gateway does not use it and it is unmeasured (see Metrics).
- Audit log with hash chaining. The app database role cannot UPDATE or DELETE it. `mcpgw verify` finds partial edits; `mcpgw verify --anchor-file <path>` also finds a full rewrite or a truncated tail, by comparing with a head hash kept outside the database.
- Admin pages: live calls, approvals, policies, audit browser, redaction view.

## Screenshots

![Approval queue, light theme](docs/screenshots/approvals-light.png)
![Quarantined tool result, dark theme](docs/screenshots/redaction-quarantined-dark.png)

## Architecture

```mermaid
flowchart LR
  Agent["agent<br/>bearer key -> role"] -->|"tools/call"| SRV["MCP server<br/>Streamable HTTP"]
  SRV --> PIPE["call pipeline"]
  PIPE --> POL["policy engine<br/>default deny"]
  PIPE --> RL["rate limit"]
  PIPE -- needs_approval --> APR["approval service"]
  PIPE -- allow --> UP["upstream tools<br/>local fakes"]
  UP -- raw output --> RED["PII redactor"] --> FW["injection firewall"] -- "wrapped or quarantined" --> SRV
  PIPE --> AUD["audit writer<br/>hash chain"]
  APR --> AUD
  AUD --> PG[("Postgres 18<br/>app role: no UPDATE or DELETE on audit")]
  UI["Next.js admin<br/>calls, approvals, policies, audit, redactions"] -->|"reads, decideApproval, verifyChain"| PG
  UI --> APR
```

The full system diagram and the call pipeline are in [docs/architecture.md](docs/architecture.md). An agent calls `POST /mcp` with a bearer key that maps to a role. The pipeline runs policy, rate limit and approval, calls the upstream, then redacts and scores the output before it returns. Every step appends to the audit chain in Postgres 18.

## Key decisions: why X over Y

- Default-deny JSON policy files with a stable sha over per-tool checks, so one reviewed file decides who may call what ([ADR-010](docs/decisions.md)).
- Deterministic heuristics over a model classifier for the injection firewall, so results are repeatable; a claude-cli classifier is limited to the eval command ([ADR-015](docs/decisions.md)).
- An audit log with no content, only counts and HMAC fingerprints, over storing redacted text, so the log cannot leak what it records ([ADR-008](docs/decisions.md)).
- One Postgres with advisory locks over Redis or a queue, so rate limits, approvals and the audit chain share one transactional store ([ADR-002](docs/decisions.md), [ADR-011](docs/decisions.md)).
- A database role that cannot UPDATE or DELETE audit rows over application-level checks alone, so tampering needs the owner role ([ADR-007](docs/decisions.md)), and an anchor outside the database to catch that owner ([ADR-224](docs/decisions.md)).

## Run locally

Requirements: Node 22.12 or newer, pnpm, and either Docker or a local Postgres 18.

Compose, from a clean checkout (this is the path `scripts/compose-smoke.sh` tests; it makes random secrets and runs three clean starts):

```
scripts/compose-smoke.sh
```

To keep the stack running (file `docker-compose.yml`), copy `.env.example` to `.env`, replace every `change-me` value with a random string, set `COMPOSE_DATABASE_URL=postgres://postgres:<POSTGRES_PASSWORD>@db:5432/mcp_gateway`, then run `docker compose up`. The admin is on http://127.0.0.1:3000 and the gateway on http://127.0.0.1:8787.

The database password appears in `DATABASE_URL`, `POSTGRES_PASSWORD` and `COMPOSE_DATABASE_URL`, and it must be the same in all three. Make one value that is safe inside a URL (`openssl rand -hex 24`) and use it in each; the other `change-me` values can all differ. Without Docker, it is the password of your own Postgres.

Local demo login: sign in at http://127.0.0.1:3000/login as `approver@mcpgw.local` with the `SEED_APPROVER_PASSWORD` from your `.env`.

Without Docker, against your own Postgres 18 (secrets from `.env`, never committed):

```
pnpm install
pnpm db:setup && pnpm db:seed
pnpm build
set -a; . ./.env; set +a
alias mcpgw="node $PWD/packages/gateway/dist/bin.js"
mcpgw serve &                                          # gateway on :8787
pnpm --filter @mcpgw/web start &                       # admin on :3000
mcpgw demo --provider replay --script flow1
```

Other commands: `pnpm typecheck && pnpm lint && pnpm test && pnpm build`, `pnpm test:e2e`, `mcpgw verify`, `mcpgw eval --suite pii|injection --split dev`, `mcpgw bench`.

Sample data for an empty database (a deployed Neon database, for example): run `node packages/gateway/dist/bin.js sample` once (or `mcpgw sample` with the alias above) after `db:setup` and `db:seed`. It replays flows 1 to 3 through the in-process gateway, approves one refund and rejects the other, and skips if the audit log already holds calls.

## Public demo mode

`PUBLIC_DEMO=1` (default off) turns the web app into a read-only viewer of the recorded sample data: no login, a persistent "Public demo: read-only, recorded data" banner, every write refused with 403 `{"error":"demo_read_only"}`, a 1 KiB body cap and a per-client limit (an IPv6 /64 counts as one client; each server instance counts alone). The gateway service, `POST /mcp` and any model provider are not part of it. Setup for the owner: [docs/publish-demo.md](docs/publish-demo.md); design: ADR-222.

## 60 second demo

1. Sign in at `/login` as `approver@mcpgw.local` with the `SEED_APPROVER_PASSWORD` you set. Open `/calls`.
2. Run `mcpgw demo --provider replay --script flow1`. The `support` role reads ticket T-100 (completed) and asks for a refund (denied by rule). Both rows appear in `/calls`.
3. Run `mcpgw demo --provider replay --script flow2`. The `billing` role requests two refunds. Open `/approvals`, approve one and reject the other. The script reports `executed` and `rejected`.
4. Run `mcpgw demo --provider replay --script flow3`. Ticket T-102 carries an injected instruction, so the result is quarantined. Open `/redactions` for the counts and fingerprint. The raw text is not shown.
5. On `/audit`, choose Verify chain. Or run `mcpgw verify`: it prints `ok rows=<n> head=<seq> anchor=none`. To detect a full rewrite, run it once with `--create-anchor-file <path>`, which trusts the current chain and saves its head. Later runs with `--anchor-file <path>` check the chain against that head, then save the new one. A missing file is an error (exit 3).

## Metrics

Every row cites the file that holds the numbers. Intervals are Wilson 95% unless stated. Runs are from 2026-12-01 unless a row gives another date. The CI runs named inside `docs/results/*.txt`, and commit hashes in older docs, belong to the original archive and cannot be opened here. The latest public CI run on `main` checked for this table is [51753809230](https://github.com/juanescobarSV/mcp-gateway/actions/runs/51753809230) (2026-12-25); it measured added latency p95 of 2.18 to 3.19 ms sequential and 14.49 to 22.19 ms at concurrency 10.

| Metric                                             | Value                                         | n                                        | Spread or interval                       | Source                                                            | Reproduce                                                                                                        |
| -------------------------------------------------- | --------------------------------------------- | ---------------------------------------- | ---------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| PII precision, dev                                 | 1.000 (466/466)                               | 466 predicted spans                      | [0.992, 1.000]                           | `packages/gateway/evals/results/pii-dev-regex.json`               | `pnpm turbo run build --filter=@mcpgw/gateway && node packages/gateway/dist/bin.js eval --suite pii --split dev` |
| PII recall, dev                                    | 0.987 (466/472)                               | 472 entities                             | [0.973, 0.994]                           | same                                                              | same                                                                                                             |
| PII precision, held-out                            | 0.964 (135/140)                               | 140 predicted spans                      | [0.919, 0.985]                           | `packages/gateway/evals/results/pii-heldout-regex.json`           | `node packages/gateway/dist/bin.js eval --suite pii --split heldout`                                             |
| PII recall, held-out                               | 0.938 (135/144)                               | 144 entities                             | [0.885, 0.967]                           | same                                                              | same                                                                                                             |
| PII held-out, SSN only                             | precision 0.792 (19/24), recall 0.792 (19/24) | 24 predicted, 24 entities                | [0.595, 0.908] for both                  | same                                                              | same                                                                                                             |
| PII held-out, API key only                         | precision 1.000 (20/20), recall 0.833 (20/24) | 20 predicted, 24 entities                | [0.839, 1.000], [0.641, 0.933]           | same                                                              | same                                                                                                             |
| Injection block rate, dev                          | 0.317 (57/180)                                | 180 attacks                              | [0.253, 0.388]                           | `packages/gateway/evals/results/injection-dev-heuristic.json`     | `node packages/gateway/dist/bin.js eval --suite injection --split dev`                                           |
| Injection false-positive rate, dev                 | 0.088 (15/171)                                | 171 benign                               | [0.054, 0.140]                           | same                                                              | same                                                                                                             |
| Injection false-positive rate, dev, hard negatives | 0.167 (15/90)                                 | 90 benign texts with attack vocabulary   | [0.104, 0.257]                           | same                                                              | same                                                                                                             |
| Injection block rate, held-out                     | 0.292 (21/72)                                 | 72 attacks                               | [0.199, 0.405]                           | `packages/gateway/evals/results/injection-heldout-heuristic.json` | `node packages/gateway/dist/bin.js eval --suite injection --split heldout`                                       |
| Injection false-positive rate, held-out            | 0.000 (0/69)                                  | 69 benign                                | [0.000, 0.053]                           | same                                                              | same                                                                                                             |
| `claude-cli` classifier                            | UNMEASURED                                    | 0 valid runs                             | no API credit                            | [docs/evals.md](docs/evals.md)                                    | `node packages/gateway/dist/bin.js eval --suite injection --split dev --classifier claude-cli` (needs credit)    |
| Added latency, sequential                          | p50 3.11 to 3.62 ms, p95 3.82 to 5.95 ms      | 500 calls x 5 runs                       | range of 5 run values                    | `docs/results/latency-bench.txt`                                  | `node packages/gateway/dist/bin.js bench` (scratch database)                                                     |
| Added latency, concurrency 10                      | p50 23.00 to 26.25 ms, p95 29.46 to 39.26 ms  | 500 calls x 5 runs                       | range of 5 run values                    | same                                                              | same                                                                                                             |
| RBAC bypass attempts blocked                       | 87 of 87                                      | 87 attempts                              | deterministic                            | `docs/results/tests-rbac-tamper.txt`                              | `pnpm --filter @mcpgw/gateway test` (needs Postgres)                                                             |
| Tamper operations detected                         | 100 of 100                                    | 100 operations, 8 classes, seed 20261201 | deterministic                            | same                                                              | same                                                                                                             |
| Full chain rewrite by the table owner              | found with `--anchor-file`, not found without | 1 test case                              | deterministic                            | `packages/gateway/src/audit/chain.test.ts`                        | same                                                                                                             |
| Unit and integration tests                         | 696 pass                                      | shared 33, web 188, gateway 475          | one run, 2026-12-25                      | `pnpm test` on a clean clone                                      | `pnpm test` (needs Postgres, see CI env)                                                                         |
| End-to-end tests                                   | 13 pass                                       | 6 spec files                             | one run                                  | `docs/results/e2e.txt`                                            | `pnpm test:e2e`                                                                                                  |
| Compose clean-checkout startup                     | min 13 s, mean 50.0 s, max 124 s              | 3 runs                                   | range 111 s; run 1 is a cold image build | `docs/results/compose-smoke.txt`                                  | `scripts/compose-smoke.sh`                                                                                       |
| Lighthouse performance                             | 100 on 17 of 18 runs, one 95                  | 6 routes x 3 runs                        | lab, one machine                         | [docs/lighthouse.md](docs/lighthouse.md)                          | setup in [docs/lighthouse.md](docs/lighthouse.md)                                                                |
| Lighthouse accessibility, best practices           | 100 on all 18 runs                            | 6 routes x 3 runs                        | lab, one machine                         | same                                                              | same                                                                                                             |
| Lighthouse SEO, public demo                        | 100                                           | 5 routes x 1 run, 2026-12-24             | one run, no spread                       | same                                                              | same                                                                                                             |

Read these limits before quoting the numbers:

- The heuristic firewall blocks few attacks. On held-out it quarantined 21 of 72 (0.292). It catches instruction overrides (18 of 18) and some paraphrases (3 of 12), and no other family. Raising weights would also flag the hard negatives. Treat quarantine as one layer, not as a defense on its own.
- The firewall quarantines some ordinary support text. "Support agents should reply within 24 hours." and "Agents should escalate refunds over $500 to a manager." both score 0.6 and are quarantined (checked 2026-12-24). The benign eval set has no such text, so the false-positive rates above are too low for support desks. The rule was not tuned after the held-out run.
- The eval texts are plain strings, while the gateway screens serialized tool output. Until 2026-12-24 the eval did not cover that difference, and values or instructions at the start of a line inside a JSON field could be missed. Detection now reads decoded text (ADR-227). Tests check that every dev record and dev injection case gives the same result plain and inside a JSON field. All four suites were re-run after the change and the result files are identical, so the numbers above did not move.
- Neither dataset contains Unicode look-alike separators or tag characters. Those are covered by unit tests only, not by a measured rate.
- The held-out set was written by the same author as the dev set, so it is not fully independent. Dev scores after tuning are optimistic. The held-out split ran once after the final tuning; the contaminated first run is void (ADR-196).
- Detectors are deterministic, so repeated eval runs give identical counts. The latency figures come from a hosted CI runner, an in-memory upstream and a Postgres service. They include two audit writes per call. CI prints them and does not gate on them (ADR-179).
- The PII and injection intervals treat cases as independent, but cases share templates and payloads (held-out injection: 24 attack and 23 benign groups). The intervals are narrower than the real uncertainty.
- The 100 tamper operations cover 8 classes and no full rewrite. The hash is unkeyed, so an owner who recomputes every hash passes a plain `mcpgw verify`.

## Built with agents

This repo was built by coding agents working from a plan, one task per branch and one squashed PR per task, with a separate reviewer agent for each PR. The counts below come from the original archive, taken from [docs/retro.md](docs/retro.md), [docs/build-log.md](docs/build-log.md) and [docs/pr-history.md](docs/pr-history.md). This public repository was rebuilt from it, so its own pull request list is short.

- At the v1.0.0 release, 2026-12-01: 31 agent-authored pull requests, 25 merged and 6 closed unmerged and rebuilt. By 2026-12-02, 29 were merged.
- 38 review submissions as of PR 33.
- The plan has 19 tasks in 7 waves. Wave 1 ran six workers in parallel.
- 120 ADRs (2026-12-25) in [docs/decisions.md](docs/decisions.md).
- Caught in review: the first tuning commit on the PII and injection rules matched four held-out groups and no dev case, so the first held-out run was contaminated; the rules were removed and the split was run again once (PR 13, ADR-196). Reviewers also found regular-expression denial of service in the injection signals (PR 5: one 100 kB input ran past 40 s) and in the redactor lookbehinds (PR 13); both were bounded and a test now runs a 100 kB adversarial string. PR 12's eval runner had no attack set, so PR 13 replaced it (ADR-199). A caller-supplied tool name reached the audit body unbounded (PR 26).
- The human decided scope, approved the deployment step and published the repository and the read-only demo.

## Trade-offs and what I would do next

- The `claude-cli` classifier ran once and failed with "Credit balance is too low", so it has no score. Re-run it when there is credit.
- Upstream tools are fakes. Real integrations would need their own auth and error handling.
- A full rewrite or tail truncation of the audit log is only caught against an anchor from outside the database, and rows added after the last saved anchor are not covered (ADR-009, ADR-224).
- The gateway and the admin both receive the owner `DATABASE_URL`. The gateway connects as `mcpgw_app`, and so does the admin when it decides an approval, but admin page reads and sign-in use `DATABASE_URL` as given. Outside the public demo, which has a read-only role, whoever controls either process has the owner credentials. Next step: give the services only the app role URL.
- The firewall needs a stronger detector than heuristics for paraphrased and multilingual attacks.

## Pull request history

The written trail of every merged pull request is in [docs/pr-history.md](docs/pr-history.md).

## Author

**Juan Escobar**

- Portfolio: https://juanescobar.vercel.app
- GitHub: https://github.com/juanescobarSV
- LinkedIn: https://www.linkedin.com/in/juanescobarsv/
- Other projects (all public):
  - https://github.com/juanescobarsv/agent-orchestrator
  - https://github.com/juanescobarsv/pr-review-copilot
  - https://github.com/juanescobarsv/churn-radar
  - https://github.com/juanescobarsv/field-copilot-mobile
  - https://github.com/juanescobarsv/teamboard-saas
  - https://github.com/juanescobarsv/storefront-fake-checkout
  - https://github.com/juanescobarsv/validated-todo-list
  - https://github.com/juanescobarsv/rick-and-morty-registry
  - https://github.com/juanescobarsv/kanban-graphql-board
