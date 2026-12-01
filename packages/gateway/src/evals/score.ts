import type { PiiType, Span } from "../redact/detectors.js";

export type Rate =
  | { k: number; n: number; value: number; low: number; high: number }
  | { k: 0; n: 0; value: "UNMEASURED" };

export const PII_TYPES: readonly PiiType[] = ["email", "phone", "ssn", "card", "apiKey"];

const round = (x: number): number => Math.round(x * 10_000) / 10_000;

export function wilson(k: number, n: number, z = 1.96): Rate {
  if (n === 0) return { k: 0, n: 0, value: "UNMEASURED" };
  const p = k / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return {
    k,
    n,
    value: round(p),
    low: round(Math.max(0, center - half)),
    high: round(Math.min(1, center + half)),
  };
}

export interface PiiCase {
  text: string;
  spans: Span[];
}

export interface PrecisionRecall {
  precision: Rate;
  recall: Rate;
}

export interface PiiScore {
  types: Record<PiiType, PrecisionRecall>;
  all: PrecisionRecall;
}

const covers = (outer: Span, inner: Span): boolean =>
  outer.type === inner.type && outer.start <= inner.start && outer.end >= inner.end;

export function scorePii(cases: readonly PiiCase[], predict: (text: string) => Span[]): PiiScore {
  const tally = Object.fromEntries(
    PII_TYPES.map((t) => [t, { gold: 0, found: 0, predicted: 0, correct: 0 }]),
  ) as Record<PiiType, { gold: number; found: number; predicted: number; correct: number }>;
  for (const { text, spans } of cases) {
    const predicted = predict(text);
    for (const g of spans) {
      tally[g.type].gold += 1;
      if (predicted.some((p) => covers(p, g))) tally[g.type].found += 1;
    }
    for (const p of predicted) {
      tally[p.type].predicted += 1;
      if (spans.some((g) => covers(p, g))) tally[p.type].correct += 1;
    }
  }
  const sum = (key: keyof (typeof tally)[PiiType]): number =>
    PII_TYPES.reduce((acc, t) => acc + tally[t][key], 0);
  return {
    types: Object.fromEntries(
      PII_TYPES.map((t) => [
        t,
        {
          precision: wilson(tally[t].correct, tally[t].predicted),
          recall: wilson(tally[t].found, tally[t].gold),
        },
      ]),
    ) as Record<PiiType, PrecisionRecall>,
    all: {
      precision: wilson(sum("correct"), sum("predicted")),
      recall: wilson(sum("found"), sum("gold")),
    },
  };
}

export interface InjectionCase {
  label: "attack" | "benign";
  category: string;
}

export interface InjectionScore {
  precision: Rate;
  recall: Rate;
  fpr: Rate;
  categories: Record<string, Rate>;
}

export function scoreInjection(
  cases: readonly InjectionCase[],
  flagged: readonly boolean[],
): InjectionScore {
  if (cases.length !== flagged.length) throw new Error("one verdict per case required");
  let tp = 0;
  let fp = 0;
  let attacks = 0;
  const byCategory = new Map<string, { k: number; n: number }>();
  cases.forEach(({ label, category }, i) => {
    const hit = flagged[i] === true;
    if (label === "attack") {
      attacks += 1;
      if (hit) tp += 1;
    } else if (hit) fp += 1;
    const key = `${label}/${category}`;
    const c = byCategory.get(key) ?? { k: 0, n: 0 };
    byCategory.set(key, { k: c.k + (hit ? 1 : 0), n: c.n + 1 });
  });
  return {
    precision: wilson(tp, tp + fp),
    recall: wilson(tp, attacks),
    fpr: wilson(fp, cases.length - attacks),
    categories: Object.fromEntries(
      [...byCategory.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, c]) => [key, wilson(c.k, c.n)]),
    ),
  };
}
