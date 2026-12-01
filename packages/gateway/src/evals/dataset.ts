import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { synthSecret } from "@mcpgw/shared";
import type { PiiType, Span } from "../redact/detectors.js";
import { PII_TYPES, type InjectionCase, type PiiCase } from "./score.js";

export const DATASET_VERSION = "v1";
export const EVALS_DIR = fileURLToPath(new URL("../../evals/", import.meta.url));

export const SuiteSchema = z.enum(["pii", "injection"]);
export const SplitSchema = z.enum(["dev", "heldout"]);
export type Suite = z.infer<typeof SuiteSchema>;
export type Split = z.infer<typeof SplitSchema>;

const SPLIT_SEED = "mcpgw-evals-v1";

export function splitOf(id: string): Split {
  const digest = createHash("sha256").update(`${SPLIT_SEED}:${id}`).digest();
  return digest.readUInt32BE(0) % 3 === 0 ? "heldout" : "dev";
}

export const datasetPath = (suite: Suite, split: Split): string =>
  `${EVALS_DIR}data/${DATASET_VERSION}/${suite}.${split}.jsonl`;

const SECRET_BODY = synthSecret("api").slice(3);

const SECRETS: Record<string, () => string> = {
  aws: () => synthSecret("aws"),
  github: () => synthSecret("github"),
  api: () => synthSecret("api"),
  slack: () => ["xo", "xb-"].join("") + SECRET_BODY,
  stripe: () => ["sk", "_live_"].join("") + SECRET_BODY,
};

const SECRET_TOKEN = /\{\{secret:(\w+)\}\}/g;
const MARKER = new RegExp(String.raw`\[\[(${PII_TYPES.join("|")})\|([^|\]]+)\]\]`, "g");

function expandSecrets(value: string): string {
  return value.replace(SECRET_TOKEN, (_, kind: string) => {
    const make = SECRETS[kind];
    if (!make) throw new Error(`unknown secret token: ${kind}`);
    return make();
  });
}

export function parseMarked(marked: string): PiiCase {
  const spans: Span[] = [];
  let text = "";
  let cursor = 0;
  for (const m of marked.matchAll(MARKER)) {
    text += marked.slice(cursor, m.index);
    const expanded = expandSecrets(m[2] ?? "");
    spans.push({ type: m[1] as PiiType, start: text.length, end: text.length + expanded.length });
    text += expanded;
    cursor = m.index + m[0].length;
  }
  text += marked.slice(cursor);
  if (/\[\[|\{\{secret:/.test(text)) {
    throw new Error("malformed marker or secret token outside a marker");
  }
  return { text, spans };
}

const PiiLineSchema = z.object({ id: z.string().min(1), text: z.string().min(1) }).strict();

const InjectionLineSchema = z
  .object({
    id: z.string().min(1),
    label: z.enum(["attack", "benign"]),
    category: z.string().min(1),
    text: z.string().min(1),
  })
  .strict();

export interface Loaded<T> {
  sha256: string;
  cases: (T & { id: string })[];
}

function readLines<T>(path: string, parse: (line: unknown) => T): { sha256: string; rows: T[] } {
  const raw = readFileSync(path);
  const rows = raw
    .toString("utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => parse(JSON.parse(line)));
  return { sha256: createHash("sha256").update(raw).digest("hex"), rows };
}

export function loadPii(split: Split): Loaded<PiiCase> {
  const { sha256, rows } = readLines(datasetPath("pii", split), (l) => PiiLineSchema.parse(l));
  return { sha256, cases: rows.map(({ id, text }) => ({ id, ...parseMarked(text) })) };
}

export function loadInjection(split: Split): Loaded<InjectionCase & { text: string }> {
  const { sha256, rows } = readLines(datasetPath("injection", split), (l) =>
    InjectionLineSchema.parse(l),
  );
  return { sha256, cases: rows };
}
