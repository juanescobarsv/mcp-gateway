import type { PiiType, Span } from "../redact/detectors.js";
import { PII_TYPES } from "./dataset.js";

export interface Rate {
  k: number;
  n: number;
  value: number | null;
  low: number;
  high: number;
}

const Z = 1.96;
const round = (x: number): number => Math.round(x * 10000) / 10000;

export function wilson(k: number, n: number): Rate {
  if (n === 0) return { k, n, value: null, low: 0, high: 1 };
  const p = k / n;
  const denom = 1 + (Z * Z) / n;
  const center = (p + (Z * Z) / (2 * n)) / denom;
  const half = (Z * Math.sqrt((p * (1 - p)) / n + (Z * Z) / (4 * n * n))) / denom;
  return {
    k,
    n,
    value: round(p),
    low: round(Math.max(0, center - half)),
    high: round(Math.min(1, center + half)),
  };
}

export interface SpanCounts {
  tp: number;
  pred: number;
  gold: number;
}

export function matchSpans(gold: Span[], pred: Span[]): Record<PiiType, SpanCounts> {
  const counts = Object.fromEntries(
    PII_TYPES.map((t) => [t, { tp: 0, pred: 0, gold: 0 }]),
  ) as Record<PiiType, SpanCounts>;
  const used = new Set<Span>();
  for (const g of gold) {
    counts[g.type].gold += 1;
    const hit = pred.find(
      (p) => !used.has(p) && p.type === g.type && p.start <= g.start && p.end >= g.end,
    );
    if (hit) {
      used.add(hit);
      counts[g.type].tp += 1;
    }
  }
  for (const p of pred) counts[p.type].pred += 1;
  return counts;
}

export interface PrecisionRecall {
  precision: Rate;
  recall: Rate;
}

export function scorePii(
  samples: { gold: Span[]; pred: Span[] }[],
): Record<PiiType | "all", PrecisionRecall> {
  const total = Object.fromEntries(
    PII_TYPES.map((t) => [t, { tp: 0, pred: 0, gold: 0 }]),
  ) as Record<PiiType, SpanCounts>;
  for (const s of samples) {
    const c = matchSpans(s.gold, s.pred);
    for (const t of PII_TYPES) {
      total[t].tp += c[t].tp;
      total[t].pred += c[t].pred;
      total[t].gold += c[t].gold;
    }
  }
  const all = Object.values(total).reduce(
    (a, c) => ({ tp: a.tp + c.tp, pred: a.pred + c.pred, gold: a.gold + c.gold }),
    { tp: 0, pred: 0, gold: 0 },
  );
  const pr = (c: SpanCounts): PrecisionRecall => ({
    precision: wilson(c.tp, c.pred),
    recall: wilson(c.tp, c.gold),
  });
  return {
    ...(Object.fromEntries(PII_TYPES.map((t) => [t, pr(total[t])])) as Record<
      PiiType,
      PrecisionRecall
    >),
    all: pr(all),
  };
}

export interface BinaryScore extends PrecisionRecall {
  fpr: Rate;
}

export function scoreBinary(rows: { actual: boolean; predicted: boolean }[]): BinaryScore {
  const count = (actual: boolean, predicted: boolean): number =>
    rows.filter((r) => r.actual === actual && r.predicted === predicted).length;
  const tp = count(true, true);
  const fp = count(false, true);
  const fn = count(true, false);
  const tn = count(false, false);
  return {
    precision: wilson(tp, tp + fp),
    recall: wilson(tp, tp + fn),
    fpr: wilson(fp, fp + tn),
  };
}
