import { createHash } from "node:crypto";

export const SPLIT_SEED = "mcpgw-evals-v1";

export type Split = "dev" | "heldout";

export function splitOf(group: string): Split {
  const head = createHash("sha256").update(`${SPLIT_SEED}:${group}`).digest().readUInt32BE(0);
  return head % 3 === 0 ? "heldout" : "dev";
}
