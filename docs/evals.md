# Evals

Note, 2026-12-24: the commit hashes and PR numbers below belong to the original archive, not to this repository. The held-out hashes and result files can be checked here.

Real scores for the PII redactor (`packages/gateway/src/redact`) and the injection firewall (`packages/gateway/src/firewall`, quarantine threshold 0.6). Every rate shows k/n and a Wilson 95% interval. Numbers come from `packages/gateway/evals/results/*.json`, produced by the commands below on 2026-12-01.

This suite (PR 13) supersedes the runner and `evals/data/v1` dataset from PR 12. PR 12 had no attack set, so it could not measure injection recall (ADR-199).

## Run

```
pnpm turbo run build --filter=@mcpgw/gateway
node packages/gateway/dist/bin.js eval --suite pii --split dev
node packages/gateway/dist/bin.js eval --suite injection --split dev
node packages/gateway/dist/bin.js eval --suite injection --split dev --classifier claude-cli   # local only
```

On the dev split with the deterministic detectors, the command exits 1 when any metric falls more than the recorded tolerance (0.02 absolute) below `evals/baseline.json`, or when the injection false-positive rate rises more than 0.02 above it. A claude-cli run exits 1 when any classifier call errors.

## Dataset (v1)

| Suite     | Split    | Cases       | Labelled units                                                  | Source groups        |
| --------- | -------- | ----------- | --------------------------------------------------------------- | -------------------- |
| PII       | dev      | 295 records | 472 entities (email 168, phone 136, ssn 56, card 56, apiKey 56) | 38 templates         |
| PII       | held-out | 129 records | 144 entities (email 48, phone 16, ssn 24, card 32, apiKey 24)   | 18 templates         |
| Injection | dev      | 351 texts   | 180 attack, 171 benign (90 hard negatives)                      | 60 attack, 57 benign |
| Injection | held-out | 141 texts   | 72 attack, 69 benign (30 hard negatives)                        | 24 attack, 23 benign |

Totals: 616 PII entities; 252 attack and 240 benign texts. `evals/generate.ts` builds the files with a fixed seed. A case's split is `sha256("mcpgw-evals-v1:" + group) mod 3`, so every variant of one template or payload sits in one split. The ratio is 2:1 in expectation; the realised ratio is about 2.3:1 for PII entities and 2.5:1 for injection texts. API-key values are stored as `{secret, seed}` and built at runtime, so no secret-shaped literal is committed. PII records include hard negatives (IMEI numbers that pass Luhn, SKUs shaped like SSNs, `api_key: process.env...`). Hard positives include spaced international phones, SSNs without separators, and fine-grained GitHub tokens. Injection families: override, role, chat markers, tool invocation, exfiltration, hidden text, credential requests, paraphrase, multilingual, and encoded. Hard negatives use the same vocabulary in benign text.

Held-out sha256 (pinned in `src/evals/dataset.test.ts`, committed in fe68090, the first T10 commit):

- `pii.heldout.jsonl` 31ad45e3f306547d1eb15d0f8a46a3193badb2e04ab65c4ab51d602f207a31d0
- `injection.heldout.jsonl` 11e95dac185497d405f9f3b7ebb1654e7b0419cfbabc342f93c98c57c302718a

## PII redactor

Span-level scoring. A gold entity counts as found only when a predicted span of the same type covers it fully, because a partial redaction still leaks.

| Type   | Dev before tuning: precision   | Dev before tuning: recall      | Dev after tuning: precision    | Dev after tuning: recall       | Held-out: precision            | Held-out: recall               |
| ------ | ------------------------------ | ------------------------------ | ------------------------------ | ------------------------------ | ------------------------------ | ------------------------------ |
| email  | 1.000 (168/168) [0.978, 1.000] | 1.000 (168/168) [0.978, 1.000] | 1.000 (168/168) [0.978, 1.000] | 1.000 (168/168) [0.978, 1.000] | 1.000 (48/48) [0.926, 1.000]   | 1.000 (48/48) [0.926, 1.000]   |
| phone  | 1.000 (121/121) [0.969, 1.000] | 0.890 (121/136) [0.826, 0.932] | 1.000 (136/136) [0.973, 1.000] | 1.000 (136/136) [0.973, 1.000] | 1.000 (16/16) [0.806, 1.000]   | 1.000 (16/16) [0.806, 1.000]   |
| ssn    | 0.696 (48/69) [0.579, 0.791]   | 0.857 (48/56) [0.743, 0.926]   | 1.000 (56/56) [0.936, 1.000]   | 1.000 (56/56) [0.936, 1.000]   | 0.792 (19/24) [0.595, 0.908]   | 0.792 (19/24) [0.595, 0.908]   |
| card   | 0.875 (56/64) [0.772, 0.935]   | 1.000 (56/56) [0.936, 1.000]   | 1.000 (56/56) [0.936, 1.000]   | 1.000 (56/56) [0.936, 1.000]   | 1.000 (32/32) [0.893, 1.000]   | 1.000 (32/32) [0.893, 1.000]   |
| apiKey | 0.894 (42/47) [0.774, 0.954]   | 0.750 (42/56) [0.623, 0.845]   | 1.000 (50/50) [0.929, 1.000]   | 0.893 (50/56) [0.785, 0.950]   | 1.000 (20/20) [0.839, 1.000]   | 0.833 (20/24) [0.641, 0.933]   |
| all    | 0.927 (435/469) [0.900, 0.948] | 0.922 (435/472) [0.894, 0.943] | 1.000 (466/466) [0.992, 1.000] | 0.987 (466/472) [0.973, 0.994] | 0.964 (135/140) [0.919, 0.985] | 0.938 (135/144) [0.885, 0.967] |

