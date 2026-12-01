import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { z } from "zod";
import {
  createClaudeCliClassifier,
  heuristicClassifier,
  spawnRun,
  type Classifier,
  type Run,
} from "../firewall/classifier.js";
import { findSpans, type PiiType, type Span } from "../redact/detectors.js";
import { resolveOverlaps } from "../redact/redact.js";
import {
  DATASET_VERSION,
  EVALS_DIR,
  SplitSchema,
  SuiteSchema,
  loadInjection,
  loadPii,
  type Split,
} from "./dataset.js";
import {
  PII_TYPES,
  scoreInjection,
  scorePii,
  type InjectionScore,
  type PiiScore,
  type Rate,
} from "./score.js";

interface RunInfo {
  split: Split;
  datasetVersion: string;
  datasetSha256: string;
  cases: number;
}

export type EvalResult =
  | (RunInfo & { suite: "pii"; metrics: PiiScore })
  | (RunInfo & {
      suite: "injection";
      classifier: "heuristic" | "claude-cli";
      classifierErrors: number;
      metrics: InjectionScore;
    });

export const EvalArgsSchema = z
  .object({
    suite: SuiteSchema,
    split: SplitSchema,
    classifier: z.literal("claude-cli").optional(),
  })
  .refine((a) => a.suite === "injection" || a.classifier === undefined, {
    message: "--classifier applies only to the injection suite",
  });

export type EvalArgs = z.infer<typeof EvalArgsSchema>;

export const redactionSpans = (text: string): Span[] => resolveOverlaps(findSpans(text));

const CLASSIFIER_CONCURRENCY = 8;

async function mapPool<T, R>(items: readonly T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i] as T);
    }
  };
  await Promise.all(Array.from({ length: CLASSIFIER_CONCURRENCY }, worker));
  return out;
}

export async function runEval(
  args: EvalArgs,
  deps: { predict?: (text: string) => Span[]; classifier?: Classifier } = {},
): Promise<EvalResult> {
  if (args.suite === "pii") {
    const { sha256, cases } = loadPii(args.split);
    return {
      suite: "pii",
      split: args.split,
      datasetVersion: DATASET_VERSION,
      datasetSha256: sha256,
      cases: cases.length,
      metrics: scorePii(cases, deps.predict ?? redactionSpans),
    };
  }
  const { sha256, cases } = loadInjection(args.split);
  const classifier = deps.classifier ?? heuristicClassifier;
  const verdicts = await mapPool(cases, (c) => classifier.classify(c.text));
  return {
    suite: "injection",
    split: args.split,
    classifier: args.classifier ?? "heuristic",
    classifierErrors: verdicts.filter((v) => v.classifier === "error").length,
    datasetVersion: DATASET_VERSION,
    datasetSha256: sha256,
    cases: cases.length,
    metrics: scoreInjection(
      cases,
      verdicts.map((v) => v.verdict === "quarantined"),
    ),
  };
}

const Point = z.object({ precision: z.number(), recall: z.number() }).strict();

export const BaselineSchema = z
  .object({
    tolerance: z.number().min(0).max(1),
    pii: z.record(z.enum(PII_TYPES as [PiiType, ...PiiType[]]), Point).optional(),
    injection: z
      .object({ precision: z.number(), recall: z.number(), fpr: z.number() })
      .strict()
      .optional(),
  })
  .strict();

export type Baseline = z.infer<typeof BaselineSchema>;

export const loadBaseline = (): Baseline =>
  BaselineSchema.parse(JSON.parse(readFileSync(`${EVALS_DIR}baseline.json`, "utf8")));

