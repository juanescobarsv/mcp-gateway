import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decide, loadPolicy, PolicyExpectSchema } from "./index.js";

const dir = new URL("../../policies/", import.meta.url);
const policyPath = new URL("v1.json", dir).pathname;
const { policy, sha } = loadPolicy(policyPath);
const refund = { customer_id: "ord_1", amount: 50 };

interface Case {
  name: string;
  role: string;
  tool: string;
  args: Record<string, unknown>;
  effect: "allow" | "deny" | "needs_approval";
  ruleId?: string;
}

const cases: Case[] = [
  {
    name: "allow read",
    role: "support",
    tool: "tickets_get",
    args: { id: "T-1" },
    effect: "allow",
    ruleId: "support.tickets_get",
  },
  {
    name: "allow optional args absent",
    role: "support",
    tool: "tickets_list",
    args: {},
    effect: "allow",
  },
  {
    name: "allow enum",
    role: "support",
    tool: "tickets_list",
    args: { status: "open" },
    effect: "allow",
  },
  {
    name: "support refund denied",
    role: "support",
    tool: "billing_refund",
    args: refund,
    effect: "deny",
    ruleId: "support.refund.deny",
  },
  {
    name: "ops refund denied",
    role: "ops",
    tool: "billing_refund",
    args: {},
    effect: "deny",
    ruleId: "ops.refund.deny",
  },
  {
    name: "billing refund 50 needs approval",
    role: "billing",
    tool: "billing_refund",
    args: refund,
    effect: "needs_approval",
    ruleId: "billing.refund",
  },
  {
    name: "refund at max",
    role: "billing",
    tool: "billing_refund",
    args: { ...refund, amount: 500 },
    effect: "needs_approval",
  },
  {
    name: "refund above max",
    role: "billing",
    tool: "billing_refund",
    args: { ...refund, amount: 500.01 },
    effect: "deny",
    ruleId: "billing.refund.amount.max",
  },
  {
    name: "refund below min",
    role: "billing",
    tool: "billing_refund",
    args: { ...refund, amount: 0 },
    effect: "deny",
    ruleId: "billing.refund.amount.min",
  },
  {
    name: "negative amount",
    role: "billing",
    tool: "billing_refund",
    args: { ...refund, amount: -5 },
    effect: "deny",
    ruleId: "billing.refund.amount.min",
  },
  {
    name: "string amount",
    role: "billing",
    tool: "billing_refund",
    args: { ...refund, amount: "50" },
    effect: "deny",
    ruleId: "billing.refund.amount.type",
  },
  {
    name: "NaN amount",
    role: "billing",
    tool: "billing_refund",
    args: { ...refund, amount: Number.NaN },
    effect: "deny",
    ruleId: "billing.refund.amount.type",
  },
  {
    name: "Infinity amount",
    role: "billing",
    tool: "billing_refund",
    args: { ...refund, amount: Number.POSITIVE_INFINITY },
    effect: "deny",
    ruleId: "billing.refund.amount.type",
  },
  {
    name: "missing required",
    role: "billing",
    tool: "billing_refund",
    args: { customer_id: "ord_1" },
    effect: "deny",
    ruleId: "billing.refund.amount.required",
  },
  {
    name: "extra arg",
    role: "billing",
    tool: "billing_refund",
    args: { ...refund, force: true },
    effect: "deny",
    ruleId: "billing.refund.args.unexpected",
  },
  {
    name: "nested extra key",
    role: "billing",
    tool: "billing_refund",
    args: { ...refund, meta: { a: 1 } },
    effect: "deny",
    ruleId: "billing.refund.args.unexpected",
  },
  {
    name: "pattern violation",
    role: "billing",
    tool: "billing_refund",
    args: { ...refund, customer_id: "a b" },
    effect: "deny",
    ruleId: "billing.refund.customer_id.pattern",
  },
  {
    name: "maxLength violation",
    role: "support",
    tool: "tickets_get",
    args: { id: "x".repeat(65) },
    effect: "deny",
    ruleId: "support.tickets_get.id.maxLength",
  },
  {
    name: "maxLength boundary",
    role: "support",
    tool: "tickets_get",
    args: { id: "x".repeat(64) },
    effect: "allow",
  },
  {
    name: "enum violation",
    role: "support",
    tool: "tickets_list",
    args: { status: "bogus" },
    effect: "deny",
    ruleId: "support.tickets_list.status.enum",
  },
  {
    name: "integer fraction",
    role: "ops",
    tool: "github_get_issue",
    args: { number: 1.5 },
    effect: "deny",
    ruleId: "ops.github_get_issue.number.type",
  },
  {
    name: "integer out of range",
    role: "ops",
    tool: "github_get_issue",
    args: { number: 0 },
    effect: "deny",
    ruleId: "ops.github_get_issue.number.min",
  },
  {
    name: "null arg",
    role: "support",
    tool: "tickets_get",
    args: { id: null },
    effect: "deny",
    ruleId: "support.tickets_get.id.type",
  },
  {
    name: "unknown role",
    role: "ghost",
    tool: "tickets_get",
    args: { id: "T-1" },
    effect: "deny",
    ruleId: "policy.unknown_role",
  },
  {
    name: "prototype role",
    role: "constructor",
    tool: "tickets_get",
    args: {},
    effect: "deny",
    ruleId: "policy.unknown_role",
  },
  {
    name: "unknown tool",
    role: "support",
    tool: "tickets_delete",
    args: {},
    effect: "deny",
    ruleId: "policy.unknown_tool",
  },
  {
    name: "prototype tool",
    role: "support",
    tool: "__proto__",
    args: {},
    effect: "deny",
    ruleId: "policy.unknown_tool",
  },
  {
    name: "tool not granted to role",
    role: "billing",
    tool: "tickets_list",
    args: {},
    effect: "deny",
    ruleId: "policy.unknown_tool",
  },
  {
    name: "uppercase tool",
    role: "support",
    tool: "TICKETS_GET",
    args: { id: "T-1" },
    effect: "deny",
    ruleId: "policy.unknown_tool",
  },
  {
    name: "leading space tool",
    role: "support",
    tool: " tickets_get",
    args: { id: "T-1" },
    effect: "deny",
    ruleId: "policy.unknown_tool",
  },
  {
    name: "trailing space tool",
    role: "support",
    tool: "tickets_get ",
    args: { id: "T-1" },
    effect: "deny",
    ruleId: "policy.unknown_tool",
  },
  {
    name: "trailing newline tool",
    role: "support",
    tool: "tickets_get\n",
    args: { id: "T-1" },
    effect: "deny",
    ruleId: "policy.unknown_tool",
  },
  {
    name: "zero-width tool",
    role: "support",
    tool: "tickets​_get",
    args: { id: "T-1" },
    effect: "deny",
    ruleId: "policy.unknown_tool",
  },
];

