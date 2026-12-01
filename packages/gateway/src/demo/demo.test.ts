import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, readFileSync, statSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { main } from "../cli.js";
import { APPROVAL_TOOL } from "../server/mcp.js";
import { runClaudeCli } from "./claude-cli.js";
import { demoCommand, tokensFromEnv } from "./index.js";
import { classify, gatewayConnect, runReplay, type Caller, type Reply } from "./replay.js";
import { loadScript, type Script } from "./script.js";

const TIMEOUT = 15_000;
const tok = () => `tok_${randomBytes(12).toString("hex")}`;
const configPath = (args: string[]): string => args[args.indexOf("--mcp-config") + 1] ?? "";
const json = (body: unknown, isError = false): Reply => ({ isError, text: JSON.stringify(body) });

describe("classify", () => {
  it("maps each gateway reply shape", () => {
    expect(classify({ isError: false, text: "ticket text" })).toBe("completed");
    expect(classify({ isError: true, text: "denied (support.refund.deny): no" })).toBe("denied");
    expect(classify(json({ status: "pending_approval", approval_id: "a" }))).toBe(
      "pending_approval",
    );
    expect(classify(json({ status: "quarantined", result_id: "r" }, true))).toBe("quarantined");
    expect(classify({ isError: true, text: "something else" })).toBe("error");
  });
});

function fakeConnect(
  handler: (role: string, tool: string, args: Record<string, unknown>) => Reply,
) {
  return (role: string): Promise<Caller> =>
    Promise.resolve({
      call: (tool, args) => Promise.resolve(handler(role, tool, args)),
      close: () => Promise.resolve(),
    });
}

const gatewayLike = fakeConnect((_role, tool) => {
  if (tool === "tickets_get") return { isError: false, text: "ok" };
  return { isError: true, text: "denied (support.refund.deny): refunds not allowed" };
});

describe("runReplay", () => {
  it("flow1 prints the allow then the deny and exits 0", async () => {
    const lines: string[] = [];
    const code = await runReplay(loadScript("flow1"), gatewayLike, (l) => lines.push(l));
    expect(code).toBe(0);
    expect(lines[0]).toContain("tickets_get: completed");
    expect(lines[1]).toContain("billing_refund: denied");
    expect(lines.at(-1)).toBe("flow1: pass");
  });

  it("a wrong expect exits 1", async () => {
    const script: Script = {
      name: "wrong",
      steps: [{ role: "support", tool: "billing_refund", args: {}, expect: "completed" }],
    };
    const lines: string[] = [];
    expect(await runReplay(script, gatewayLike, (l) => lines.push(l))).toBe(1);
    expect(lines.join("\n")).toContain("FAIL");
  });

  it("waits for the approval decision and compares it", async () => {
    let polls = 0;
    const connect = fakeConnect((_r, tool) => {
      if (tool === APPROVAL_TOOL) {
        polls += 1;
        return json({ status: polls < 3 ? "pending" : "executed" });
      }
      return json({ status: "pending_approval", approval_id: "ap-1" });
    });
    const script: Script = {
      name: "wait",
      steps: [
        {
          role: "billing",
          tool: "billing_refund",
          args: {},
          expect: "pending_approval",
          waitFor: "executed",
        },
      ],
    };
    expect(await runReplay(script, connect, () => undefined, { pollMs: 1 })).toBe(0);
    expect(polls).toBe(3);

    const rejected: Script = {
      ...script,
      steps: script.steps.map((step) => ({ ...step, waitFor: "rejected" })),
    };
    expect(await runReplay(rejected, connect, () => undefined, { pollMs: 1 })).toBe(1);
  });

  it("keeps polling through approved until executed", async () => {
    const statuses = ["pending", "approved", "executed"];
    const connect = fakeConnect((_r, tool) =>
      tool === APPROVAL_TOOL
        ? json({ status: statuses.shift() ?? "executed" })
        : json({ status: "pending_approval", approval_id: "ap-1" }),
    );
    const script: Script = {
      name: "approved-then-executed",
      steps: [
        {
          role: "billing",
          tool: "billing_refund",
          args: {},
          expect: "pending_approval",
          waitFor: "executed",
        },
      ],
    };
    const lines: string[] = [];
    expect(await runReplay(script, connect, (l) => lines.push(l), { pollMs: 1 })).toBe(0);
    expect(lines.join("\n")).toContain("approval executed");
  });

  it("times out when nobody decides", async () => {
    const connect = fakeConnect((_r, tool) =>
      tool === APPROVAL_TOOL
        ? json({ status: "pending" })
        : json({ status: "pending_approval", approval_id: "ap-1" }),
    );
    const script = loadScript("flow2");
    const lines: string[] = [];
    const code = await runReplay(script, connect, (l) => lines.push(l), {
      pollMs: 1,
      waitMs: 5,
    });
    expect(code).toBe(1);
    expect(lines.join("\n")).toContain("timeout");
  });

  it("never prints tool arguments or output", async () => {
    const connect = fakeConnect(() => ({ isError: false, text: "SECRET-OUTPUT-MARKER" }));
    const script: Script = {
      name: "quiet",
      steps: [
        { role: "support", tool: "tickets_get", args: { id: "ARG-MARKER" }, expect: "completed" },
      ],
    };
    const lines: string[] = [];
    await runReplay(script, connect, (l) => lines.push(l));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join("\n")).not.toMatch(/MARKER/);
  });
});

