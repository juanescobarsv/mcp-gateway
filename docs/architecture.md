# Architecture: MCP Gateway

Read with `docs/plan.md` (tasks) and `docs/decisions.md` (ADR-004 to ADR-019 are the planning decisions).

## 1. System

```mermaid
flowchart LR
  subgraph Agents
    DA["demo agent<br/>replay or claude-cli"]
  end
  subgraph GW["@mcpgw/gateway (Node, one process)"]
    SRV["MCP server<br/>Streamable HTTP, stateless<br/>bearer agent key -> role"]
    PIPE["call pipeline"]
    POL["policy engine<br/>default deny, constraints"]
    RL["rate limit<br/>Postgres count + advisory lock"]
    APR["approval service<br/>pending -> decided -> executed"]
    UPC["upstream clients<br/>MCP SDK Client"]
    RED["PII redactor<br/>counts + HMAC fingerprints"]
    FW["injection firewall<br/>deterministic heuristics"]
    AUD["audit writer<br/>hash chain"]
  end
  subgraph UP["upstream fakes (in-process, InMemoryTransport)"]
    T["tickets"]
    C["crm read (Postgres)"]
    A["alerts sink"]
    G["github mock"]
    B["billing refund"]
  end
  subgraph WEB["apps/web (Next 16 admin)"]
    UI["policies, live calls, approvals,<br/>audit browser, redaction view"]
  end
  PG[("Postgres 18<br/>owner role: migrations<br/>mcpgw_app: no UPDATE/DELETE on audit")]

  DA -- "tools/list, tools/call" --> SRV --> PIPE
  PIPE --> POL & RL
  PIPE -- needs_approval --> APR
  PIPE -- allow --> UPC --> UP
  UPC -- raw output --> RED --> FW
  FW -- "wrapped or quarantined" --> SRV
  PIPE --> AUD
  APR --> AUD
  AUD --> PG
  RL --> PG
  C --> PG
  B -- side_effects --> PG
  UI -- "read (DATABASE_URL)" --> PG
  UI -- "decideApproval(), verifyChain()<br/>(library import)" --> APR
```

One gateway process, one Next.js admin, one Postgres (ADR-002). The gateway core is a library; `packages/gateway` also ships the Node HTTP entry and the CLI (`serve`, `verify`, `demo`, `eval`, `bench`, `sample`). The web app imports the library to decide approvals and verify the chain, so both processes run the same code path (ADR-005). The agent-facing protocol is MCP 2025-11-25, the revision SDK 1.32.3 implements (ADR-004).

## 2. Call pipeline (tools/call)

1. Authenticate: bearer token, sha256 lookup in `agent_keys`, yields `agentKeyId` and `role`. Unknown or revoked key: HTTP 401. A revoked key is audited at most once per minute (ADR-151, ADR-228).
2. Policy: `decide(policy, role, tool, args)` returns `{effect, ruleId, reason}`. Effects: `allow`, `deny`, `needs_approval`. Unknown role or tool: deny. Tool names are matched exactly after NFC normalization; any other form is a different, unknown tool.
3. Rate limit and decision record, in one transaction. If the rule has a rate limit: take `pg_advisory_xact_lock(role, tool)`, count `call.decided` events with effect allow or needs_approval for the same role and tool in the window, and deny over the limit. Every decision, deny included, appends `call.decided` (ADR-011). A call refused for its shape is recorded the same way, without the caller's text (ADR-236).
4. Branch:
   - deny: return an MCP error result with the rule id. No upstream call.
   - needs_approval: insert an `approvals` row (status `pending`, args), append `approval.requested` with the args fingerprint, return `{status: "pending_approval", approvalId}`. A repeat of the same call returns the approval that is still open (ADR-235). The agent polls the built-in `gateway_approval_status` tool, which returns the redacted, wrapped output once the call has executed (ADR-012, ADR-225).
   - allow: call the upstream tool through its MCP client.
5. Redact the upstream text output, matching on decoded text with Unicode separators and hidden characters normalized (ADR-227): typed placeholders `[EMAIL_1]`, per-type counts, HMAC fingerprint of the redacted output (ADR-008, ADR-120).
6. Firewall the redacted output: score and signal ids. At or above the threshold (and policy `injection: quarantine`): quarantine, and the model receives only the quarantine status, the result id and the signal ids. Otherwise mark hidden characters and wrap in untrusted-data delimiters (ADR-015, ADR-227).
7. Store the redacted output in `tool_results` (purgeable). Append `call.completed` with counts, fingerprints, verdict and latency (total, upstream). Return.
8. If the upstream call fails, its output is too large or cannot be screened, or step 7 cannot be recorded, the call returns `failed` with a reason that says whether it ran. `denied` is used only before the upstream call (ADR-230).

tools/list returns only the tools the role may call (allow or needs_approval) plus `gateway_approval_status`.

## 3. Data shape

Cross-boundary Zod schemas live in `packages/shared/src/contracts.ts` (T01). Drizzle schema and migrations live in `packages/shared/src/db` (ADR-006).

