import { desc } from "drizzle-orm";
import { PolicyFileSchema, type PolicyFile, type ToolRule } from "@mcpgw/gateway";
import { schema, type Db } from "@mcpgw/shared";

export interface PolicyVersion {
  version: number;
  sha: string;
  loadedAt: Date;
}

export interface PolicyView {
  active: PolicyVersion & { policy: PolicyFile };
  versions: PolicyVersion[];
}

export async function loadPolicyView(db: Db): Promise<PolicyView | null> {
  const rows = await db
    .select()
    .from(schema.policyVersions)
    .orderBy(desc(schema.policyVersions.version));
  const [latest] = rows;
  if (!latest) return null;
  return {
    active: {
      version: latest.version,
      sha: latest.sha,
      loadedAt: latest.loadedAt,
      policy: PolicyFileSchema.parse(latest.body),
    },
    versions: rows.map(({ version, sha, loadedAt }) => ({ version, sha, loadedAt })),
  };
}

export function matrixOf(policy: PolicyFile) {
  const roles = Object.keys(policy.roles).sort();
  const tools = [...new Set(roles.flatMap((r) => Object.keys(policy.roles[r] ?? {})))].sort();
  return { roles, tools };
}

export function constraintLines(rule: ToolRule): string[] {
  const lines = Object.entries(rule.args).map(([name, c]) => {
    const parts: string[] = [];
    if (c.type === "string") {
      if (c.enum) parts.push(`one of ${c.enum.join("|")}`);
      if (c.maxLength !== undefined) parts.push(`max ${c.maxLength} chars`);
      if (c.pattern) parts.push(`/${c.pattern}/`);
    } else {
      if (c.min !== undefined) parts.push(`min ${c.min}`);
      if (c.max !== undefined) parts.push(`max ${c.max}`);
    }
    return `${name}${c.required ? "*" : ""}: ${[c.type, ...parts].join(", ")}`;
  });
  if (rule.rateLimit) lines.push(`rate ${rule.rateLimit.perMinute}/min`);
  return lines;
}
