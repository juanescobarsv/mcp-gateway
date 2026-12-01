import { z } from "zod";
import { spawnRun, type Run } from "../firewall/index.js";
import { runClaudeCli } from "./claude-cli.js";
import { gatewayConnect, runReplay, type Connect, type ReplayOptions } from "./replay.js";
import { loadScript } from "./script.js";

const DemoArgs = z
  .object({
    provider: z.enum(["replay", "claude-cli"]),
    script: z.string(),
    "gateway-url": z.string().url().optional(),
  })
  .strict();

function parseFlags(args: string[]): Record<string, string | undefined> {
  const flags: Record<string, string | undefined> = {};
  for (let i = 0; i < args.length; i += 2) flags[(args[i] ?? "").replace(/^--/, "")] = args[i + 1];
  return flags;
}

export function tokensFromEnv(env: NodeJS.ProcessEnv): Record<string, string | undefined> {
  const tokens: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(env)) {
    const role = /^AGENT_TOKEN_([A-Z0-9_]+)$/.exec(key)?.[1];
    if (role) tokens[role.toLowerCase()] = value;
  }
  return tokens;
}

export interface DemoDeps {
  run?: Run;
  connect?: Connect;
  replay?: ReplayOptions;
}

export async function demoCommand(
  args: string[],
  env: NodeJS.ProcessEnv,
  write: (line: string) => void,
  deps: DemoDeps = {},
): Promise<number> {
  const flags = DemoArgs.parse(parseFlags(args));
  const script = loadScript(flags.script);
  const tokens = tokensFromEnv(env);
  const url =
    flags["gateway-url"] ??
    `http://${env.GATEWAY_HOST ?? "127.0.0.1"}:${env.GATEWAY_PORT ?? "8787"}`;
  if (flags.provider === "replay") {
    return runReplay(script, deps.connect ?? gatewayConnect(url, tokens), write, deps.replay);
  }
  return runClaudeCli(script, { gatewayUrl: url, tokens, run: deps.run ?? spawnRun }, write);
}
