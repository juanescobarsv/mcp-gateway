import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { DbEnvSchema, createDb, readEnv } from "@mcpgw/shared";
import { verifyChain, type AuditRef } from "./audit/chain.js";
import { benchCommand } from "./bench/command.js";
import { EVALS_DIR } from "./evals/dataset.js";
import {
  formatReport,
  loadBaseline,
  regressions,
  runInjection,
  runPii,
  type Report,
} from "./evals/run.js";
import {
  createClaudeCliClassifier,
  heuristicClassifier,
  spawnRun,
  type Run,
} from "./firewall/index.js";
import { demoCommand } from "./demo/index.js";
import { sampleCommand } from "./sample/command.js";
import { serve } from "./server/serve.js";

const AnchorArg = z
  .string()
  .regex(/^[1-9]\d*:[0-9a-f]{64}$/, "expected <seq>:<sha256 hex>")
  .transform((value): AuditRef => {
    const [seq = "", hash = ""] = value.split(":");
    return { seq: Number(seq), hash };
  });

const VerifyArgs = z
  .object({
    anchor: AnchorArg.optional(),
    "anchor-file": z.string().min(1).optional(),
    "create-anchor-file": z.string().min(1).optional(),
  })
  .strict()
  .refine((a) => Object.values(a).filter((v) => v !== undefined).length <= 1, {
    message: "use only one of --anchor, --anchor-file and --create-anchor-file",
  });

function saveAnchor(file: string, head: AuditRef): void {
  writeFileSync(`${file}.tmp`, `${head.seq}:${head.hash}\n`, { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}

export async function verifyCommand(
  args: string[],
  env: NodeJS.ProcessEnv,
  write: (line: string) => void,
): Promise<number> {
  if (args.length % 2 !== 0) throw new Error("verify: a flag has no value");
  const flags = VerifyArgs.parse(parseFlags(args));
  const existing = flags["anchor-file"];
  const created = flags["create-anchor-file"];
  if (existing && !existsSync(existing)) {
    write(
      `error: anchor file not found: ${existing} (check the path, or use --create-anchor-file to trust the current chain)`,
    );
    return 3;
  }
  if (created && existsSync(created)) {
    write(`error: anchor file already exists: ${created} (use --anchor-file to check against it)`);
    return 3;
  }
  const file = existing ?? created;
  const anchor = existing ? AnchorArg.parse(readFileSync(existing, "utf8").trim()) : flags.anchor;
  const { DATABASE_URL } = readEnv(DbEnvSchema.pick({ DATABASE_URL: true }), env);
  const { db, pool } = createDb(DATABASE_URL);
  try {
    const result = await verifyChain(db, { anchor });
    if (result.ok) {
      if (created && !result.head) {
        write("error: the audit log is empty, no anchor file created");
        return 3;
      }
      if (file && result.head) saveAnchor(file, result.head);
      const checked = anchor ? anchor.seq : "none (a full rewrite would not be detected)";
      write(`ok rows=${result.rows} head=${result.head?.seq ?? 0} anchor=${checked}`);
      return 0;
    }
    write(`TAMPERED first bad seq=${result.seq}: ${result.reason}`);
    return 1;
  } finally {
    await pool.end();
  }
}

const EvalArgs = z
  .object({
    suite: z.enum(["pii", "injection"]),
    split: z.enum(["dev", "heldout"]),
    classifier: z.enum(["heuristic", "claude-cli"]).default("heuristic"),
  })
  .strict()
  .refine((a) => a.suite === "injection" || a.classifier === "heuristic", {
    message: "--classifier applies to the injection suite only",
  });

function parseFlags(args: string[]): Record<string, string | undefined> {
  const flags: Record<string, string | undefined> = {};
  for (let i = 0; i < args.length; i += 2) flags[(args[i] ?? "").replace(/^--/, "")] = args[i + 1];
  return flags;
}

export async function evalCommand(
  args: string[],
  write: (line: string) => void,
  outDir = `${EVALS_DIR}results`,
  run: Run = spawnRun,
): Promise<number> {
  const { suite, split, classifier } = EvalArgs.parse(parseFlags(args));
  const report: Report =
    suite === "pii"
      ? runPii(split)
      : classifier === "claude-cli"
        ? await runInjection(split, createClaudeCliClassifier(run), "claude-cli", 6)
        : await runInjection(split, heuristicClassifier, "heuristic");
  formatReport(report).forEach((line) => write(line));
  mkdirSync(outDir, { recursive: true });
  writeFileSync(
    `${outDir}/${suite}-${split}-${report.detector}.json`,
    JSON.stringify(report, null, 2) + "\n",
  );
  if (report.suite === "injection" && report.classifierErrors > 0) {
    write(`invalid run: ${report.classifierErrors} classifier errors`);
    return 1;
  }
  if (split === "heldout" || classifier !== "heuristic") return 0;
  const failed = regressions(report, loadBaseline());
  failed.forEach((f) => write(`REGRESSION ${f}`));
  return failed.length === 0 ? 0 : 1;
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
  if (command === "serve") {
    try {
      return await serve(env);
    } catch (error) {
      write(`error: ${error instanceof Error ? error.message : "unknown"}`);
      return 3;
    }
  }
  if (command === "eval") {
    try {
      return await evalCommand(rest, write);
    } catch (error) {
      write(`error: ${error instanceof Error ? error.message : "unknown"}`);
      return 3;
    }
  }
  if (command === "bench") {
    try {
      return await benchCommand(parseFlags(rest), env, write);
    } catch (error) {
      write(`error: ${error instanceof Error ? error.message : "unknown"}`);
      return 3;
    }
  }
  if (command === "sample") {
    try {
      return await sampleCommand(env, write);
    } catch (error) {
      write(`error: ${error instanceof Error ? error.message : "unknown"}`);
      return 3;
    }
  }
  if (command === "demo") {
    try {
      return await demoCommand(rest, env, write);
    } catch (error) {
      write(`error: ${error instanceof Error ? error.message : "unknown"}`);
      return 3;
    }
  }
  console.error(
    "usage: mcpgw verify [--anchor <seq>:<hash> | --anchor-file <path outside the database> | --create-anchor-file <new path>] | mcpgw serve | mcpgw eval --suite pii|injection --split dev|heldout [--classifier claude-cli] | mcpgw demo --provider replay|claude-cli --script flow1|flow2|flow3 [--gateway-url <url>] | mcpgw sample (replay flows 1 to 3 in-process, once) | mcpgw bench [--calls 500] [--concurrency 10] [--runs 5] (appends audit rows to DATABASE_URL, use a scratch database)",
  );
  return 2;
}
