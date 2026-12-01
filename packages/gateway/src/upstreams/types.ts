import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export interface Upstream {
  readonly name: string;
  connect(): Promise<Client>;
}

export function inMemoryUpstream(name: string, server: McpServer): Upstream {
  return {
    name,
    async connect() {
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      const client = new Client({ name: `gateway-${name}`, version: "0.0.0" });
      await client.connect(clientTransport);
      return client;
    },
  };
}

export const text = (value: unknown) => ({
  content: [
    { type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value) },
  ],
});
