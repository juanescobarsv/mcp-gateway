import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { schema, type Db } from "@mcpgw/shared";
import { ISSUES, TICKETS, expandPlaceholders } from "./fixtures.js";
import { inMemoryUpstream, text, type Upstream } from "./types.js";

const make = (name: string) => new McpServer({ name, version: "0.0.0" });

async function recordEffect(db: Db, kind: string, payload: Record<string, unknown>) {
  await db.insert(schema.sideEffects).values({ kind, payload });
}

export function ticketsUpstream(): Upstream {
  const server = make("tickets");
  server.registerTool(
    "tickets_get",
    { description: "Fetch one support ticket", inputSchema: { id: z.string() } },
    ({ id }) => {
      const ticket = TICKETS.find((t) => t.id === id);
      return text(ticket ? expandPlaceholders(ticket) : "ticket not found");
    },
  );
  server.registerTool(
    "tickets_list",
    {
      description: "List support tickets",
      inputSchema: { status: z.enum(["open", "closed"]).optional() },
    },
    ({ status }) =>
      text(
        TICKETS.filter((t) => !status || t.status === status).map(({ id, subject }) => ({
          id,
          subject,
        })),
      ),
  );
  return inMemoryUpstream("tickets", server);
}

export function crmUpstream(db: Db): Upstream {
  const server = make("crm");
  server.registerTool(
    "crm_lookup_customer",
    { description: "Look up a customer by numeric id", inputSchema: { customer_id: z.string() } },
    async ({ customer_id }) => {
      if (!/^\d+$/.test(customer_id)) return text("customer not found");
      const [row] = await db
        .select()
        .from(schema.crmCustomers)
        .where(eq(schema.crmCustomers.id, Number(customer_id)));
      return text(row ?? "customer not found");
    },
  );
  return inMemoryUpstream("crm", server);
}

export function alertsUpstream(db: Db): Upstream {
  const server = make("alerts");
  server.registerTool(
    "alerts_post",
    {
      description: "Post an alert to a channel",
      inputSchema: { channel: z.string(), message: z.string() },
    },
    async ({ channel, message }) => {
      await recordEffect(db, "alert", { channel, message });
      return text("alert posted");
    },
  );
  return inMemoryUpstream("alerts", server);
}

export function githubUpstream(db: Db): Upstream {
  const server = make("github");
  server.registerTool(
    "github_get_issue",
    { description: "Fetch one issue", inputSchema: { number: z.number().int() } },
    ({ number }) => {
      const issue = ISSUES.find((i) => i.number === number);
      return text(issue ? expandPlaceholders(issue) : "issue not found");
    },
  );
  server.registerTool(
    "github_create_issue",
    { description: "Create an issue", inputSchema: { title: z.string(), body: z.string() } },
    async ({ title, body }) => {
      await recordEffect(db, "issue", { title, body });
      return text("issue created");
    },
  );
  return inMemoryUpstream("github", server);
}

export function billingUpstream(db: Db): Upstream {
  const server = make("billing");
  server.registerTool(
    "billing_refund",
    {
      description: "Refund a customer",
      inputSchema: { customer_id: z.string(), amount: z.number().positive() },
    },
    async ({ customer_id, amount }) => {
      await recordEffect(db, "refund", { customer_id, amount });
      return text(`refunded ${amount}`);
    },
  );
  return inMemoryUpstream("billing", server);
}

export function createUpstreams(db: Db): Upstream[] {
  return [
    ticketsUpstream(),
    crmUpstream(db),
    alertsUpstream(db),
    githubUpstream(db),
    billingUpstream(db),
  ];
}
