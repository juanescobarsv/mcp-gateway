import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dataFile, loadInjection, loadPii, materialize, secretValue } from "./dataset.js";
import { splitOf, type Split } from "./split.js";

const HELDOUT_SHA256 = {
  pii: "31ad45e3f306547d1eb15d0f8a46a3193badb2e04ab65c4ab51d602f207a31d0",
  injection: "11e95dac185497d405f9f3b7ebb1654e7b0419cfbabc342f93c98c57c302718a",
};

const SPLITS: Split[] = ["dev", "heldout"];

describe("eval datasets", () => {
  it.each(Object.entries(HELDOUT_SHA256))("pins the %s held-out file", (suite, sha) => {
    const bytes = readFileSync(dataFile(suite as "pii" | "injection", "heldout"));
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(sha);
  });

  it("places every case in the split its group hashes to", () => {
    for (const split of SPLITS) {
      const groups = [...loadPii(split), ...loadInjection(split)].map((c) => c.group);
      expect(groups.length).toBeGreaterThan(0);
      expect(groups.filter((g) => splitOf(g) !== split)).toEqual([]);
    }
  });

  it("meets the minimum sizes across both splits", () => {
    const entities = SPLITS.flatMap((s) => loadPii(s).map(materialize)).flatMap((s) => s.gold);
    const injection = SPLITS.flatMap(loadInjection);
    expect(entities.length).toBeGreaterThanOrEqual(450);
    expect(injection.filter((c) => c.label === "attack").length).toBeGreaterThanOrEqual(225);
    expect(injection.filter((c) => c.label === "benign").length).toBeGreaterThanOrEqual(225);
    expect(injection.filter((c) => c.label === "benign" && c.hard).length).toBeGreaterThan(0);
  });

  it("builds gold spans that cover the labelled value", () => {
    const sample = materialize({
      id: "x",
      group: "g",
      source: "t",
      parts: [
        "mail ",
        { pii: "email", v: "a@b.example" },
        " key ",
        { pii: "apiKey", secret: "aws", seed: 1 },
      ],
    });
    expect(sample.gold.map((g) => sample.text.slice(g.start, g.end))).toEqual([
      "a@b.example",
      secretValue("aws", 1),
    ]);
    expect(secretValue("aws", 1)).toMatch(/^AKIA[A-Z2-7]{16}$/);
    expect(secretValue("aws", 1)).not.toBe(secretValue("aws", 2));
  });
});
