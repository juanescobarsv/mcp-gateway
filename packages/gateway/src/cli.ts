import { z } from "zod";
import { DbEnvSchema, createDb, readEnv } from "@mcpgw/shared";
import { verifyChain, type AuditRef } from "./audit/chain.js";
import { evalCommand } from "./evals/run.js";

const AnchorArg = z
  .string()
  .regex(/^[1-9]\d*:[0-9a-f]{64}$/, "expected <seq>:<sha256 hex>")
  .transform((value): AuditRef => {
    const [seq = "", hash = ""] = value.split(":");
    return { seq: Number(seq), hash };
  });

export async function verifyCommand(
  args: string[],
  env: NodeJS.ProcessEnv,
  write: (line: string) => void,
): Promise<number> {
  const flag = args.indexOf("--anchor");
  const anchor = flag === -1 ? undefined : AnchorArg.parse(args[flag + 1]);
  const { DATABASE_URL } = readEnv(DbEnvSchema.pick({ DATABASE_URL: true }), env);
  const { db, pool } = createDb(DATABASE_URL);
  try {
    const result = await verifyChain(db, { anchor });
    if (result.ok) {
      write(`ok rows=${result.rows} head=${result.head?.seq ?? 0}`);
      return 0;
    }
    write(`TAMPERED first bad seq=${result.seq}: ${result.reason}`);
    return 1;
  } finally {
    await pool.end();
  }
}

export async function main(
  argv: string[],
  env: NodeJS.ProcessEnv,
  write: (line: string) => void = console.log,
): Promise<number> {
  const [command, ...rest] = argv;
  if (command === "verify") {
    try {
      return await verifyCommand(rest, env, write);
    } catch (error) {
      write(`error: ${error instanceof Error ? error.name : "unknown"}`);
      return 3;
    }
  }
  if (command === "eval") {
    try {
      return await evalCommand(rest, write);
    } catch (error) {
      write(`error: ${error instanceof Error ? error.message : "unknown"}`);
      return 2;
    }
  }
  console.error(
    "usage: mcpgw verify [--anchor <seq>:<hash>] | mcpgw eval --suite pii|injection --split dev|heldout [--classifier claude-cli]",
  );
  return 2;
}
