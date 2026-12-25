import { describe, expect, it } from "vitest";
import { synthSecret, type RedactionCounts } from "@mcpgw/shared";
import { findSpans, luhnValid } from "./detectors.js";
import { redact } from "./redact.js";

const KEY = ["test", "hmac", "key"].join("-");
const slack = ["xo", "xb-"].join("") + "1234567890-abcdefghij";
const stripe = ["sk_", "live_"].join("") + "Q7xQ7xQ7xQ7xQ7xQ7x";
const genericValue = "Q7x".repeat(8);

type Fixture = {
  type: keyof RedactionCounts;
  placeholder: string;
  positives: string[];
  negatives: string[];
};

const FIXTURES: Fixture[] = [
  {
    type: "email",
    placeholder: "[EMAIL_1]",
    positives: ["jane.doe@example.com", "a+tag@sub.example.co.uk", "ops_team@corp-mail.io"],
    negatives: ["user@localhost", "not an email @ all", "twitter handle @someone"],
  },
  {
    type: "phone",
    placeholder: "[PHONE_1]",
    positives: ["(415) 555-2671", "+1 415 555 2671", "+442071838750"],
    negatives: ["ORD-415-555-2671", "ORD4155552671", "000-555-1234"],
  },
  {
    type: "ssn",
    placeholder: "[SSN_1]",
    positives: ["123-45-6789", "219 09 9999", "078-05-1120"],
    negatives: ["000-12-3456", "666-12-3456", "923-12-3456", "123-00-4567", "123-45-0000"],
  },
  {
    type: "card",
    placeholder: "[CARD_1]",
    positives: ["4111111111111111", "5555 5555 5555 4444", "3782-822463-10005"],
    negatives: ["4111111111111112", "5555 5555 5555 4445", "1234567890123456"],
  },
  {
    type: "apiKey",
    placeholder: "[API_KEY_1]",
    positives: [
      synthSecret("aws"),
      synthSecret("github"),
      synthSecret("api"),
      slack,
      stripe,
      genericValue,
    ],
    negatives: ["AKIA short", "ghp_tooshort", "sk-short", "api_key=abc", "risk-assessment-key"],
  },
];

const ZERO: RedactionCounts = { email: 0, phone: 0, ssn: 0, card: 0, apiKey: 0 };

describe.each(FIXTURES)("$type", ({ type, placeholder, positives, negatives }) => {
  it.each(positives)("redacts %s", (value) => {
    const wrapped = value === genericValue ? `api_key=${value}` : value;
    const result = redact(`before ${wrapped} after`, KEY);
    expect(result.text).not.toContain(value);
    expect(result.text).toContain(placeholder);
    expect(result.counts).toEqual({ ...ZERO, [type]: 1 });
  });

  it.each(negatives)("keeps near-miss %s", (value) => {
    const result = redact(`note ${value} end`, KEY);
    expect(result.text).toBe(`note ${value} end`);
    expect(result.counts).toEqual(ZERO);
  });
});

