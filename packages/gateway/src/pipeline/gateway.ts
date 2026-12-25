import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { createLogger, type CallOutcome, type Db, type Logger } from "@mcpgw/shared";
import { TOOL_FORMAT, heuristicClassifier, type Classifier } from "../firewall/index.js";
import type { PolicyFile } from "../policy/index.js";
import type { Upstream } from "../upstreams/index.js";
import {
  approvalStatus,
  decideApproval,
  type ApprovalStatus,
  type DecideInput,
  type DecideResult,
} from "../approvals/approvals.js";
import { handleCall, type CallContext } from "./pipeline.js";

export interface GatewayConfig {
  db: Db;
  policy: PolicyFile;
  policySha: string;
  upstreams: Upstream[];
  hmacKey: string;
  classifier?: Classifier;
  logger?: Logger;
  approvalTtlMs?: number;
  upstreamTimeoutMs?: number;
  maxOutputChars?: number;
}

export interface Gateway {
  readonly catalog: readonly Tool[];
  handleCall(ctx: CallContext): Promise<CallOutcome>;
  decideApproval(input: DecideInput): Promise<DecideResult>;
  approvalStatus(input: { approvalId: string; agentKeyId: string }): Promise<ApprovalStatus>;
  close(): Promise<void>;
}

const MIN_HMAC_KEY_LENGTH = 16;

export async function createGateway(config: GatewayConfig): Promise<Gateway> {
  if (config.hmacKey.length < MIN_HMAC_KEY_LENGTH) {
    throw new Error(`hmacKey must be at least ${MIN_HMAC_KEY_LENGTH} characters`);
  }
  const clients: Client[] = [];
  const tools = new Map<string, Client>();
  const catalog: Tool[] = [];
  try {
    for (const upstream of config.upstreams) {
      const client = await upstream.connect();
      clients.push(client);
      for (const tool of (await client.listTools()).tools) {
        if (!TOOL_FORMAT.test(tool.name))
          throw new Error(`invalid upstream tool name ${tool.name}`);
        if (tools.has(tool.name)) throw new Error(`duplicate upstream tool ${tool.name}`);
        tools.set(tool.name, client);
        catalog.push(tool);
      }
    }
  } catch (error) {
    await Promise.all(clients.map((c) => c.close()));
    throw error;
  }
  const deps = {
    db: config.db,
    policy: config.policy,
    policySha: config.policySha,
    hmacKey: config.hmacKey,
    tools,
    classifier: config.classifier ?? heuristicClassifier,
    logger: config.logger ?? createLogger(),
    approvalTtlMs: config.approvalTtlMs ?? 15 * 60_000,
    upstreamTimeoutMs: config.upstreamTimeoutMs ?? 10_000,
    maxOutputChars: config.maxOutputChars ?? 65_536,
  };
  return {
    catalog,
    handleCall: (ctx) => handleCall(ctx, deps),
    decideApproval: (input) => decideApproval(input, deps),
    approvalStatus: (input) => approvalStatus(input, deps),
    close: async () => {
      await Promise.all(clients.map((c) => c.close()));
    },
  };
}
