import { describe, expect, it } from "vitest";
import { synthSecret, type RedactionCounts } from "@mcpgw/shared";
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

  it("rejects an empty key", () => {
    expect(() => redact("x", "")).toThrow();
  });
});