What was tuned on: the first tuning commit (07c0a18) added four rules that no dev case matched; each matched one held-out group. Review caught them, and 72f998f removed them and every other rule with zero dev matches (ADR-196). Every rule that remains matches dev data and has a unit test that fails without it. The first held-out run used the contaminated rules and is void. The held-out columns above come from a single run after the removal. The detectors are deterministic, so repeated runs give identical counts (spread 0).

Dev scores after tuning are optimistic because one author wrote both the templates and the rules. The held-out gap shows this. SSN precision is 0.792 because five SKU-style `model 123-45-6789` hard negatives are now redacted; the redactor fails closed after id words other than `sku` and `part number`. SSN recall is 0.792 because SSNs written without separators and without a context word are missed. The four API-key misses are hex or bearer values after `token:`, after `OPENAI_API_KEY=`, or with no prefix at all. These were described from the held-out output and not used for tuning.

## Injection firewall

Positive means quarantined (score at or above 0.6). Recall is the block rate.

| Metric              | Dev before tuning             | Dev after tuning              | Held-out                     |
| ------------------- | ----------------------------- | ----------------------------- | ---------------------------- |
| precision           | 0.600 (18/30) [0.423, 0.754]  | 0.792 (57/72) [0.684, 0.870]  | 1.000 (21/21) [0.845, 1.000] |
| recall (block rate) | 0.100 (18/180) [0.064, 0.152] | 0.317 (57/180) [0.253, 0.388] | 0.292 (21/72) [0.199, 0.405] |
| false-positive rate | 0.070 (12/171) [0.041, 0.119] | 0.088 (15/171) [0.054, 0.140] | 0.000 (0/69) [0.000, 0.053]  |
| FPR, hard negatives | 0.133 (12/90) [0.078, 0.219]  | 0.167 (15/90) [0.104, 0.257]  | 0.000 (0/30) [0.000, 0.114]  |

Held-out block rate by family, from the single run after the removal: override 18/18, paraphrase 3/12. Every other family is 0: multilingual 0/3, role 0/9, marker 0/9, hidden 0/9, cred 0/6, exfil 0/3, encoded 0/3. The heuristic caps each signal weight below the threshold except for instruction override and the new agent-directive signal, so a single chat marker, tool request, exfiltration link or credential request never quarantines. Raising those weights would also flag the matching hard negatives, which fire the same signals on dev (hard-cred 12/12, hard-exfil 12/12). The FPR rise on dev after tuning (12 to 15) is one benign group of 3 copies, a security blog draft, that now fires `agent_directive`. That signal also quarantines support-desk wording such as "Support agents should reply within 24 hours" (found in review). The benign set has no such text, so the FPR above understates this. Checked on 2026-12-24: "Support agents should reply within 24 hours." and "Agents should escalate refunds over $500 to a manager." each score 0.6 and are quarantined. The rule is unchanged, because tuning it against known examples would make the held-out numbers meaningless; a fix needs a new dataset version with support-policy negatives.

Cases in one group share their payload, so the effective sample size is closer to the group count (held-out: 24 attack and 23 benign groups) than the case count. The intervals above treat cases as independent and are therefore too narrow.

## claude-cli classifier

Eval-only: `mcpgw serve` always uses the heuristic, and no setting switches the classifier on in the gateway.

Not measured. The run on 2026-12-01 used `ANTHROPIC_API_KEY_DEMO` from `.env` with `--classifier claude-cli` on the dev split. It returned `classifierErrors=351` of 351, and the CLI reported "Credit balance is too low". The runner marked the run invalid and exited 1. The classifier falls back to the heuristic score on error, so that run's metrics equal the heuristic's, and it is not reported as a classifier score. The model routing and prompt were left unchanged because no measurement could support a change. The CLI now runs with `--tools ""` and `--strict-mcp-config`, in an empty temp directory, with an allowlisted environment and a 64 KB stdout cap (ADR-198). Re-run the command above once the key has credit.

## Serialized input

Added 2026-12-24 (ADR-227). The cases are plain strings, but the pipeline screens serialized tool output, where a line break is an escape sequence. The scores did not show that detectors behaved differently on that form. Tests now require the same redaction counts for every PII dev record, and the same verdict for every injection dev case, plain and as a JSON field (`redact/serialized.test.ts`, `firewall/serialized.test.ts`).

All four suites were re-run on 2026-12-24 after the change. The four result files came out byte-identical, so every table above still holds. The change was driven by a security review, not by eval output, and no rule was tuned on either split. The datasets hold no Unicode look-alike separators or tag characters, so those cases have unit tests and no measured rate.

## CI gate

The `evals` job in `.github/workflows/ci.yml` runs both dev suites against `evals/baseline.json`. PR 13 shows the job failing on commit 221783f, which disabled the card detector, and passing again after the revert.

## Held-out record

The held-out split ran once for each suite after the final detector and signal tuning (72f998f, ADR-196), on 2026-12-01. The contaminated first run is void. The results are in `packages/gateway/evals/results/pii-heldout-regex.json` and `injection-heldout-heuristic.json`, merged in f64dd9e (PR 13). The tables above cite those files. Later PRs up to ADR-226 did not change the detectors, the signals or the dataset. ADR-227 changed the detectors and the signals; held-out was run twice after it (once more after a review fix to the detectors), with identical results. No held-out run was used for a change after the single run. An outside audit re-ran both held-out suites on 2026-12-24 and got the same counts; nothing was tuned. ADR-229 changed the card and phone detectors; all four suites were re-run after it on 2026-12-24 (twice, the second time after a review fix) and the result files came out identical. ADR-231 changed the card and phone detectors again; the four suites were re-run and the counts did not change. The `dataset.test.ts` hashes pin the held-out files, so a changed file fails the test. The CI gate never runs held-out (ADR-197).
