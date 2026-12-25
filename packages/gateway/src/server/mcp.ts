import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { createLogger, schema, type CallOutcome, type Db, type Logger } from "@mcpgw/shared";
import { GatewayClosingError, type Gateway } from "../pipeline/gateway.js";
import { CallContextSchema, errorFields } from "../pipeline/pipeline.js";
import type { PolicyFile } from "../policy/index.js";
import type { AgentIdentity } from "./auth.js";

const { version } = z
  .object({ version: z.string() })
  .parse(createRequire(import.meta.url)("../../package.json"));

export const APPROVAL_TOOL = "gateway_approval_status";

const APPROVAL_TOOL_DEF: Tool = {
  name: APPROVAL_TOOL,
  description:
    "Check an approval requested by this agent key; once executed, returns the tool output",
  inputSchema: {
    type: "object",
    properties: { approval_id: { type: "string" } },
    required: ["approval_id"],
  },
};

const ToolsCall = z.object({ method: z.literal("tools/call") });
/** The SDK refuses a larger batch as a whole. */
const MAX_BATCH = 100;
const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const TRACEPARENT = /^00-([0-9a-f]{32})-[0-9a-f]{16}-[0-9a-f]{2}$/;

export interface McpDeps {
  gateway: Gateway;
  db: Db;
  policy: PolicyFile;
  logger?: Logger;
}

const reply = (body: unknown, isError = false): CallToolResult => ({
  content: [{ type: "text", text: typeof body === "string" ? body : JSON.stringify(body) }],
  isError,
});

function render(outcome: CallOutcome): CallToolResult {
  switch (outcome.status) {
    case "completed":
      return reply(outcome.content);
    case "denied":
      return reply(`denied (${outcome.ruleId}): ${outcome.reason}`, true);
    case "failed":
      return reply(`failed (${outcome.ruleId}): ${outcome.reason}`, true);
    case "pending_approval":
      return reply({
        status: "pending_approval",
        approval_id: outcome.approvalId,
        trace_id: outcome.traceId,
      });
    case "quarantined":
      return reply(
        { status: "quarantined", result_id: outcome.resultId, signals: outcome.signals },
        true,
      );
  }
}

async function approvalStatus(
  deps: McpDeps,
  identity: AgentIdentity,
  args: unknown,
): Promise<CallToolResult> {
  const id = z.object({ approval_id: z.uuid() }).safeParse(args);
  if (!id.success) return reply("approval not found", true);
  const [row] = await deps.db
    .select({ expiresAt: schema.approvals.expiresAt })
    .from(schema.approvals)
    .where(
      and(
        eq(schema.approvals.id, id.data.approval_id),
        eq(schema.approvals.agentKeyId, identity.keyId),
      ),
    );
  if (!row) return reply("approval not found", true);
  const status = await deps.gateway.approvalStatus({
    approvalId: id.data.approval_id,
    agentKeyId: identity.keyId,
  });
  return reply({ ...status, expires_at: row.expiresAt.toISOString() });
}

/** The SDK answers a call that fails its schema before any handler runs, so it is audited here. */
export async function auditMalformedCalls(
  gateway: Gateway,
  identity: AgentIdentity,
  body: unknown,
): Promise<void> {
  for (const message of (Array.isArray(body) ? body : [body]).slice(0, MAX_BATCH)) {
    if (!ToolsCall.safeParse(message).success) continue;
    if (CallToolRequestSchema.safeParse(message).success) continue;
    await gateway.rejectCall({
      agentKeyId: identity.keyId,
      role: identity.role,
      traceId: randomUUID(),
      ruleId: "request.invalid",
    });
  }
}

export function buildMcpServer(deps: McpDeps, identity: AgentIdentity): Server {
  const rules = deps.policy.roles[identity.role] ?? {};
  const callable = new Set(
    Object.entries(rules)
      .filter(([, rule]) => rule.effect !== "deny")
      .map(([name]) => name),
  );
  const server = new Server({ name: "mcp-gateway", version }, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: [...deps.gateway.catalog.filter((tool) => callable.has(tool.name)), APPROVAL_TOOL_DEF],
  }));

  const logger = deps.logger ?? createLogger();

  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const traceId = z.string().safeParse(params._meta?.traceparent).data;
    const trace = (traceId ? TRACEPARENT.exec(traceId)?.[1] : undefined) ?? randomUUID();
    const caller = { agentKeyId: identity.keyId, role: identity.role, traceId: trace };
    try {
      if (params.name === APPROVAL_TOOL)
        return await approvalStatus(deps, identity, params.arguments);
      if (!TOOL_NAME.test(params.name)) {
        await deps.gateway.rejectCall({ ...caller, ruleId: "tool.invalid" });
        return reply("error: unknown tool", true);
      }
      const parsed = CallContextSchema.safeParse({
        ...caller,
        tool: params.name,
        args: params.arguments ?? {},
      });
      if (!parsed.success) {
        await deps.gateway.rejectCall({ ...caller, ruleId: "request.invalid" });
        return reply("error: invalid tool call request", true);
      }
      return render(await deps.gateway.handleCall(parsed.data));
    } catch (error) {
      if (error instanceof GatewayClosingError) return reply(`failed: ${error.message}`, true);
      logger.child(trace).error("tools/call failed", errorFields(error));
      return reply(`internal error (trace ${trace})`, true);
    }
  });

  return server;
}
