# Post-merge security review: T11, T12, T14, T16

Note, 2026-12-24: hashes and PR numbers refer to the original archive. Item 6 is fixed (ADR-225). The repository is public since 2026-12-02.

Reviewed main at `1e48c29` on 2026-12-01. Scope: PR #15 (`315db62`), #14 (`6c0688c`), #18 (`15b870e`), #20 (`2d29d7d`).
Method: code read, 30 guard mutations on a scratch export, 9 live probes against a real HTTP gateway on a throwaway Postgres 18.7. No repository code was changed.

## Blocking

### B1. A throw inside the `tools/call` handler skips the audit log and returns the raw error text

Status: fixed in PR T11 hardening. Args are bounded (depth 32, 10,000 nodes, no NUL or lone surrogates) by `BoundedArgsSchema`; over-bound calls get an audited `args.rejected` deny without `argsFp`. The handler catches everything, logs name and code, and returns `internal error (trace <id>)`.

`packages/gateway/src/server/mcp.ts:102-115` has no catch. The MCP SDK relays `error.message` to the caller.

- Audit gap. `fingerprint` runs before `recordDecision` (`packages/gateway/src/pipeline/pipeline.ts:147`). `canonicalJson` recurses, so `arguments` nested 20,000 deep throws `RangeError`. Observed: HTTP 200, JSON-RPC `-32603 "Maximum call stack size exceeded"`, 0 new audit rows. Depth 2,000 is denied with 1 audit row. Any authenticated key can repeat this. The call is not executed.
- Error leak. `approvalStatus` (`mcp.ts:69-77`) does not catch database errors. With the `approvals` table made unavailable, the agent received `Failed query: select "id", "status", "agent_key_id", ... from "approvals" where ...` plus the bound params. The pipeline path under the same fault returned the clean `denied (audit.unavailable)`.

Fix: catch in the handler, return a generic `isError` result, log name and code. Move `fingerprint` inside the audited path so a failure writes a deny row. Add one test per repro.

### B2. The demo agent subprocess keeps built-in tools, and no test pins its tool flags

Status: fixed. `--tools ""` added; `demo.test.ts` asserts the exact argv. Cwd, env allowlist and stdout cap already come from `spawnRun`.

`packages/gateway/src/demo/claude-cli.ts:41-48` passes `--strict-mcp-config --allowedTools mcp__gateway` and no `--tools ""`. The classifier passes `--tools ""` (`packages/gateway/src/firewall/classifier.ts:36`). `HOME` is forwarded, so user-level settings and permissions apply. A model that reads gateway output can still use file-read tools.

Two mutations survive `packages/gateway/src/demo/demo.test.ts:225`: deleting both flags, and changing the allow list to `mcp__gateway,Bash`. Impact is limited to local fakes. It blocks under the rule that a security guard needs a test that can fail.

Fix: add `--tools ""` and assert the exact argv, as `firewall.test.ts:157` does for the classifier.

## Non-blocking

1. Fixed: tested in `pipeline.test.ts`. `settle` requires `status = 'approved'` (`pipeline.ts:206`). Removing the condition leaves 52 of 52 tests green. Test it or delete it.
2. Accepted: stored approval args are not bound to the request. After an app-role `UPDATE approvals SET args`, `decideApproval` executed the changed args. `approval.requested` and `approval.decided` carry different `argsFp` values and `verifyChain` still reports ok (`packages/gateway/src/approvals/approvals.ts:45-55`, `:118`). No code path updates `args`. Compare against the requested fingerprint and fail closed.
3. Accepted: abuse limits.
   - A revoked key writes one append-only `auth.rejected` row per request (`packages/gateway/src/server/auth.ts:26-35`). 40 requests produced 40 rows. Changed 2026-12-24: at most one row per key per minute (ADR-228).
   - An unknown token leaves no audit row and no log line (`auth.ts:25`).
   - The rate limit key is `role:tool` (`pipeline.ts:68-75`). Key `billing` used 5 refunds and key `billing2` was denied.
   - Allow rules without `rateLimit` and the status tool have no limit. The SDK caps a batch at 100 calls per request.
4. Accepted: the caller picks the trace id (`mcp.ts:105-111`). Two keys wrote the same `traceId` into `audit_events` and `tool_results`. Attribution still holds through `actor.keyId`.
5. Accepted: agent tokens are stored as unsalted SHA-256 and checked for length 16 only (`packages/shared/src/env.ts:8-11`, `auth.ts:20`). Lookup is a database equality on the digest. This is acceptable for random tokens.
6. Accepted: the MCP status tool returns status and expiry only (`mcp.ts:80-83`). The library `approvalStatus` (`approvals.ts:170`), with its quarantine branch, has no runtime caller, so an agent cannot read an executed result.
7. Fixed: `spawnRun` now rejects on non-zero exit. It resolved on any exit code (`classifier.ts:79-82`), so the claude-cli demo prints `ok` when the CLI fails.
8. Accepted, already in the base: the app role holds UPDATE and DELETE on `agent_keys` and `operators` (`packages/shared/src/db/setup.ts:27`). `pnpm audit` reports one moderate dev-only advisory (esbuild through drizzle-kit, GHSA-67mh-4wv8-2f99). `pnpm audit --prod` is clean.

## Verified

27 of 30 mutations were killed. Covered guards: revoked key gets 401, role comes from the key, status is scoped to the key, tool name shape, tool list filter, 1 MiB body cap, approver role read from the database inside `decideApproval`, unknown operator, atomic claim (double approve and approve/reject races), expiry, key revoked after the request, policy recheck, reject reason redaction, quarantine, rate limit including `needs_approval`, advisory lock, output size cap, audit fail-closed, 0600 token file and its removal, child environment allow list, child working directory, HMAC key and token placeholder checks, loopback default host.

Also confirmed: `decideApproval` is not exposed over MCP, the web action takes `operatorId` from the session, tokens do not appear in argv or logs, the repo is private, no `.env` is tracked, compose publishes on 127.0.0.1 only.

Not verified: Vercel Deployment Protection (the CLI hangs in a headless shell). These four PRs add no Vercel configuration.