export function gate(result: EvalResult, baseline: Baseline): string[] {
  let checks: [string, Rate["value"], number, "min" | "max"][];
  if (result.suite === "pii") {
    const base = baseline.pii;
    if (!base) return ["pii has no recorded baseline"];
    checks = PII_TYPES.flatMap((t): [string, Rate["value"], number, "min"][] => [
      [`${t} precision`, result.metrics.types[t].precision.value, base[t].precision, "min"],
      [`${t} recall`, result.metrics.types[t].recall.value, base[t].recall, "min"],
    ]);
  } else {
    const base = baseline.injection;
    if (!base) return ["injection has no recorded baseline"];
    checks = [
      ["precision", result.metrics.precision.value, base.precision, "min"],
      ["recall", result.metrics.recall.value, base.recall, "min"],
      ["fpr", result.metrics.fpr.value, base.fpr, "max"],
    ];
  }
  const tol = baseline.tolerance;
  return checks
    .filter(
      ([, now, base, dir]) =>
        now === "UNMEASURED" || (dir === "min" ? now < base - tol : now > base + tol),
    )
    .map(
      ([name, now, base]) =>
        `${result.suite} ${name} ${now === "UNMEASURED" ? now : now.toFixed(4)} vs baseline ${base.toFixed(4)}`,
    );
}

const fmt = (r: Rate): string =>
  (r.value === "UNMEASURED"
    ? `UNMEASURED n=0`
    : `${r.value.toFixed(3)} [${r.low.toFixed(3)}, ${r.high.toFixed(3)}] n=${r.n}`
  ).padEnd(30);

export function formatResult(result: EvalResult): string[] {
  const head = `dataset ${result.datasetVersion} sha256 ${result.datasetSha256.slice(0, 12)} | ${result.cases} cases`;
  if (result.suite === "pii") {
    const m = result.metrics;
    return [
      `pii ${result.split} | ${head}`,
      `${"type".padEnd(8)}${"precision [95% CI] n".padEnd(30)}recall [95% CI] n`,
      ...[...PII_TYPES, "all" as const].map((t) => {
        const row = t === "all" ? m.all : m.types[t];
        return `${t.padEnd(8)}${fmt(row.precision)}${fmt(row.recall)}`.trimEnd();
      }),
    ];
  }
  const m = result.metrics;
  return [
    `injection ${result.split} ${result.classifier} | ${head} | classifier errors ${result.classifierErrors}`,
    `precision ${fmt(m.precision)}`.trimEnd(),
    `recall    ${fmt(m.recall)}`.trimEnd(),
    `fpr       ${fmt(m.fpr)}`.trimEnd(),
    ...Object.entries(m.categories).map(([c, r]) => `  ${c.padEnd(36)}flagged ${r.k}/${r.n}`),
  ];
}

export function writeResult(result: EvalResult, dir = `${EVALS_DIR}results/`): string {
  const name =
    result.suite === "pii"
      ? `pii-${result.split}.json`
      : `injection-${result.split}-${result.classifier}.json`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}${name}`, `${JSON.stringify(result, null, 2)}\n`);
  return `${dir}${name}`;
}

export async function evalCommand(
  argv: string[],
  write: (line: string) => void,
  deps: { run?: Run; resultsDir?: string; baseline?: Baseline } = {},
): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      suite: { type: "string" },
      split: { type: "string" },
      classifier: { type: "string" },
    },
    strict: true,
  });
  const args = EvalArgsSchema.parse(values);
  const classifier =
    args.classifier === "claude-cli"
      ? createClaudeCliClassifier(deps.run ?? spawnRun)
      : heuristicClassifier;
  const result = await runEval(args, { classifier });
  for (const line of formatResult(result)) write(line);
  write(`results ${writeResult(result, deps.resultsDir)}`);
  if (args.split !== "dev" || args.classifier) return 0;
  const baseline = deps.baseline ?? loadBaseline();
  const failures = gate(result, baseline);
  for (const f of failures) write(`REGRESSION ${f}`);
  write(failures.length ? "gate FAILED" : `gate ok tolerance=${baseline.tolerance}`);
  return failures.length ? 1 : 0;
}
