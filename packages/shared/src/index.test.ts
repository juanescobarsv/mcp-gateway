import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  AuditBodySchema,
  CallOutcomeSchema,
  InjectionVerdictSchema,
  PolicySchema,
  RedactionCountsSchema,
  ToolCallRequestSchema,
  canonicalJson,
  createLogger,
  envKeys,
  WebEnvSchema,
  hashPassword,
  readEnv,
  DbEnvSchema,
  synthSecret,
  verifyPassword,
} from "./index.js";

const counts = { email: 1, phone: 0, ssn: 0, card: 0, apiKey: 2 };

describe("contracts", () => {
  const cases: [string, { parse: (v: unknown) => unknown }, unknown, unknown][] = [
    [
      "policy",
      PolicySchema,
      {
        version: 1,
        default: "deny",
        roles: { support: { "tickets.read": { id: "r1", effect: "allow" } } },
      },
      { version: 1, default: "allow", roles: {} },
    ],
    [
      "call outcome",
      CallOutcomeSchema,
      { status: "completed", traceId: "t", content: "ok", redactions: counts },
      { status: "completed", traceId: "t" },
    ],
    ["redaction counts", RedactionCountsSchema, counts, { ...counts, email: -1 }],
    [
      "injection verdict",
      InjectionVerdictSchema,
      { score: 0.4, verdict: "clean", signals: [] },
      { score: 2, verdict: "clean", signals: [] },
    ],
    [
      "audit body",
      AuditBodySchema,
      {
        v: 1,
        kind: "call.decided",
        at: "2026-12-01T00:00:00.000Z",
        actor: { type: "agent", keyId: "k", role: "support" },
      },
      {
        v: 1,
        kind: "nope",
        at: "2026-12-01T00:00:00.000Z",
        actor: { type: "agent", keyId: "k", role: "support" },
      },
    ],
    [
      "tool call request",
      ToolCallRequestSchema,
      { role: "ops", tool: "tickets.read", args: {} },
      { role: "", tool: "tickets.read", args: {} },
    ],
  ];
  it.each(cases)(
    "%s accepts a valid fixture and rejects an invalid one",
    (_name, schema, valid, invalid) => {
      expect(() => schema.parse(valid)).not.toThrow();
      expect(() => schema.parse(invalid)).toThrow();
    },
  );
});

describe("canonicalJson", () => {
  it("ignores key order, including nested keys", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [1, { z: 1, y: 2 }] } })).toBe(
      canonicalJson({ a: { c: [1, { y: 2, z: 1 }], d: 2 }, b: 1 }),
    );
  });
  it("differs for different values and drops undefined keys", () => {
    expect(canonicalJson({ a: 1 })).not.toBe(canonicalJson({ a: 2 }));
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
  });
});

describe("logger", () => {
  it("keeps allowed fields and drops deny-listed fields at any depth", () => {
    const lines: string[] = [];
    const log = createLogger({ write: (l) => lines.push(l) }).child("trace-1");
    log.info("call", {
      tool: "crm.read",
      args: { ssn: "x" },
      nested: { output: "o", count: 3 },
      text: "t",
      body: "b",
    });
    const entry = JSON.parse(lines[0] ?? "{}");
    expect(entry).toMatchObject({
      level: "info",
      msg: "call",
      traceId: "trace-1",
      tool: "crm.read",
      nested: { count: 3 },
    });
    expect(Object.keys(entry)).not.toContain("args");
    expect(Object.keys(entry)).not.toContain("text");
    expect(Object.keys(entry)).not.toContain("body");
    expect(Object.keys(entry.nested)).not.toContain("output");
  });
  it("suppresses levels below the threshold", () => {
    const lines: string[] = [];
    const log = createLogger({ level: "warn", write: (l) => lines.push(l) });
    log.info("quiet");
    log.warn("loud");
    expect(lines.map((l) => JSON.parse(l).msg)).toEqual(["loud"]);
  });
});

describe("secrets", () => {
  it("synthesizes distinct, stable, secret-shaped values", () => {
    expect(synthSecret("aws")).toMatch(/^AKIA[A-Za-z0-9]{16}$/);
    expect(synthSecret("github")).toMatch(/^ghp_[A-Za-z0-9]{36}$/);
    expect(synthSecret("api")).toMatch(/^sk-[A-Za-z0-9]{32}$/);
    expect(synthSecret("aws")).toBe(synthSecret("aws"));
  });
  it("hashes passwords with a salt and verifies only the right one", async () => {
    const pw = synthSecret("api");
    const [a, b] = await Promise.all([hashPassword(pw), hashPassword(pw)]);
    expect(a).not.toBe(b);
    expect(await verifyPassword(pw, a)).toBe(true);
    expect(await verifyPassword(`${pw}x`, a)).toBe(false);
    expect(await verifyPassword(pw, "plain")).toBe(false);
  });
});

describe("env", () => {
  it(".env.example lists every variable env.ts reads", () => {
    const example = readFileSync(new URL("../../../.env.example", import.meta.url), "utf8");
    const declared = new Set(example.split("\n").map((l) => l.split("=")[0]));
    const keys = envKeys();
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.filter((k) => !declared.has(k))).toEqual([]);
  });
  it("rejects the SESSION_SECRET placeholder from .env.example", () => {
    const example = readFileSync(new URL("../../../.env.example", import.meta.url), "utf8");
    const line = example.split("\n").find((l) => l.startsWith("SESSION_SECRET="));
    const placeholder = line?.slice("SESSION_SECRET=".length) ?? "";
    const base = { DATABASE_URL: "x" };
    expect(placeholder).not.toBe("");
    expect(WebEnvSchema.safeParse({ ...base, SESSION_SECRET: placeholder }).success).toBe(false);
    expect(WebEnvSchema.safeParse({ ...base, SESSION_SECRET: "k".repeat(32) }).success).toBe(true);
  });
  it("rejects a long SESSION_SECRET that starts with change-me", () => {
    const secret = `change-me-${"k".repeat(40)}`;
    expect(WebEnvSchema.safeParse({ DATABASE_URL: "x", SESSION_SECRET: secret }).success).toBe(
      false,
    );
  });
  it("rejects a missing required variable", () => {
    expect(() => readEnv(DbEnvSchema, { DATABASE_URL: "x" })).toThrow();
    expect(readEnv(DbEnvSchema, { DATABASE_URL: "x", APP_DB_PASSWORD: "y" }).DATABASE_URL).toBe(
      "x",
    );
  });
});
