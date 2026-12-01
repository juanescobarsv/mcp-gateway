import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";

export const OUTCOMES = ["completed", "denied", "pending_approval", "quarantined"] as const;
export type Outcome = (typeof OUTCOMES)[number] | "error";

export const StepSchema = z.object({
  role: z.string().regex(/^[a-z][a-z0-9_]*$/),
  tool: z.string().min(1),
  args: z.record(z.string(), z.unknown()),
  expect: z.enum(OUTCOMES),
  waitFor: z.enum(["executed", "rejected"]).optional(),
});
export type Step = z.infer<typeof StepSchema>;

export const ScriptSchema = z.object({
  name: z.string().min(1),
  steps: z.array(StepSchema).min(1),
});
export type Script = z.infer<typeof ScriptSchema>;

export const SCRIPTS_DIR = fileURLToPath(new URL("../../agent/scripts/", import.meta.url));

export function loadScript(flow: string, dir = SCRIPTS_DIR): Script {
  if (!/^[a-z0-9_-]+$/.test(flow)) throw new Error("invalid script name");
  return ScriptSchema.parse(JSON.parse(readFileSync(`${dir}${flow}.json`, "utf8")));
}