describe("gatewayConnect over the MCP SDK", () => {
  let http: HttpServer;
  let url: string;
  const supportToken = tok();
  const seen: string[] = [];

  beforeAll(async () => {
    http = createServer((req, res) => {
      if (req.method !== "POST") {
        res.writeHead(405).end();
        return;
      }
      seen.push(req.headers.authorization ?? "");
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const server = new Server(
          { name: "stub", version: "0.0.0" },
          { capabilities: { tools: {} } },
        );
        server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [] }));
        server.setRequestHandler(CallToolRequestSchema, (r) =>
          r.params.name === "billing_refund"
            ? {
                content: [{ type: "text", text: "denied (support.refund.deny): no" }],
                isError: true,
              }
            : { content: [{ type: "text", text: "ticket" }] },
        );
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
          enableJsonResponse: true,
        });
        res.on("close", () => void server.close());
        void server
          .connect(transport)
          .then(() =>
            transport.handleRequest(req, res, JSON.parse(Buffer.concat(chunks).toString())),
          );
      });
    });
    await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => http.close(() => resolve())));

  it(
    "flow1 passes through a real SDK client and sends the role token",
    async () => {
      const lines: string[] = [];
      const code = await runReplay(
        loadScript("flow1"),
        gatewayConnect(url, { support: supportToken }),
        (l) => lines.push(l),
      );
      expect(code).toBe(0);
      expect(lines[0]).toContain("completed");
      expect(lines[1]).toContain("denied");
      expect(seen).toContain(`Bearer ${supportToken}`);
    },
    TIMEOUT,
  );

  it("fails fast when the role has no token", async () => {
    await expect(gatewayConnect(url, {})("support")).rejects.toThrow("no token for role support");
  });
});

describe("runClaudeCli", () => {
  const script = loadScript("flow1");

  it("writes a 0600 config with the url, keeps the token out of argv, removes it after", async () => {
    const token = tok();
    const calls: { args: string[]; stdin: string; mode: number; config: string }[] = [];
    const run = (_cmd: string, args: string[], stdin: string) => {
      const file = configPath(args);
      calls.push({
        args,
        stdin,
        mode: statSync(file).mode & 0o777,
        config: readFileSync(file, "utf8"),
      });
      return Promise.resolve("done");
    };
    const code = await runClaudeCli(
      script,
      {
        gatewayUrl: "http://127.0.0.1:8787",
        tokens: { support: token },
        run,
        now: () => 0,
      },
      () => undefined,
    );
    expect(code).toBe(0);
    expect(calls).toHaveLength(script.steps.length);
    for (const call of calls) {
      expect(call.mode).toBe(0o600);
      expect(call.config).toContain("http://127.0.0.1:8787/mcp");
      expect(call.config).toContain(token);
      expect(call.args.join(" ")).not.toContain(token);
      expect(call.stdin).not.toContain(token);
      expect(existsSync(configPath(call.args))).toBe(false);
    }
  });

  it("passes exactly the pinned flags: no built-in tools, strict mcp, gateway tools only", async () => {
    const seen: { cmd: string; args: string[] }[] = [];
    const run = (cmd: string, args: string[]) => {
      seen.push({ cmd, args });
      return Promise.resolve("done");
    };
    await runClaudeCli(
      script,
      { gatewayUrl: "http://127.0.0.1:8787", tokens: { support: tok(), billing: tok() }, run },
      () => undefined,
    );
    expect(seen.length).toBeGreaterThan(0);
    for (const { cmd, args } of seen) {
      expect(cmd).toBe("claude");
      expect(args).toEqual([
        "-p",
        "--mcp-config",
        configPath(args),
        "--strict-mcp-config",
        "--tools",
        "",
        "--allowedTools",
        "mcp__gateway",
      ]);
    }
  });

  it("removes the config and reports failure when the run throws", async () => {
    let file = "";
    const run = (_c: string, args: string[]) => {
      file = configPath(args);
      return Promise.reject(new Error("classifier timeout"));
    };
    const lines: string[] = [];
    const code = await runClaudeCli(
      script,
      { gatewayUrl: "http://x", tokens: { support: tok() }, run },
      (l) => lines.push(l),
    );
    expect(code).toBe(1);
    expect(file).not.toBe("");
    expect(existsSync(file)).toBe(false);
    expect(lines.join("\n")).toContain("FAIL classifier timeout");
  });

  it("fails a step without a token and never spawns", async () => {
    let spawned = 0;
    const run = () => {
      spawned += 1;
      return Promise.resolve("");
    };
    const code = await runClaudeCli(
      script,
      { gatewayUrl: "http://x", tokens: {}, run },
      () => undefined,
    );
    expect(code).toBe(1);
    expect(spawned).toBe(0);
  });
});

describe("demo command", () => {
  it("reads agent tokens from AGENT_TOKEN_* and lowercases the role", () => {
    expect(tokensFromEnv({ AGENT_TOKEN_SUPPORT: "a", OTHER: "b" })).toEqual({ support: "a" });
  });

  it("rejects unknown providers and unknown flags", async () => {
    await expect(
      demoCommand(["--provider", "x", "--script", "flow1"], {}, () => undefined),
    ).rejects.toThrow();
    await expect(
      demoCommand(
        ["--provider", "replay", "--script", "flow1", "--bogus", "1"],
        {},
        () => undefined,
      ),
    ).rejects.toThrow();
  });

  it("main routes demo and returns 3 on bad input", async () => {
    const lines: string[] = [];
    expect(
      await main(["demo", "--provider", "replay", "--script", "nope"], {}, (l) => lines.push(l)),
    ).toBe(3);
    const code = await demoCommand(
      ["--provider", "replay", "--script", "flow1"],
      {},
      () => undefined,
      { connect: gatewayLike },
    );
    expect(code).toBe(0);
  });
});
