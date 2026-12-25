import { describe, expect, it } from "vitest";
import { synthSecret } from "@mcpgw/shared";
import { loadPii, materialize } from "../evals/dataset.js";
import { placeholderCuts } from "./json-numbers.js";
import { detect, redact } from "./redact.js";

const KEY = ["test", "hmac", "key"].join("-");
const chr = String.fromCodePoint;
const NB_HYPHEN = chr(0x2011);
const EN_DASH = chr(0x2013);
const EM_DASH = chr(0x2014);
const NB_SPACE = chr(0xa0);
const ZERO_WIDTH = chr(0x200b);
const BACKSLASH = chr(0x5c);

const SSN = "219-09-9999";
const VALUES: [string, string, string][] = [
  ["ssn", SSN, "[SSN_1]"],
  ["card", "4111111111111111", "[CARD_1]"],
  ["phone", "(415) 555-2671", "[PHONE_1]"],
  ["email", "ada@example.com", "[EMAIL_1]"],
  ["aws key", synthSecret("aws"), "[API_KEY_1]"],
  ["github key", synthSecret("github"), "[API_KEY_1]"],
  ["api key", synthSecret("api"), "[API_KEY_1]"],
];

describe("redact on serialized tool output", () => {
  for (const [name, value, placeholder] of VALUES) {
    for (const lead of ["\n", "\t", "\r\n", '"', "/", chr(8)]) {
      it(`${name} after ${JSON.stringify(lead)} leaves valid JSON without the value`, () => {
        const body = `first${lead}${value}${lead}last`;
        const out = redact(JSON.stringify({ body }), KEY).text;
        expect(JSON.parse(out)).toEqual({ body: `first${lead}${placeholder}${lead}last` });
      });
    }

    it(`${name} in JSON nested inside a JSON string`, () => {
      const inner = JSON.stringify({ body: `first\n${value}\nlast` });
      const out = redact(JSON.stringify({ payload: inner }), KEY).text;
      const { payload } = JSON.parse(out) as { payload: string };
      expect(JSON.parse(payload)).toEqual({ body: `first\n${placeholder}\nlast` });
    });
  }

  it("reads \\u escapes and several JSON parts joined together", () => {
    const escaped = `{"a":"x${BACKSLASH}u000a219${BACKSLASH}u002d09${BACKSLASH}u002d9999"}`;
    expect(redact(escaped, KEY).text).toBe(`{"a":"x${BACKSLASH}u000a[SSN_1]"}`);
    const parts = [1, 2].map((n) => JSON.stringify({ n, body: `x\n${SSN}` })).join("\n");
    expect(redact(parts, KEY).counts.ssn).toBe(2);
  });

  it("keeps the field name as context for a value without separators", () => {
    expect(redact(JSON.stringify({ ssn: "219099999" }), KEY).counts.ssn).toBe(1);
    expect(redact(JSON.stringify({ total: "219099999" }), KEY).counts.ssn).toBe(0);
  });

  it("replaces a bare number with a string, so the JSON stays valid", () => {
    const value = { order_id: 4155550123, card: 4111111111111111, list: [4155550123, 7], n: 7 };
    const expected = { order_id: "[PHONE_1]", card: "[CARD_1]", list: ["[PHONE_2]", 7], n: 7 };
    const pretty = JSON.stringify(value, null, 2);
    for (const text of [JSON.stringify(value), pretty]) {
      expect(JSON.parse(redact(text, KEY).text)).toEqual(expected);
      const mixed = redact(`Found 1 "order:\n${text}`, KEY).text;
      expect(JSON.parse(mixed.slice(mixed.indexOf("{")))).toEqual(expected);
    }
    for (const lead of ["Result: ", "[1] Result: ", 'A 5" pipe:\n', 'He said "ok": ']) {
      const inline = redact(`${lead}${JSON.stringify(value)}`, KEY).text;
      expect(JSON.parse(inline.slice(inline.indexOf("{"))), lead).toEqual(expected);
    }
    const float = redact('{"a":4155550123.5,"b":4155550123}', KEY).text;
    expect(JSON.parse(float)).toEqual({ a: "[PHONE_1]", b: "[PHONE_2]" });
  });

  it("does the same for JSON nested inside a JSON string", () => {
    let text = JSON.stringify({ order_id: 4155550123, n: 7 });
    for (let depth = 1; depth <= 3; depth++) {
      text = JSON.stringify({ payload: text });
      let out: unknown = redact(text, KEY).text;
      for (let i = 0; i < depth; i++)
        out = (JSON.parse(out as string) as { payload: string }).payload;
      expect(JSON.parse(out as string)).toEqual({ order_id: "[PHONE_1]", n: 7 });
    }
  });

  it("adds no quotes inside a string or in plain text", () => {
    const body = 'order: 4155550123, "ref": 4155550123, end';
    expect(JSON.parse(redact(JSON.stringify({ body }), KEY).text)).toEqual({
      body: 'order: [PHONE_1], "ref": "[PHONE_2]", end',
    });
    expect(redact("order: 4155550123, end", KEY).text).toBe("order: [PHONE_1], end");
  });

  it("finds bare numbers in 200 kB of quotes and digits in linear time", () => {
    for (const unit of ['"', `${BACKSLASH}"`, "4155550123,", '["']) {
      const text = `{"a":4155550123,${unit.repeat(200_000 / unit.length)}`;
      const last = { type: "phone" as const, start: text.length - 1, end: text.length };
      const start = performance.now();
      placeholderCuts(text, [{ type: "phone", start: 5, end: 15 }, last]);
      expect(performance.now() - start).toBeLessThan(200);
    }
  });

  it("counts the same on every dev record, raw and serialized", () => {
    const samples = loadPii("dev").map(materialize);
    expect(samples.length).toBeGreaterThan(200);
    for (const s of samples) {
      const raw = redact(s.text, KEY).counts;
      expect(redact(JSON.stringify({ body: s.text }), KEY).counts, s.id).toEqual(raw);
      expect(redact(JSON.stringify({ body: `x\n${s.text}` }), KEY).counts, s.id).toEqual(raw);
    }
  });
});

