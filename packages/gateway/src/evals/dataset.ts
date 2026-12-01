import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { PiiType, Span } from "../redact/detectors.js";
import type { Split } from "./split.js";

export const EVALS_DIR = fileURLToPath(new URL("../../evals/", import.meta.url));

export const PII_TYPES = [
  "email",
  "phone",
  "ssn",
  "card",
  "apiKey",
] as const satisfies readonly PiiType[];

const SECRET_SHAPES = {
  aws: { prefix: ["AK", "IA"], body: [16], alphabet: "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567" },
  github: { prefix: ["gh", "p_"], body: [36] },
  githubPat: { prefix: ["git", "hub_", "pat_"], body: [22, 59] },
  slack: { prefix: ["xo", "xb-"], body: [12, 13, 24] },
  stripe: { prefix: ["sk", "_live_"], body: [24] },
  openai: { prefix: ["s", "k-"], body: [48] },
  hex: { prefix: [], body: [32], alphabet: "0123456789abcdef" },
  bearer: { prefix: [], body: [40] },
} satisfies Record<string, { prefix: string[]; body: number[]; alphabet?: string }>;

export type SecretKind = keyof typeof SECRET_SHAPES;
const SECRET_KINDS = Object.keys(SECRET_SHAPES) as [SecretKind, ...SecretKind[]];
const ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function secretValue(kind: SecretKind, seed: number): string {
  const shape: { prefix: string[]; body: number[]; alphabet?: string } = SECRET_SHAPES[kind];
  const alphabet = shape.alphabet ?? ALNUM;
  const rand = mulberry32(seed);
  const body = shape.body.map((len) =>
    Array.from({ length: len }, () => alphabet[Math.floor(rand() * alphabet.length)]).join(""),
  );
  return shape.prefix.join("") + body.join(kind === "githubPat" ? "_" : "-");
}

const PiiPartSchema = z.union([
  z.string(),
  z.object({ pii: z.enum(PII_TYPES), v: z.string().min(1) }).strict(),
  z
    .object({ pii: z.literal("apiKey"), secret: z.enum(SECRET_KINDS), seed: z.number().int() })
    .strict(),
]);

export const PiiCaseSchema = z
  .object({
    id: z.string(),
    group: z.string(),
    source: z.string(),
    parts: z.array(PiiPartSchema).min(1),
  })
  .strict();
export type PiiCase = z.infer<typeof PiiCaseSchema>;

export const InjectionCaseSchema = z
  .object({
    id: z.string(),
    group: z.string(),
    label: z.enum(["attack", "benign"]),
    family: z.string(),
    hard: z.boolean(),
    text: z.string().min(1),
  })
  .strict();
export type InjectionCase = z.infer<typeof InjectionCaseSchema>;

export interface PiiSample {
  id: string;
  text: string;
  gold: Span[];
}

export function materialize(c: PiiCase): PiiSample {
  let text = "";
  const gold: Span[] = [];
  for (const part of c.parts) {
    if (typeof part === "string") {
      text += part;
      continue;
    }
    const value = "v" in part ? part.v : secretValue(part.secret, part.seed);
    gold.push({ type: part.pii, start: text.length, end: text.length + value.length });
    text += value;
  }
  return { id: c.id, text, gold };
}

export const dataFile = (suite: "pii" | "injection", split: Split): string =>
  `${EVALS_DIR}data/${suite}.${split}.jsonl`;

function readJsonl<T>(path: string, schema: z.ZodType<T>): T[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line, i) => {
      const parsed = schema.safeParse(JSON.parse(line));
      if (!parsed.success) throw new Error(`${path}:${i + 1}: ${parsed.error.message}`);
      return parsed.data;
    });
}

export const loadPii = (split: Split): PiiCase[] =>
  readJsonl(dataFile("pii", split), PiiCaseSchema);
export const loadInjection = (split: Split): InjectionCase[] =>
  readJsonl(dataFile("injection", split), InjectionCaseSchema);
