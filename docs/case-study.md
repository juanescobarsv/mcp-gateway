# Case study: MCP Gateway

## Problem

An agent connected straight to internal tools gets every permission the tools have. Tool output goes into the model context with whatever PII it carries and whatever instructions an attacker planted in it. Nothing records who called what in a form anyone can trust later. The gateway sits in the middle and answers four questions for each call: may this role call this tool, does a person need to approve it, what must be removed from the output, and what happened.

## Decisions

| Decision           | Chosen                                                                                      | Rejected                        | ADR                       |
| ------------------ | ------------------------------------------------------------------------------------------- | ------------------------------- | ------------------------- |
| Where policy lives | one gateway, policy as versioned JSON, default deny                                         | policy inside each tool         | ADR-005, ADR-010          |
| Storage            | one Postgres 18 for policy, approvals and audit                                             | Redis or a queue next to it     | ADR-002                   |
| Audit integrity    | hash chain, app role has INSERT and SELECT only, triggers reject UPDATE and DELETE          | trust the application to behave | ADR-007, ADR-008          |
| Owner rewrites     | full rewrite and tail truncation detected only with an external anchor, stated as a limit   | claim full tamper proofing      | ADR-009, ADR-224          |
| Approvals          | pending row, operator decides, the call runs after the decision, policy re-checked          | run first, review later         | ADR-012                   |
| Injection defense  | deterministic weighted signals, quarantine at 0.6; `claude-cli` classifier in evals only    | a model on the default path     | ADR-015, ADR-198          |
| Eval discipline    | dev and held-out split by source group, held-out pinned by sha256, run once                 | tuning on the full set          | ADR-017, ADR-195, ADR-196 |
| Latency claims     | in-process gateway against a direct upstream, reported with run count and spread, not gated | a CI threshold                  | ADR-178, ADR-179          |
| Demo agent         | replay of JSON scripts through the MCP client                                               | a live model in the hosted demo | ADR-165, ADR-169          |
| Hosted data        | sample data from the replay flows run through the in-process gateway                        | a live gateway behind Vercel    | ADR-019, ADR-205          |

## What failed and was fixed

- **Held-out contamination.** The first tuning commit added four detector alternatives that matched no dev case and one held-out group each. Review caught it. The rules were removed, the held-out split ran once more, and the first run is void (ADR-196, PR 13). The lesson is in the numbers: dev precision went to 1.000, held-out sits at 0.964 and the gap is the author effect.
- **Regular-expression denial of service.** A reviewer timed the injection signals on 100 kB inputs. One pattern was still running after 40 seconds. The patterns were bounded and a test now scores a 100 kB adversarial string (PR 5). The redactor lookbehinds had the same problem and were bounded in PR 13.
- **A superseded eval.** PR 12 shipped a PII suite and no attack set, so it could not measure injection recall. PR 13 replaced its runner and dataset (ADR-199).
- **Unbounded audit input.** A caller-supplied tool or role name reached the audit body. The context schema now bounds both and a probe test fails without it (PR 26).
- **Compose smoke.** Three PRs for the clean-checkout smoke were closed before the fourth merged (PR 23). The task stayed open until a runner with Docker passed it.
- **An unmeasured classifier.** The `claude-cli` run returned an error on all 351 dev texts because the account had no credit. The runner marks such a run invalid, and the docs report no classifier score (ADR-198).

## Measured results

All from 2026-12-01. Full table with sources and intervals: [README](../README.md#metrics).

- PII, held-out: precision 0.964 (135/140), recall 0.938 (135/144). Misses: SSNs without separators or context words, and four API-key shapes. By type, SSN is weakest: precision and recall both 0.792 (19/24). API-key recall is 0.833 (20/24).
- Injection, held-out, heuristic only: block rate 0.292 (21/72), false-positive rate 0.000 (0/69). On dev the false-positive rate is 0.088 (15/171), and 0.167 (15/90) on hard negatives.
- Added latency per call: p50 3.11 to 3.62 ms sequential and 23.00 to 26.25 ms at concurrency 10, over five runs of 500 calls.
- RBAC: 87 of 87 bypass attempts blocked. Tamper: 100 of 100 operations detected across 8 classes.
- Lighthouse on six routes: accessibility and best practices 100 on every run, performance 100 on 17 of 18 runs.

## Limits

- The heuristic firewall blocks about three in ten held-out attacks. It does not catch role, marker, hidden-text, credential, exfiltration, multilingual or encoded payloads on held-out. It is a first layer.
- One author wrote the dev and held-out data and the rules, so the held-out result is not independent. Cases in a group share a payload, so intervals are too narrow.
- The classifier is not measured. Nothing here claims it improves the block rate.
- Latency comes from a hosted runner with an in-memory upstream, so real upstream time is excluded.
- Upstreams are fakes. The hosted demo shows sample data from replay runs, not live traffic, and is public and read-only (`PUBLIC_DEMO=1`).
- The database owner can rewrite the whole audit chain. Finding that, or a truncated tail, needs a head hash stored outside the database (`mcpgw verify --anchor-file`).
- The firewall quarantines ordinary support text such as "Support agents should reply within 24 hours." The benign eval set has no such text, so the false-positive rate understates this.
