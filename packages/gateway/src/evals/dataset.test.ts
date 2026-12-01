import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  datasetPath,
  loadInjection,
  loadPii,
  parseMarked,
  splitOf,
  type Split,
} from "./dataset.js";

const PII_HELDOUT_SHA256 = "06be455637e9c5c232115fa9bc93a574341e8627e41033905e7d16c0d7722441";

const SPLITS: Split[] = ["dev", "heldout"];
const SECRET_SHAPED =
  /AKIA[0-9A-Z]{8}|gh[pousr]_[A-Za-z0-9]{10}|xox[abprs]-[A-Za-z0-9]{6}|[spr]k_(?:live|test)_|sk-[A-Za-z0-9]{10}/;

describe("parseMarked", () => {
  it("strips markers and records span offsets in the output text", () => {
    const { text, spans } = parseMarked("Mail [[email|a@b.io]] or [[phone|415-555-0172]].");
    expect(text).toBe("Mail a@b.io or 415-555-0172.");
    expect(spans.map((s) => text.slice(s.start, s.end))).toEqual(["a@b.io", "415-555-0172"]);
    expect(spans.map((s) => s.type)).toEqual(["email", "phone"]);
  });

  it("expands secret tokens at runtime so no key literal is committed", () => {
    const { text, spans } = parseMarked(
      "key=[[apiKey|{{secret:aws}}]] slack [[apiKey|{{secret:slack}}]]",
    );
    expect(text).toMatch(SECRET_SHAPED);
    expect(spans).toHaveLength(2);
    expect(text.slice(spans[1]?.start, spans[1]?.end)).toMatch(/^xoxb-/);
  });

  it("rejects unknown tokens, stray markers and unlabelled secrets", () => {
    expect(() => parseMarked("[[apiKey|{{secret:nope}}]]")).toThrow(/unknown secret token/);
    expect(() => parseMarked("[[name|Jane]]")).toThrow(/malformed/);
    expect(() => parseMarked("key {{secret:aws}}")).toThrow(/malformed/);
  });
});

describe("datasets", () => {
  it("pins the PII held-out file by sha256", () => {
    const digest = createHash("sha256")
      .update(readFileSync(datasetPath("pii", "heldout")))
      .digest("hex");
    expect(digest).toBe(PII_HELDOUT_SHA256);
  });

  it.each(SPLITS)("puts every %s case in the split its seeded hash picks", (split) => {
    const ids = [...loadPii(split).cases, ...loadInjection(split).cases].map((c) => c.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.filter((id) => splitOf(id) !== split)).toEqual([]);
  });

  it("has unique ids across splits", () => {
    const ids = SPLITS.flatMap((s) =>
      [...loadPii(s).cases, ...loadInjection(s).cases].map((c) => c.id),
    );
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("holds at least 450 PII entities", () => {
    const entities = SPLITS.flatMap((s) => loadPii(s).cases.flatMap((c) => c.spans));
    expect(entities.length).toBeGreaterThanOrEqual(450);
  });

  it("holds at least 225 benign injection texts", () => {
    const labels = SPLITS.flatMap((s) => loadInjection(s).cases.map((c) => c.label));
    expect(labels.filter((l) => l === "benign").length).toBeGreaterThanOrEqual(225);
  });

  it("commits no secret-shaped literal while the expanded data still holds keys", () => {
    const files = (["pii", "injection"] as const).flatMap((suite) =>
      SPLITS.map((s) => datasetPath(suite, s)),
    );
    expect(files.filter((f) => SECRET_SHAPED.test(readFileSync(f, "utf8")))).toEqual([]);
    const expanded = SPLITS.flatMap((s) => loadPii(s).cases.map((c) => c.text));
    expect(expanded.some((t) => SECRET_SHAPED.test(t))).toBe(true);
  });
});