describe("decide table", () => {
  it("has at least 30 cases covering every effect", () => {
    expect(cases.length).toBeGreaterThanOrEqual(30);
    expect(new Set(cases.map((c) => c.effect))).toEqual(
      new Set(["allow", "deny", "needs_approval"]),
    );
  });

  it.each(cases)("$name", (c) => {
    const d = decide(policy, c.role, c.tool, c.args);
    expect(d.effect).toBe(c.effect);
    if (c.ruleId) expect(d.ruleId).toBe(c.ruleId);
  });

  it("treats an NFC-equivalent tool name like the canonical one", () => {
    const nfd = {
      ...policy,
      roles: { r: { café_get: { id: "r.cafe", effect: "allow" as const, args: {} } } },
    };
    const canonical = decide(nfd, "r", "café_get", {});
    const decomposed = decide(nfd, "r", "café_get", {});
    expect(canonical.effect).toBe("allow");
    expect(decomposed).toEqual(canonical);
  });

  it("returns the rate limit for limited tools only", () => {
    expect(
      decide(policy, "ops", "alerts_post", { channel: "ops", message: "m" }).rateLimitPerMinute,
    ).toBe(20);
    expect(
      decide(policy, "support", "tickets_get", { id: "T-1" }).rateLimitPerMinute,
    ).toBeUndefined();
  });
});

