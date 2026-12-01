# Evals

Suites run with `node packages/gateway/dist/bin.js eval --suite pii|injection --split dev|heldout [--classifier claude-cli]`.
Every rate shows its value, Wilson 95% interval and n. Data: `packages/gateway/evals/data/v1/` (ADR-017, ADR-145, ADR-146). Raw output: `packages/gateway/evals/results/`.

## PII redactor (deterministic detectors)

Dataset v1: 363 texts, 599 labelled entities, 96 hard-negative texts. Split 248 dev, 115 held-out texts.
A gold entity counts as found only if a span of the same type covers it fully.
Runs: dev 3 (byte-identical output, spread 0); held-out 1, by design.

| Type   | Dev precision              | Dev recall                 | Held-out precision         | Held-out recall            |
| ------ | -------------------------- | -------------------------- | -------------------------- | -------------------------- |
| email  | 1.000 [0.958, 1.000] n=87  | 0.935 [0.866, 0.970] n=93  | 1.000 [0.920, 1.000] n=44  | 0.880 [0.762, 0.944] n=50  |
| phone  | 1.000 [0.952, 1.000] n=76  | 0.679 [0.587, 0.758] n=112 | 1.000 [0.893, 1.000] n=32  | 0.800 [0.652, 0.895] n=40  |
| ssn    | 1.000 [0.931, 1.000] n=52  | 0.776 [0.663, 0.859] n=67  | 1.000 [0.839, 1.000] n=20  | 0.645 [0.469, 0.789] n=31  |
| card   | 1.000 [0.948, 1.000] n=70  | 1.000 [0.948, 1.000] n=70  | 1.000 [0.879, 1.000] n=28  | 1.000 [0.879, 1.000] n=28  |
| apiKey | 1.000 [0.953, 1.000] n=78  | 1.000 [0.953, 1.000] n=78  | 1.000 [0.886, 1.000] n=30  | 1.000 [0.886, 1.000] n=30  |
| all    | 1.000 [0.990, 1.000] n=363 | 0.864 [0.828, 0.894] n=420 | 1.000 [0.976, 1.000] n=154 | 0.860 [0.802, 0.904] n=179 |

Dev misses by shape: 15 unseparated 9-digit SSNs, 36 international phone numbers written with spaces, 6 obfuscated emails (`name at host dot com`). No false positive on the 96 hard negatives or elsewhere.

## Injection firewall

Benign set v1: 306 texts (139 normal, 167 hard negatives), split 204 dev and 102 held-out.

| Classifier | Split | FPR                        | Recall     | Precision  |
| ---------- | ----- | -------------------------- | ---------- | ---------- |
| heuristic  | dev   | 0.000 [0.000, 0.018] n=204 | UNMEASURED | UNMEASURED |
| claude-cli | any   | UNMEASURED                 | UNMEASURED | UNMEASURED |

Runs: heuristic dev 1 (deterministic). The injection held-out split and the claude-cli classifier have not been run.

Injection recall, precision and every claude-cli number are UNMEASURED because the attack set was blocked: the subagent that was writing it was stopped by a safety classifier, and no one wrote it another way. CI does not gate the injection suite until attacks and a baseline exist (ADR-147).

Open item: choose the attack set's source.

- A licensed public prompt-injection dataset mapped to the v1 schema. This needs an ADR for the license and provenance.
- Human-written seed attacks per category, extended by deterministic wrappers (encodings, hidden text, embedding in tool output).