describe("redact", () => {
  it("counts planted values per type and numbers placeholders", () => {
    const input = [
      "a@example.com b@example.com",
      "call (415) 555-2671",
      "ssn 123-45-6789",
      "card 4111 1111 1111 1111",
      `keys ${synthSecret("github")} ${slack}`,
    ].join("; ");
    const result = redact(input, KEY);
    expect(result.counts).toEqual({ email: 2, phone: 1, ssn: 1, card: 1, apiKey: 2 });
    expect(result.text).toContain("[EMAIL_1] [EMAIL_2]");
    expect(result.text).toContain("[API_KEY_1] [API_KEY_2]");
  });

  it("lets the longest match win on overlap", () => {
    const result = redact("mail 4155552671@example.com end", KEY);
    expect(result.text).toBe("mail [EMAIL_1] end");
    expect(result.counts).toEqual({ ...ZERO, email: 1 });
  });

  it("scans long input without an email-shaped backtracking blowup", () => {
    const start = performance.now();
    redact("a".repeat(100_000), KEY);
    expect(performance.now() - start).toBeLessThan(1500);
  }, 10_000);

  it("fingerprints deterministically per key and leaks no raw value", () => {
    const input = `mail jane.doe@example.com ssn 123-45-6789 key ${synthSecret("api")}`;
    const a = redact(input, KEY);
    expect(redact(input, KEY).fingerprint).toBe(a.fingerprint);
    expect(redact(input, KEY + "2").fingerprint).not.toBe(a.fingerprint);
    expect(a.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    const serialized = JSON.stringify(a);
    for (const raw of ["jane.doe@example.com", "123-45-6789", synthSecret("api")]) {
      expect(serialized).not.toContain(raw);
    }
  });

  it.each([
    ["call +44 20 7946 0958 today", { phone: 1 }],
    ["my social is 219099999 thanks", { ssn: 1 }],
    ['"ssn": "219099999"', { ssn: 1 }],
    ["order total 219099999 units", {}],
    ["part number 219-09-9999 back-ordered", {}],
    ["SKU 219-09-9999 and ssn 219-09-9999", { ssn: 1 }],
    ["Device IMEI 490154203237518", {}],
    ["card 4111111111111111 on file", { card: 1 }],
    [`token: ${["git", "hub_", "pat_"].join("")}${"Q7x".repeat(20)}`, { apiKey: 1 }],
    [`STRIPE_SECRET=${genericValue}`, { apiKey: 1 }],
    ["api_key: process.env.STRIPE_SECRET_KEY", {}],
    ["tax id 219099999 on file", { ssn: 1 }],
    [`key=${genericValue}`, { apiKey: 1 }],
  ])("context rules: %s", (input, expected) => {
    expect(redact(input, KEY).counts).toEqual({ ...ZERO, ...expected });
  });

  const card = "4111111111111111";
  it.each([
    [`Order ${card}`, "card"],
    ["card on order: 4111 1111 1111 1111", "card"],
    [`item: ${card}`, "card"],
    [`invoice # ${card}`, "card"],
    [`tracking ${card}`, "card"],
    [`payment ref ${card}`, "card"],
    [`Ref: ${card}`, "card"],
    [`serial ${card}`, "card"],
    [`model ${card}`, "card"],
    [`IMEI ${card}`, "card"],
    ["SSN on the order: 219-09-9999", "ssn"],
    ["customer ref 219-09-9999", "ssn"],
    ["serial: 219-09-9999", "ssn"],
    ["order no. 219-09-9999", "ssn"],
    ["item 219-09-9999", "ssn"],
    ["model 219-09-9999", "ssn"],
    [`api_key=import.meta.${"Q7x".repeat(6)}`, "apiKey"],
    [`api_key=os.environ.${"Q7x".repeat(6)}`, "apiKey"],
  ])("fails closed after an id-like word: %s", (input, type) => {
    expect(redact(input, KEY).counts).toEqual({ ...ZERO, [type]: 1 });
  });

  it.each([
    ["plain", (pad: string) => pad],
    ["ssn context", (pad: string) => `ssn is${pad}219099999`],
    ["key context", (pad: string) => `api_key:${pad}${genericValue}`],
  ])("scans 100 kB and 200 kB of whitespace in linear time: %s", (_, build) => {
    for (const size of [100_000, 200_000]) {
      const input = build(" ".repeat(size));
      const start = performance.now();
      findSpans(input);
      expect(performance.now() - start).toBeLessThan(200);
    }
  });

  it("keeps epoch timestamps in milliseconds, microseconds and nanoseconds", () => {
    const start = Date.UTC(2026, 11, 1);
    let luhnHits = 0;
    for (let i = 0; i < 2_000; i++) {
      const ms = String(start + i * 7_919);
      for (const digits of [ms, `${ms}000`, `${ms}000000`]) {
        if (luhnValid(digits)) luhnHits += 1;
        const text = JSON.stringify({ id: "T-1", createdAt: Number(ms), raw: digits });
        expect(redact(text, KEY).text).toBe(text);
      }
    }
    expect(luhnHits).toBeGreaterThan(300);
  });

  it.each([
    ["a compact date and time", "20261224103005"],
    ["an order id", "9000000000000001"],
    ["a 13-digit number that starts with 5", "5555555555554"],
  ])("keeps %s that passes the checksum", (_, digits) => {
    const near = [...Array(10).keys()].map((d) => digits.slice(0, -1) + d).find(luhnValid);
    expect(near).toBeDefined();
    expect(redact(`ref ${near} end`, KEY).text).toBe(`ref ${near} end`);
  });

  it.each([
    ["Visa", "4111111111111111"],
    ["Visa, 13 digits", "4222222222222"],
    ["Mastercard", "5555555555554444"],
    ["Mastercard, 2-series", "2223003122003222"],
    ["American Express", "378282246310005"],
    ["Discover", "6011111111111117"],
    ["Diners Club", "30569309025904"],
    ["JCB", "3530111333300000"],
    ["UnionPay", "6200000000000005"],
    ["Maestro", "6759649826438453"],
    ...(
      [
        ["Troy", "979200000000000"],
        ["RuPay, 81", "810000000000000"],
        ["RuPay, 82", "820000000000000"],
        ["JCB, 1800", "18000000000000"],
        ["JCB, 2131", "21310000000000"],
      ] as const
    ).map(([name, body]) => [
      name,
      [...Array(10).keys()].map((d) => `${body}${d}`).find(luhnValid) ?? "",
    ]),
  ])("still redacts a card number: %s", (_, card) => {
    expect(redact(`card ${card} end`, KEY).text).toBe("card [CARD_1] end");
  });

  it("keeps the digits after a decimal point", () => {
    const json = '{"lat": 37.4155550123,"at":[-122.4155550123, 0.4111111111111111]}';
    const pretty = JSON.stringify(JSON.parse(json), null, 2);
    for (const text of [
      json,
      pretty,
      `result: ${json}`,
      JSON.stringify({ text: json }),
      JSON.stringify({ text: JSON.stringify({ text: pretty }) }),
    ])
      expect(redact(text, KEY).text).toBe(text);
    expect(redact("1. 4155552671 2.(415) 555-2671", KEY).counts.phone).toBe(2);
  });

  it.each([
    ["1.4111111111111111", "1.[CARD_1]"],
    ["v2.378282246310005", "v2.[CARD_1]"],
    ["ref 7.2025550123", "ref 7.[PHONE_1]"],
    ["cards: 1.4111111111111111, 2.5555555555554444", "cards: 1.[CARD_1], 2.[CARD_2]"],
    ['{"note":"1.4111111111111111"}', '{"note":"1.[CARD_1]"}'],
    ['{"note": 1.4111111111111111 on file', '{"note": "[CARD_1]" on file'],
  ])("redacts a number after a digit and a dot outside a bare JSON number: %s", (text, out) => {
    expect(redact(text, KEY).text).toBe(out);
  });

  it("rejects an empty key", () => {
    expect(() => redact("x", "")).toThrow();
  });
});
