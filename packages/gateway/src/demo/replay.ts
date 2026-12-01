import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import { APPROVAL_TOOL } from "../server/mcp.js";
import type { Outcome, Script, Step } from "./script.js";

export interface Reply {
  isError: boolean;
  text: string;
}

export interface Caller {
  call(tool: string, args: Record<string, unknown>): Promise<Reply>;
  close(): Promise<void>;
}

export type Connect = (role: string) => Promise<Caller>;

export interface ReplayOptions {
  pollMs?: number;
  waitMs?: number;
}

const Tagged = z.object({ status: z.string(), approval_id: z.string().optional() });

function parseTagged(text: string): z.infer<typeof Tagged> | undefined {
  try {
    const parsed = Tagged.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

export function classify(reply: Reply): Outcome {
  if (reply.isError && reply.text.startsWith("denied")) return "denied";
  const tagged = parseTagged(reply.text);
  if (tagged?.status === "pending_approval" && !reply.isError) return "pending_approval";
  if (tagged?.status === "quarantined") return "quarantined";
  return reply.isError ? "error" : "completed";
}

export function gatewayConnect(url: string, tokens: Record<string, string | undefined>): Connect {
  return async (role) => {
    const token = tokens[role];
    if (!token) throw new Error(`no token for role ${role}`);
    const client = new Client({ name: "mcpgw-demo", version: "0.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
      }),
    );
    return {
      async call(tool, args) {
        const res = await client.callTool({ name: tool, arguments: args });
        const content = Array.isArray(res.content) ? res.content : [];
        const text = content
          .map((c: { type?: string; text?: string }) => (c.type === "text" ? (c.text ?? "") : ""))
          .join("\n");
        return { isError: res.isError === true, text };
      },
      close: () => client.close(),
    };
  };
}

async function awaitDecision(
  caller: Caller,
  approvalId: string,
  want: NonNullable<Step["waitFor"]>,
  { pollMs = 1000, waitMs = 120_000 }: ReplayOptions,
): Promise<string> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const reply = await caller.call(APPROVAL_TOOL, { approval_id: approvalId });
    const status = parseTagged(reply.text)?.status ?? "unknown";
    if (status !== "pending" && status !== "approved")
      return status === want ? want : `got ${status}`;
    if (Date.now() >= deadline) return "timeout";
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

export async function runReplay(
  script: Script,
  connect: Connect,
  write: (line: string) => void,
  options: ReplayOptions = {},
): Promise<number> {
  const callers = new Map<string, Caller>();
  let failed = 0;
  try {
    for (const [i, step] of script.steps.entries()) {
      const label = `step ${i + 1} ${step.role} ${step.tool}`;
      let caller = callers.get(step.role);
      if (!caller) {
        caller = await connect(step.role);
        callers.set(step.role, caller);
      }
      const reply = await caller.call(step.tool, step.args);
      const actual = classify(reply);
      let ok = actual === step.expect;
      let detail = `${actual} (expected ${step.expect})`;
      if (ok && step.waitFor) {
        const id = parseTagged(reply.text)?.approval_id;
        const decision = id
          ? await awaitDecision(caller, id, step.waitFor, options)
          : "no approval id";
        ok = decision === step.waitFor;
        detail += `, approval ${decision} (expected ${step.waitFor})`;
      }
      write(`${label}: ${detail} ${ok ? "ok" : "FAIL"}`);
      if (!ok) failed += 1;
    }
  } finally {
    await Promise.all([...callers.values()].map((c) => c.close().catch(() => undefined)));
  }
  write(failed === 0 ? `${script.name}: pass` : `${script.name}: ${failed} step(s) failed`);
  return failed === 0 ? 0 : 1;
}
