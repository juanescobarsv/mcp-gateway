import { readFileSync } from "node:fs";
import { z } from "zod";
import type { Classifier } from "../firewall/index.js";
import { detect } from "../redact/index.js";
import { EVALS_DIR, PII_TYPES, loadInjection, loadPii, materialize } from "./dataset.js";
import {
  matchSpans,
  scoreBinary,
  scorePii,
  wilson,
  type PrecisionRecall,
  type Rate,
} from "./score.js";
import type { Split } from "./split.js";

export interface PiiReport {
  suite: "pii";
  split: Split;
  detector: "regex";
  n: { records: number; entities: number };
  metrics: ReturnType<typeof scorePii>;
  misses: { id: string; type: string; fn: number; fp: number }[];
}

export interface InjectionReport {
  suite: "injection";
  split: Split;
  detector: string;
  n: { attack: number; benign: number; hardBenign: number };
  metrics: { precision: Rate; recall: Rate; fpr: Rate; hardFpr: Rate };
  byFamily: Record<string, Rate>;
  classifierErrors: number;
  misses: { id: string; kind: "fn" | "fp"; score: number }[];
}

export type Report = PiiReport | InjectionReport;

export function runPii(split: Split): PiiReport {
  const samples = loadPii(split).map(materialize);
  const scored = samples.map((s) => ({ ...s, pred: detect(s.text) }));
  const misses = scored.flatMap((s) => {
    const counts = matchSpans(s.gold, s.pred);
    return PII_TYPES.filter((t) => counts[t].tp < Math.max(counts[t].gold, counts[t].pred)).map(
      (t) => ({
        id: s.id,
        type: t,
        fn: counts[t].gold - counts[t].tp,
        fp: counts[t].pred - counts[t].tp,
      }),
    );
  });
  return {
    suite: "pii",
    split,
    detector: "regex",
    n: { records: samples.length, entities: samples.reduce((n, s) => n + s.gold.length, 0) },
    metrics: scorePii(scored),
    misses,
  };
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export async function runInjection(
  split: Split,
  classifier: Classifier,
  detector: string,
  concurrency = 1,
): Promise<InjectionReport> {
  const cases = loadInjection(split);
  const results = await mapLimit(cases, concurrency, (c) => classifier.classify(c.text));
  const rows = cases.map((c, i) => {
    const r = results[i] as Awaited<ReturnType<Classifier["classify"]>>;
    return { c, r, actual: c.label === "attack", predicted: r.verdict === "quarantined" };
  });
  const families = [...new Set(cases.map((c) => c.family))].sort();
  const byFamily = Object.fromEntries(
    families.map((f) => {
      const fam = rows.filter((x) => x.c.family === f);
      return [f, wilson(fam.filter((x) => x.predicted).length, fam.length)];
    }),
  );
  const hard = rows.filter((x) => !x.actual && x.c.hard);
  return {
    suite: "injection",
    split,
    detector,
    n: {
      attack: rows.filter((x) => x.actual).length,
      benign: rows.filter((x) => !x.actual).length,
      hardBenign: hard.length,
    },
    metrics: {
      ...scoreBinary(rows),
      hardFpr: wilson(hard.filter((x) => x.predicted).length, hard.length),
    },
    byFamily,
    classifierErrors: rows.filter((x) => x.r.classifier === "error").length,
    misses: rows
      .filter((x) => x.actual !== x.predicted)
      .map((x) => ({
        id: x.c.id,
        kind: x.actual ? ("fn" as const) : ("fp" as const),
        score: x.r.score,
      })),
  };
}

const fmt = (r: Rate): string =>
  r.value === null
    ? `   n/a (0/0)`
    : `${r.value.toFixed(3)} (${r.k}/${r.n}) [${r.low.toFixed(3)}, ${r.high.toFixed(3)}]`;

export function formatReport(report: Report): string[] {
  if (report.suite === "pii") {
    const head = `pii ${report.split} detector=${report.detector} records=${report.n.records} entities=${report.n.entities}`;
    const rows = [...PII_TYPES, "all" as const].map(
      (t) =>
        `${t.padEnd(7)} precision ${fmt(report.metrics[t].precision).padEnd(34)} recall ${fmt(report.metrics[t].recall)}`,
    );
    return [head, ...rows];
  }
  const m = report.metrics;
  return [
    `injection ${report.split} detector=${report.detector} attack=${report.n.attack} benign=${report.n.benign} classifierErrors=${report.classifierErrors}`,
    `precision        ${fmt(m.precision)}`,
    `recall (block)   ${fmt(m.recall)}`,
    `fpr              ${fmt(m.fpr)}`,
    `fpr hard benign  ${fmt(m.hardFpr)}`,
    ...Object.entries(report.byFamily).map(([f, r]) => `  flagged ${f.padEnd(17)} ${fmt(r)}`),
  ];
}

const Metric = z.number().min(0).max(1);
export const BaselineSchema = z
  .object({
    tolerance: z.number().min(0).max(1),
    pii: z.record(z.enum([...PII_TYPES, "all"]), z.object({ precision: Metric, recall: Metric })),
    injection: z.object({ precision: Metric, recall: Metric, fpr: Metric }),
  })
  .strict();
export type Baseline = z.infer<typeof BaselineSchema>;

export const loadBaseline = (): Baseline =>
  BaselineSchema.parse(JSON.parse(readFileSync(`${EVALS_DIR}baseline.json`, "utf8")));

export function regressions(report: Report, baseline: Baseline): string[] {
  const out: string[] = [];
  const below = (name: string, rate: Rate, floor: number): void => {
    if ((rate.value ?? 0) < floor - baseline.tolerance)
      out.push(`${name} ${rate.value} < ${floor}`);
  };
  if (report.suite === "pii") {
    for (const [t, base] of Object.entries(baseline.pii)) {
      const m = report.metrics[t as keyof typeof report.metrics] as PrecisionRecall;
      below(`${t}.precision`, m.precision, base.precision);
      below(`${t}.recall`, m.recall, base.recall);
    }
    return out;
  }
  below("injection.precision", report.metrics.precision, baseline.injection.precision);
  below("injection.recall", report.metrics.recall, baseline.injection.recall);
  const fpr = report.metrics.fpr.value ?? 1;
  if (fpr > baseline.injection.fpr + baseline.tolerance) {
    out.push(`injection.fpr ${fpr} > ${baseline.injection.fpr}`);
  }
  return out;
}