| Table                | Writer                            | Mutability          | Purpose                                                                                                                        |
| -------------------- | --------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `operators`          | seed                              | mutable             | dashboard humans: email, scrypt hash, role `approver` or `viewer`                                                              |
| `agent_keys`         | seed                              | mutable (revoke)    | label, policy role, sha256 token hash                                                                                          |
| `policy_versions`    | gateway on boot                   | insert-only in code | version, sha256, body jsonb                                                                                                    |
| `audit_events`       | gateway, web (approval decisions) | append-only         | `seq`, `at`, `kind`, `actor`, `tool`, `body` (canonical JSON text), `payload` (jsonb generated from body), `prev_hash`, `hash` |
| `approvals`          | gateway (insert), web (decide)    | state machine       | `pending -> approved -> executed or failed`, `pending -> rejected`, `pending -> expired`                                       |
| `tool_results`       | gateway, web (approved execution) | purgeable           | redacted output, quarantined flag, signal ids, trace id                                                                        |
| `fake.crm_customers` | seed                              | read-only to tools  | synthetic PII for the crm read tool                                                                                            |
| `fake.side_effects`  | upstream fakes                    | insert              | refunds, alerts, created issues (ADR-013)                                                                                      |

Audit event body (canonical JSON, sorted keys, no raw values):
`{v, kind, at, traceId, actor: {type: "agent", keyId, role} | {type: "operator", operatorId}, tool, effect, ruleId, outcome, argsFp, outputFp, redactions: {email, phone, ssn, card, apiKey}, injection: {score, verdict, signals}, latency: {totalMs, upstreamMs}, policy: {version, sha}, approvalId}`. Fields absent for a kind are omitted.

`hash = sha256(prev_hash || body)`; the first row uses a fixed genesis value. Kinds: `policy.loaded`, `call.decided`, `call.completed`, `approval.requested`, `approval.decided`, `approval.executed`, `auth.rejected`, `anchor`.

## 4. Concurrency

- Audit appends from both processes are serialized by `pg_advisory_xact_lock(<audit lock id>)` inside the insert transaction; the writer reads the head hash under the lock (ADR-007).
- Approval decisions use `UPDATE approvals SET status = $new WHERE id = $id AND status = 'pending' RETURNING *`. Zero rows means another actor won; the loser gets a conflict and writes nothing.
- Approved execution re-checks the current policy before calling the upstream; a now-denied call is marked `failed` with the rule id. A process whose policy or HMAC key differs from the gateway's cannot approve (ADR-234).
- The gateway closes lapsed and interrupted approvals at startup and every 30 s (ADR-233). On SIGTERM it finishes running calls before the last anchor (ADR-232).
- Fake mutable state is in Postgres, so a refund executed by the web process is visible to the gateway and the e2e test (ADR-013).
- No in-memory state is shared across requests except the loaded policy (immutable per process) and upstream clients (stateless fakes).

## 5. Trust boundaries

- Agent to gateway: everything an agent sends is untrusted; args are validated against the upstream input schema and policy constraints.
- Upstream to model: tool output is untrusted; it is redacted, scored and wrapped before it leaves the gateway.
- DB: migrations run as the owner role. The gateway, and the web app when it decides an approval, connect as `mcpgw_app`, which has `SELECT, INSERT` on `audit_events` and no `UPDATE, DELETE, TRUNCATE`; a trigger also rejects them (ADR-007). The role has full read and write access to the other tables. Web page reads and sign-in use `DATABASE_URL` as given: the owner in the local and compose setups, a read-only role in the public demo (ADR-170). Both processes hold the owner URL in their environment in the local and compose setups, so the grant does not protect the log from someone who controls a process. The table owner can disable the trigger. `verify` then finds partial edits, but a full rewrite with recomputed hashes or a truncated tail is found only against a head hash kept outside the database: `mcpgw verify --anchor-file` (ADR-009, ADR-224).
- Operator to dashboard: signed session cookie, `proxy.ts` gate; approve and reject require role `approver`, checked in the library as well as the UI (ADR-014).

## 6. Measurement

Red-team and eval suites live in `packages/gateway/evals` with fixed dev and held-out splits (ADR-017). Metrics map one-to-one to the PRD: RBAC bypass attempts blocked out of n; PII precision and recall per type with Wilson 95% intervals; injection precision, recall (block rate) and false-positive rate for the heuristic (the claude-cli classifier is eval-only and unmeasured); added latency p50 and p95 with run count and spread; tamper detection per class; clean-checkout compose startup time.

## 7. Deployment

`docker compose up` starts postgres:18, a one-shot `setup` (roles, migrations, seed), `gateway` and `web`. Vercel hosts `apps/web` only, as a public read-only demo (`PUBLIC_DEMO=1`); its Neon data comes from the replay agent run through the in-process gateway (`mcpgw sample`, ADR-205) and is labelled sample data (ADR-019). Terraform is omitted (ADR-003).
