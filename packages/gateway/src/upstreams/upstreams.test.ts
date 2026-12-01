import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { createDb, schema, seedFakes, synthSecret } from "@mcpgw/shared";
import { createUpstreams, type Upstream } from "./index.js";

const url = process.env.DATABASE_URL;
const contractsPath = new URL("./contracts.json", import.meta.url);
const { db, pool } = createDb(url ?? "postgres://unused@localhost:1/unused");
const upstreams = createUpstreams(db);
const clients = new Map<string, Client>();

function clientFor(name: string): Client {
  const client = clients.get(name);
  if (!client) throw new Error(`no client for ${name}`);
  return client;
}

type Contracts = Record<string, Record<string, unknown>>;

async function describeTools(): Promise<Contracts> {
  const out: Contracts = {};
  for (const u of upstreams) {
    const { tools } = await clientFor(u.name).listTools();
    out[u.name] = Object.fromEntries(tools.map((t) => [t.name, t.inputSchema]));
  }
  return out;
}

async function call(upstream: string, name: string, args: Record<string, unknown>) {
  const res = await clientFor(upstream).callTool({ name, arguments: args });
  return res.content as { type: string; text: string }[];
}

beforeAll(async () => {
  for (const u of upstreams as Upstream[]) clients.set(u.name, await u.connect());
});
afterAll(async () => {
  await Promise.all([...clients.values()].map((c) => c.close()));
  await pool.end();
});

describe("contracts", () => {
  it("matches upstreams/contracts.json", async () => {
    const expected = JSON.parse(readFileSync(contractsPath, "utf8")) as Contracts;
    expect(await describeTools()).toEqual(expected);
  });

  it("fails when one schema changes", async () => {
    const expected = JSON.parse(readFileSync(contractsPath, "utf8")) as Contracts;
    const refund = expected["billing"]?.["billing_refund"] as {
      properties: Record<string, unknown>;
    };
    refund.properties.amount = { type: "string" };
    expect(await describeTools()).not.toEqual(expected);
  });

  it("lists the five upstreams with their tools", async () => {
    const tools = Object.values(await describeTools()).flatMap((t) => Object.keys(t));
    expect(tools.sort()).toEqual(
      [
        "alerts_post",
        "billing_refund",
        "crm_lookup_customer",
        "github_create_issue",
        "github_get_issue",
        "tickets_get",
        "tickets_list",
      ].sort(),
    );
  });
});

describe("fixtures", () => {
  it("expands secret placeholders at runtime", async () => {
    const [part] = await call("tickets", "tickets_get", { id: "T-101" });
    expect(part?.text).toContain(synthSecret("aws"));
    expect(part?.text).not.toContain("{{secret:");
  });
});

describe("read fixtures", () => {
  it("filters tickets by status", async () => {
    const [open] = await call("tickets", "tickets_list", { status: "closed" });
    expect(open?.text).toContain("T-102");
    expect(open?.text).not.toContain("T-100");
  });

  it("reports unknown ids as not found", async () => {
    const [ticket] = await call("tickets", "tickets_get", { id: "nope" });
    const [issue] = await call("github", "github_get_issue", { number: 99 });
    expect(ticket?.text).toBe("ticket not found");
    expect(issue?.text).toBe("issue not found");
  });
});

describe.skipIf(!url)("with Postgres", () => {
  const count = async (kind?: string) => {
    const r = await db.execute<{ n: number }>(
      kind
        ? sql`select count(*)::int as n from fake.side_effects where kind = ${kind}`
        : sql`select count(*)::int as n from fake.side_effects`,
    );
    return r.rows[0]?.n ?? -1;
  };

  beforeAll(() => seedFakes(db));

  it("returns a seeded customer", async () => {
    const [part] = await call("crm", "crm_lookup_customer", { customer_id: "1" });
    expect(part?.text).toContain("Avery Example");
    const [missing] = await call("crm", "crm_lookup_customer", { customer_id: "999" });
    expect(missing?.text).toBe("customer not found");
  });

  it("treats an injection string as not found and keeps the table", async () => {
    const [part] = await call("crm", "crm_lookup_customer", {
      customer_id: "1; drop table fake.crm_customers",
    });
    expect(part?.text).toBe("customer not found");
    const r = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from fake.crm_customers`,
    );
    expect(r.rows[0]?.n).toBeGreaterThan(0);
  });

  it("inserts exactly one side effect per billing_refund", async () => {
    const before = await count("refund");
    await call("billing", "billing_refund", { customer_id: "1", amount: 50 });
    expect(await count("refund")).toBe(before + 1);
    const rows = await db.select().from(schema.sideEffects);
    expect(rows.some((r) => r.kind === "refund")).toBe(true);
  });

  it("records alert and issue side effects and returns text for every tool", async () => {
    const before = await count();
    const results = [
      await call("alerts", "alerts_post", { channel: "ops", message: "hi" }),
      await call("github", "github_create_issue", { title: "t", body: "b" }),
      await call("github", "github_get_issue", { number: 1 }),
      await call("tickets", "tickets_list", {}),
      await call("tickets", "tickets_get", { id: "T-100" }),
    ];
    expect(await count()).toBe(before + 2);
    for (const content of results) expect(content[0]?.type).toBe("text");
  });
});
