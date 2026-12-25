import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { createLogger, type CallOutcome, type Db, type Logger } from "@mcpgw/shared";
import { TOOL_FORMAT, heuristicClassifier, type Classifier } from "../firewall/index.js";
import type { PolicyFile } from "../policy/index.js";
import type { Upstream } from "../upstreams/index.js";
import {
  approvalStatus,
  decideApproval,
  sweepApprovals,
  type ApprovalStatus,
  type DecideInput,
  type DecideResult,
} from "../approvals/approvals.js";
import { handleCall, rejectCall, type CallContext, type RejectedCall } from "./pipeline.js";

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

export class GatewayClosingError extends Error {
  constructor() {
    super("the gateway is shutting down; the call did not run");
    this.name = "GatewayClosingError";
  }
}

export interface Gateway {
  readonly catalog: readonly Tool[];
  handleCall(ctx: CallContext): Promise<CallOutcome>;
  decideApproval(input: DecideInput): Promise<DecideResult>;
  approvalStatus(input: { approvalId: string; agentKeyId: string }): Promise<ApprovalStatus>;
  rejectCall(call: RejectedCall): Promise<void>;
  /** Closes approvals that lapsed or whose process stopped before it recorded a result. */
  sweepApprovals(): Promise<number>;
  /** Refuses new work, waits for the work in progress and returns how much of it is left. */
  drain(timeoutMs: number): Promise<number>;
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
  let draining = false;
  const running = new Set<Promise<unknown>>();
  const track = async <T>(work: () => Promise<T>): Promise<T> => {
    if (draining) throw new GatewayClosingError();
    const promise = work();
    running.add(promise);
    try {
      return await promise;
    } finally {
      running.delete(promise);
    }
  };
  return {
    catalog,
    handleCall: (ctx) => track(() => handleCall(ctx, deps)),
    decideApproval: (input) => track(() => decideApproval(input, deps)),
    approvalStatus: (input) => approvalStatus(input, deps),
    rejectCall: (call) => track(() => rejectCall(call, deps)),
    sweepApprovals: () => track(() => sweepApprovals(deps)),
    drain: async (timeoutMs) => {
      draining = true;
      let timer: NodeJS.Timeout | undefined;
      const deadline = new Promise((resolve) => (timer = setTimeout(resolve, timeoutMs)));
      await Promise.race([Promise.allSettled(running), deadline]);
      clearTimeout(timer);
      return running.size;
    },
    close: async () => {
      await Promise.all(clients.map((c) => c.close()));
    },
  };
}