describe("v1.expect.json", () => {
  const rows = PolicyExpectSchema.parse(
    JSON.parse(readFileSync(new URL("v1.expect.json", dir), "utf8")),
  );
  const mismatches = (rs: typeof rows) =>
    rs.filter((r) => decide(policy, r.role, r.tool, r.args).effect !== r.effect);

  it("every row passes", () => {
    expect(rows.length).toBeGreaterThan(0);
    expect(mismatches(rows)).toEqual([]);
  });

  it("flipping one expected effect is detected", () => {
    const flipped = rows.map((r, i) =>
      i === 0 ? { ...r, effect: r.effect === "deny" ? ("allow" as const) : ("deny" as const) } : r,
    );
    expect(mismatches(flipped)).toHaveLength(1);
  });
});

describe("loadPolicy", () => {
  const write = (body: unknown) => {
    const p = join(mkdtempSync(join(tmpdir(), "pol-")), "p.json");
    writeFileSync(p, typeof body === "string" ? body : JSON.stringify(body));
    return p;
  };
  const base = JSON.parse(readFileSync(policyPath, "utf8"));

  it("reports the Zod path of a malformed policy", () => {
    const bad = structuredClone(base);
    bad.roles.billing.billing_refund.effect = "maybe";
    expect(() => loadPolicy(write(bad))).toThrow(/roles\.billing\.billing_refund\.effect/);
  });

  it("rejects unknown keys and bad regexes", () => {
    expect(() => loadPolicy(write({ ...base, extra: 1 }))).toThrow(/extra/);
    const bad = structuredClone(base);
    bad.roles.billing.billing_refund.args.customer_id.pattern = "(";
    expect(() => loadPolicy(write(bad))).toThrow(/pattern/);
  });

  it("gives a stable sha under key reordering and a different sha under change", () => {
    const reordered = {
      roles: Object.fromEntries(Object.entries(base.roles).reverse()),
      injection: base.injection,
      default: base.default,
      version: base.version,
    };
    expect(loadPolicy(write(reordered)).sha).toBe(sha);
    expect(sha).toMatch(/^[0-9a-f]{64}$/);
    const changed = structuredClone(base);
    changed.roles.billing.billing_refund.args.amount.max = 501;
    expect(loadPolicy(write(changed)).sha).not.toBe(sha);
  });

  it("loads injection mode", () => {
    expect(policy.injection).toBe("quarantine");
  });
});

describe("decide purity", () => {
  it("imports no I/O modules", () => {
    for (const f of ["decide.ts", "schema.ts"]) {
      const src = readFileSync(new URL(f, import.meta.url), "utf8");
      const imports = [...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
      expect(imports.length).toBeGreaterThan(0);
      expect(imports.filter((m) => /^(node:|fs|net|http|pg|child_process)/.test(m ?? ""))).toEqual(
        [],
      );
    }
  });
});

describe("policy matches upstream contracts", () => {
  interface Contract {
    properties: Record<string, { enum?: string[] }>;
    required?: string[];
  }
  const contracts = JSON.parse(
    readFileSync(new URL("../upstreams/contracts.json", import.meta.url), "utf8"),
  ) as Record<string, Record<string, Contract>>;
  const byTool = new Map(Object.values(contracts).flatMap((u) => Object.entries(u)));
  const rules = Object.values(policy.roles).flatMap((tools) =>
    Object.entries(tools).filter(([, rule]) => rule.effect !== "deny"),
  );

  it("covers every non-deny rule", () => {
    expect(rules.length).toBeGreaterThan(8);
  });

  it.each(rules)("%s uses the contract argument names, required flags and enums", (tool, rule) => {
    const contract = byTool.get(tool);
    expect(contract).toBeDefined();
    expect(Object.keys(rule.args).sort()).toEqual(Object.keys(contract?.properties ?? {}).sort());
    for (const [name, constraint] of Object.entries(rule.args)) {
      expect(constraint.required, `${tool}.${name} required`).toBe(
        contract?.required?.includes(name) ?? false,
      );
      const allowed = contract?.properties[name]?.enum;
      if (constraint.type === "string" && constraint.enum && allowed) {
        expect(constraint.enum.filter((v) => !allowed.includes(v))).toEqual([]);
      }
    }
  });
});
