import type { Decision } from "@mcpgw/shared";
import type { ArgConstraint, PolicyFile, ToolRule } from "./schema.js";

export interface PolicyDecision {
  effect: Decision;
  ruleId: string;
  reason: string;
  rateLimitPerMinute?: number;
}

const deny = (ruleId: string, reason: string): PolicyDecision => ({
  effect: "deny",
  ruleId,
  reason,
});

function violation(value: unknown, c: ArgConstraint): string | undefined {
  if (c.type === "string") {
    if (typeof value !== "string") return "type";
    if (c.maxLength !== undefined && value.length > c.maxLength) return "maxLength";
    if (c.enum && !c.enum.includes(value)) return "enum";
    if (c.pattern && !new RegExp(c.pattern, "u").test(value)) return "pattern";
    return undefined;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) return "type";
  if (c.type === "integer" && !Number.isInteger(value)) return "type";
  if (c.min !== undefined && value < c.min) return "min";
  if (c.max !== undefined && value > c.max) return "max";
  return undefined;
}

function checkArgs(rule: ToolRule, args: Record<string, unknown>): PolicyDecision | undefined {
  for (const key of Object.keys(args)) {
    if (!Object.hasOwn(rule.args, key)) {
      return deny(`${rule.id}.args.unexpected`, `argument "${key}" is not allowed`);
    }
  }
  for (const [name, constraint] of Object.entries(rule.args)) {
    if (!Object.hasOwn(args, name)) {
      if (constraint.required) return deny(`${rule.id}.${name}.required`, `"${name}" is required`);
      continue;
    }
    const failed = violation(args[name], constraint);
    if (failed) return deny(`${rule.id}.${name}.${failed}`, `"${name}" violates ${failed}`);
  }
  return undefined;
}

export function decide(
  policy: PolicyFile,
  role: string,
  tool: string,
  args: Record<string, unknown>,
): PolicyDecision {
  const tools = Object.hasOwn(policy.roles, role) ? policy.roles[role] : undefined;
  if (!tools) return deny("policy.unknown_role", "unknown role");
  const name = tool.normalize("NFC");
  const rule = Object.hasOwn(tools, name) ? tools[name] : undefined;
  if (!rule) return deny("policy.unknown_tool", "unknown tool");
  if (rule.effect === "deny") return deny(rule.id, "denied by policy");
  const bad = checkArgs(rule, args);
  if (bad) return bad;
  return {
    effect: rule.effect,
    ruleId: rule.id,
    reason: rule.effect === "allow" ? "allowed by policy" : "approval required",
    ...(rule.rateLimit ? { rateLimitPerMinute: rule.rateLimit.perMinute } : {}),
  };
}
