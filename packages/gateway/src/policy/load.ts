import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { canonicalJson } from "@mcpgw/shared";
import { PolicyFileSchema, type PolicyFile } from "./schema.js";

export function loadPolicy(path: string): { policy: PolicyFile; sha: string } {
  const parsed = PolicyFileSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ");
    throw new Error(`invalid policy ${path}: ${issues}`);
  }
  const sha = createHash("sha256").update(canonicalJson(parsed.data)).digest("hex");
  return { policy: parsed.data, sha };
}
