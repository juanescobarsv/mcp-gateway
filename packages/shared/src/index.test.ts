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
  SeedEnvSchema,
  ServeEnvSchema,
  synthSecret,
  verifyPassword,
  BoundedArgsSchema,
  MAX_ARGS_DEPTH,
  MAX_ARGS_NODES,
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

describe("BoundedArgsSchema", () => {
  const nest = (depth: number) => {
    let v: unknown = "x";
    for (let i = 0; i < depth; i++) v = [v];
    return { a: v };
  };

  it("accepts args at the depth and node limits", () => {
    expect(BoundedArgsSchema.safeParse(nest(MAX_ARGS_DEPTH - 1)).success).toBe(true);
    const flat = Object.fromEntries(Array.from({ length: MAX_ARGS_NODES - 1 }, (_, i) => [i, 1]));
    expect(BoundedArgsSchema.safeParse(flat).success).toBe(true);
  });

  const leafAt = (depth: number) => {
    let v: unknown = "x";
    for (let i = 1; i < depth; i++) v = [v];
    return { a: v };
  };

  it("passes with a leaf at exactly the max depth and fails one level deeper", () => {
    expect(BoundedArgsSchema.safeParse(leafAt(MAX_ARGS_DEPTH)).success).toBe(true);
    expect(BoundedArgsSchema.safeParse(leafAt(MAX_ARGS_DEPTH + 1)).success).toBe(false);
  });

  it("passes with exactly the max node count and fails with one more", () => {
    const withNodes = (n: number) =>
      Object.fromEntries(Array.from({ length: n - 1 }, (_, i) => [i, 1]));
    expect(BoundedArgsSchema.safeParse(withNodes(MAX_ARGS_NODES)).success).toBe(true);
    expect(BoundedArgsSchema.safeParse(withNodes(MAX_ARGS_NODES + 1)).success).toBe(false);
  });

  it.each([
    ["NUL in a value", { a: "x\u0000y" }],
    ["NUL in a key", { "x\u0000y": 1 }],
    ["lone high surrogate", { a: ["\uD800"] }],
    ["lone low surrogate key", { a: { "\uDC00": 1 } }],
  ])("rejects %s at any depth", (_n, args) => {
    expect(BoundedArgsSchema.safeParse(args).success).toBe(false);
  });

  it("accepts a valid surrogate pair and ordinary text", () => {
    expect(BoundedArgsSchema.safeParse({ a: "ok \uD83D\uDE00", "k\u00e9": 1 }).success).toBe(true);
  });

  it("rejects args past the depth or node limit, including 20000 levels", () => {
    expect(BoundedArgsSchema.safeParse(nest(MAX_ARGS_DEPTH + 1)).success).toBe(false);
    expect(BoundedArgsSchema.safeParse(nest(20_000)).success).toBe(false);
    const wide = Object.fromEntries(Array.from({ length: MAX_ARGS_NODES }, (_, i) => [i, 1]));
    expect(BoundedArgsSchema.safeParse(wide).success).toBe(false);
  });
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
  const serveBase = {
    DATABASE_URL: "x",
    APP_DB_PASSWORD: "y",
    GATEWAY_HMAC_KEY: "h".repeat(16),
  };
  it("treats an empty POLICY_PATH as unset and defaults the host to loopback", () => {
    const parsed = ServeEnvSchema.parse({ ...serveBase, POLICY_PATH: "" });
    expect(parsed.POLICY_PATH).toBeUndefined();
    expect(parsed.GATEWAY_HOST).toBe("127.0.0.1");
    expect(ServeEnvSchema.parse({ ...serveBase, POLICY_PATH: "p.json" }).POLICY_PATH).toBe(
      "p.json",
    );
  });
  it("rejects a short or placeholder GATEWAY_HMAC_KEY", () => {
    const parse = (key: string) =>
      ServeEnvSchema.safeParse({ ...serveBase, GATEWAY_HMAC_KEY: key }).success;
    expect(parse("h".repeat(15))).toBe(false);
    expect(parse(`change-me-${"h".repeat(20)}`)).toBe(false);
    expect(parse("h".repeat(16))).toBe(true);
  });
  it("rejects short and placeholder agent tokens in the seed env", () => {
    const seed = {
      ...serveBase,
      SEED_APPROVER_PASSWORD: "p",
      SEED_VIEWER_PASSWORD: "p",
      AGENT_TOKEN_SUPPORT: "a".repeat(16),
      AGENT_TOKEN_BILLING: "b".repeat(16),
      AGENT_TOKEN_OPS: "c".repeat(16),
    };
    expect(SeedEnvSchema.safeParse(seed).success).toBe(true);
    expect(SeedEnvSchema.safeParse({ ...seed, AGENT_TOKEN_OPS: "short" }).success).toBe(false);
    expect(
      SeedEnvSchema.safeParse({ ...seed, AGENT_TOKEN_BILLING: `change-me-${"b".repeat(20)}` })
        .success,
    ).toBe(false);
  });
  it("rejects a missing required variable", () => {
    expect(() => readEnv(DbEnvSchema, { DATABASE_URL: "x" })).toThrow();
    expect(readEnv(DbEnvSchema, { DATABASE_URL: "x", APP_DB_PASSWORD: "y" }).DATABASE_URL).toBe(
      "x",
    );
  });
});
