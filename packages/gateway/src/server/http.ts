import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { sql } from "drizzle-orm";
import { createLogger, type Db, type Logger } from "@mcpgw/shared";
import type { Gateway } from "../pipeline/gateway.js";
import type { PolicyFile } from "../policy/index.js";
import { authenticate } from "./auth.js";
import { auditMalformedCalls, buildMcpServer } from "./mcp.js";

const MAX_BODY_BYTES = 1_048_576;

export interface HttpDeps {
  gateway: Gateway;
  db: Db;
  policy: PolicyFile;
  logger?: Logger;
}

const sendJson = (res: ServerResponse, status: number, body: unknown, headers = {}) => {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
};

const rpcError = (res: ServerResponse, status: number, code: number, message: string) =>
  sendJson(res, status, { jsonrpc: "2.0", id: null, error: { code, message } });

async function readJson(
  req: IncomingMessage,
): Promise<{ ok: true; body: unknown } | { ok: false; status: number }> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) return { ok: false, status: 413 };
    chunks.push(chunk);
  }
  try {
    return { ok: true, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) };
  } catch {
    return { ok: false, status: 400 };
  }
}

export function createHttpServer(deps: HttpDeps): Server {
  const logger = deps.logger ?? createLogger();

  async function handleMcp(req: IncomingMessage, res: ServerResponse) {
    const identity = await authenticate(deps.db, req.headers.authorization, logger);
    if (!identity) {
      sendJson(res, 401, { error: "unauthorized" }, { "www-authenticate": "Bearer" });
      return;
    }
    const parsed = await readJson(req);
    if (!parsed.ok) {
      rpcError(res, parsed.status, -32700, "invalid request body");
      return;
    }
    await auditMalformedCalls(deps.gateway, identity, parsed.body);
    const mcp = buildMcpServer({ ...deps, logger }, identity);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on("close", () => {
      void transport.close();
      void mcp.close();
    });
    await mcp.connect(transport);
    await transport.handleRequest(req, res, parsed.body);
  }

  async function route(req: IncomingMessage, res: ServerResponse) {
    const path = new URL(req.url ?? "/", "http://gateway").pathname;
    if (path === "/healthz" && req.method === "GET") {
      try {
        await deps.db.execute(sql`select 1`);
        sendJson(res, 200, { status: "ok" });
      } catch {
        sendJson(res, 503, { status: "database unavailable" });
      }
      return;
    }
    if (path === "/mcp") {
      if (req.method !== "POST") {
        sendJson(res, 405, { error: "method not allowed" }, { allow: "POST" });
        return;
      }
      await handleMcp(req, res);
      return;
    }
    sendJson(res, 404, { error: "not found" });
  }

  return createServer((req, res) => {
    route(req, res).catch((error: unknown) => {
      logger.error("request failed", { error: error instanceof Error ? error.name : "unknown" });
      if (!res.headersSent) rpcError(res, 500, -32603, "internal error");
      else res.end();
    });
  });
}