describe("redact on plain text that only looks escaped", () => {
  const body = "Q7x".repeat(8);
  it.each([
    ["rk_live key", ["rk_", "live_"].join("") + body, body],
    ["rk_test key", ["rk_", "test_"].join("") + body, body],
    ["labelled number", "tax id 219099999", "219099999"],
  ])("%s right after a literal backslash", (_, value, secret) => {
    for (const lead of [BACKSLASH, `C:${BACKSLASH}keys${BACKSLASH}`, BACKSLASH.repeat(2)]) {
      const result = redact(`see ${lead}${value} end`, KEY);
      expect(result.text).not.toContain(secret);
      expect(Object.values(result.counts).reduce((a, b) => a + b)).toBe(1);
    }
  });
});

describe("redact on Unicode separators and hidden characters", () => {
  it.each([
    ["ssn", ["219", "09", "9999"].join(NB_HYPHEN)],
    ["ssn", ["219", "09", "9999"].join(EN_DASH)],
    ["ssn", ["219", "09", "9999"].join(NB_SPACE)],
    ["ssn", "219.09.9999"],
    ["ssn", `219-${ZERO_WIDTH}09-9999`],
    ["card", ["4111", "1111", "1111", "1111"].join(NB_SPACE)],
    ["card", ["4111", "1111", "1111", "1111"].join(NB_HYPHEN)],
    ["card", "4111.1111.1111.1111"],
    ["card", "3782.822463.10005"],
    ["phone", ["415", "555", "2671"].join(NB_HYPHEN)],
    ["email", `ada${ZERO_WIDTH}@example.com`],
    ["email", `ada@exam${chr(0xad)}ple.com`],
    ["apiKey", synthSecret("github").replace(/(.{12})/, `$1${ZERO_WIDTH}`)],
  ] as const)("%s written as %j", (type, value) => {
    const result = redact(`before ${value} after`, KEY);
    expect(result.counts[type]).toBe(1);
    expect(result.text).toMatch(/^before \[[A-Z_]+_1\] after$/);
  });

  it("still finds a value that touches a dash or a hidden character", () => {
    for (const lead of [EM_DASH, EN_DASH, ZERO_WIDTH]) {
      expect(redact(`SSN${lead}${SSN}`, KEY).text).toContain("[SSN_1]");
    }
  });

  it("keeps offsets on the original text after shorter and longer escapes", () => {
    const input = `${ZERO_WIDTH}a${BACKSLASH}n${ZERO_WIDTH} ${SSN} b`;
    expect(detect(input).map((s) => input.slice(s.start, s.end))).toEqual([SSN]);
  });

  it("leaves long decimals and ordinary dashes alone", () => {
    const text = `ratio 37.77492950000001 pages 12${EN_DASH}19 v1.2.3 ${EM_DASH} done`;
    expect(redact(text, KEY).text).toBe(text);
  });

  it("scans 200 kB of backslashes, hidden characters and dashes in linear time", () => {
    for (const unit of [BACKSLASH, ZERO_WIDTH, NB_HYPHEN, `${BACKSLASH}n`]) {
      const start = performance.now();
      detect(unit.repeat(200_000 / unit.length));
      expect(performance.now() - start).toBeLessThan(1500);
    }
  });
});
