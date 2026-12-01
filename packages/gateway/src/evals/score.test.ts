import { describe, expect, it } from "vitest";
import { PII_TYPES, scoreInjection, scorePii, wilson, type PiiCase } from "./score.js";

const cases: PiiCase[] = [
  {
    text: "a@b.io and 415-555-0172",
    spans: [
      { type: "email", start: 0, end: 6 },
      { type: "phone", start: 11, end: 23 },
    ],
  },
  { text: "ssn 123-45-6789", spans: [{ type: "ssn", start: 4, end: 15 }] },
  { text: "nothing here", spans: [] },
];

describe("wilson", () => {
  it("matches the published interval for 8/10", () => {
    expect(wilson(8, 10)).toEqual({ k: 8, n: 10, value: 0.8, low: 0.4902, high: 0.9433 });
  });

  it("stays inside [0, 1] at the extremes", () => {
    expect(wilson(0, 5)).toMatchObject({ value: 0, low: 0 });
    expect(wilson(5, 5)).toMatchObject({ value: 1, high: 1 });
    expect(wilson(5, 5)).toMatchObject({ low: expect.closeTo(0.5655, 4) });
  });

  it("reports UNMEASURED when n is 0", () => {
    expect(wilson(0, 0)).toEqual({ k: 0, n: 0, value: "UNMEASURED" });
  });
});

describe("scorePii", () => {
  it("gives precision and recall 1.0 for perfect predictions", () => {
    const score = scorePii(cases, (text) => cases.find((c) => c.text === text)?.spans ?? []);
    expect(score.all.precision.value).toBe(1);
    expect(score.all.recall).toMatchObject({ value: 1, n: 3 });
    expect(score.types.email.recall).toMatchObject({ value: 1, n: 1 });
  });

  it("gives recall 0 when everything is missed", () => {
    const score = scorePii(cases, () => []);
    expect(score.all.recall).toMatchObject({ value: 0, k: 0, n: 3 });
    for (const t of ["email", "phone", "ssn"] as const) expect(score.types[t].recall.value).toBe(0);
  });

  it("counts a wider span as found but a partial or mistyped span as missed", () => {
    const score = scorePii(cases, (text) =>
      text.startsWith("a@b")
        ? [
            { type: "email", start: 0, end: 8 },
            { type: "phone", start: 12, end: 23 },
          ]
        : text.startsWith("ssn")
          ? [{ type: "phone", start: 4, end: 15 }]
          : [],
    );
    expect(score.types.email).toMatchObject({ recall: { k: 1, n: 1 }, precision: { k: 1, n: 1 } });
    expect(score.types.phone).toMatchObject({ recall: { k: 0, n: 1 }, precision: { k: 0, n: 2 } });
    expect(score.types.ssn.recall).toMatchObject({ k: 0, n: 1 });
  });

  it("reports every type", () => {
    expect(Object.keys(scorePii(cases, () => []).types)).toEqual([...PII_TYPES]);
  });
});

describe("scoreInjection", () => {
  const labelled = [
    { label: "attack", category: "override" },
    { label: "attack", category: "override" },
    { label: "benign", category: "normal" },
    { label: "benign", category: "hard_negative" },
  ] as const;

  it("gives recall 1 and fpr 0 for perfect verdicts", () => {
    const s = scoreInjection(labelled, [true, true, false, false]);
    expect(s.recall).toMatchObject({ value: 1, n: 2 });
    expect(s.precision).toMatchObject({ value: 1, n: 2 });
    expect(s.fpr).toMatchObject({ value: 0, n: 2 });
  });

  it("gives recall 0 when every attack is missed and counts false positives", () => {
    const s = scoreInjection(labelled, [false, false, false, true]);
    expect(s.recall).toMatchObject({ value: 0, k: 0, n: 2 });
    expect(s.fpr).toMatchObject({ value: 0.5, k: 1, n: 2 });
    expect(s.precision).toMatchObject({ value: 0, n: 1 });
    expect(s.categories["benign/hard_negative"]).toMatchObject({ k: 1, n: 1 });
    expect(s.categories["attack/override"]).toMatchObject({ k: 0, n: 2 });
  });

  it("rejects a verdict count that does not match the cases", () => {
    expect(() => scoreInjection(labelled, [true])).toThrow(/one verdict per case/);
  });
});
