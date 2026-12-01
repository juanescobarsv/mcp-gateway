import { describe, expect, it } from "vitest";
import type { Span } from "../redact/index.js";
import { matchSpans, scoreBinary, scorePii, wilson } from "./score.js";

const gold: Span[] = [
  { type: "email", start: 0, end: 10 },
  { type: "phone", start: 20, end: 32 },
  { type: "ssn", start: 40, end: 51 },
  { type: "card", start: 60, end: 79 },
  { type: "apiKey", start: 90, end: 130 },
];

describe("wilson", () => {
  it.each([
    [0, 10, 0, 0, 0.2775],
    [10, 10, 1, 0.7225, 1],
    [5, 10, 0.5, 0.2366, 0.7634],
  ])("k=%i n=%i", (k, n, value, low, high) => {
    expect(wilson(k, n)).toEqual({ k, n, value, low, high });
  });

  it("reports no value for n=0", () => {
    expect(wilson(0, 0)).toEqual({ k: 0, n: 0, value: null, low: 0, high: 1 });
  });
});

describe("scorePii", () => {
  it("perfect predictions give 1.0 for every type", () => {
    const m = scorePii([{ gold, pred: gold }]);
    for (const t of ["email", "phone", "ssn", "card", "apiKey", "all"] as const) {
      expect(m[t].precision.value).toBe(1);
      expect(m[t].recall.value).toBe(1);
    }
    expect(m.all.recall.n).toBe(5);
  });

  it("all missed gives recall 0 and no precision", () => {
    const m = scorePii([{ gold, pred: [] }]);
    expect(m.all.recall).toMatchObject({ k: 0, n: 5, value: 0 });
    expect(m.email.recall.value).toBe(0);
    expect(m.all.precision.value).toBeNull();
  });

  it("counts a span only when the same type fully covers it", () => {
    const c = matchSpans(gold.slice(0, 2), [
      { type: "email", start: 0, end: 9 },
      { type: "ssn", start: 20, end: 32 },
    ]);
    expect(c.email).toEqual({ tp: 0, pred: 1, gold: 1 });
    expect(c.phone).toEqual({ tp: 0, pred: 0, gold: 1 });
    expect(c.ssn).toEqual({ tp: 0, pred: 1, gold: 0 });
    const wider = matchSpans(gold.slice(0, 1), [{ type: "email", start: 0, end: 12 }]);
    expect(wider.email.tp).toBe(1);
  });
});

describe("scoreBinary", () => {
  const actual = [true, true, false, false];

  it("perfect predictions give precision and recall 1 and fpr 0", () => {
    const s = scoreBinary(actual.map((a) => ({ actual: a, predicted: a })));
    expect([s.precision.value, s.recall.value, s.fpr.value]).toEqual([1, 1, 0]);
  });

  it("all missed gives recall 0", () => {
    const s = scoreBinary(actual.map((a) => ({ actual: a, predicted: false })));
    expect(s.recall).toMatchObject({ k: 0, n: 2, value: 0 });
    expect(s.fpr.value).toBe(0);
  });

  it("flagging everything gives fpr 1", () => {
    const s = scoreBinary(actual.map((a) => ({ actual: a, predicted: true })));
    expect([s.precision.value, s.recall.value, s.fpr.value]).toEqual([0.5, 1, 1]);
  });
});
