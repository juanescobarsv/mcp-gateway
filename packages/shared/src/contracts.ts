import { z } from "zod";

export const DecisionSchema = z.enum(["allow", "deny", "needs_approval"]);
export type Decision = z.infer<typeof DecisionSchema>;

const Count = z.number().int().min(0);

export const RedactionCountsSchema = z.object({
  email: Count,
  phone: Count,
  ssn: Count,
  card: Count,
  apiKey: Count,
});
export type RedactionCounts = z.infer<typeof RedactionCountsSchema>;

export const InjectionVerdictSchema = z.object({
  score: z.number().min(0).max(1),
  verdict: z.enum(["clean", "quarantined"]),
  signals: z.array(z.string()),
});
export type InjectionVerdict = z.infer<typeof InjectionVerdictSchema>;

export const ToolRuleSchema = z.object({
  id: z.string().min(1),
  effect: DecisionSchema,
  rateLimit: z
    .object({ max: z.number().int().positive(), windowSeconds: z.number().int().positive() })
    .optional(),
});
export type ToolRule = z.infer<typeof ToolRuleSchema>;

export const PolicySchema = z.object({
  version: z.number().int().positive(),
  default: z.literal("deny"),
  roles: z.record(z.string().min(1), z.record(z.string().min(1), ToolRuleSchema)),
});
export type Policy = z.infer<typeof PolicySchema>;

export const MAX_ARGS_DEPTH = 32;
export const MAX_ARGS_NODES = 10_000;

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const unstorable = (text: string) => text.includes("\0") || LONE_SURROGATE.test(text);

function argsWithinBounds(value: unknown): boolean {
  let nodes = 0;
  const stack: [unknown, number][] = [[value, 0]];
  for (let top = stack.pop(); top; top = stack.pop()) {
    const [item, depth] = top;
    nodes += 1;
    if (nodes > MAX_ARGS_NODES || depth > MAX_ARGS_DEPTH) return false;
    if (typeof item === "string" && unstorable(item)) return false;
    if (item !== null && typeof item === "object") {
      for (const [key, child] of Object.entries(item)) {
        if (unstorable(key)) return false;
        stack.push([child, depth + 1]);
      }
    }
  }
  return true;
}

export const BoundedArgsSchema = z
  .record(z.string(), z.unknown())
  .refine(argsWithinBounds, "arguments too large, too deeply nested, or contain unstorable text");

export const ToolCallRequestSchema = z.object({
  role: z.string().min(1),
  tool: z.string().min(1),
  args: z.record(z.string(), z.unknown()),
});
export type ToolCallRequest = z.infer<typeof ToolCallRequestSchema>;

export const CallOutcomeSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("completed"),
    traceId: z.string(),
    content: z.string(),
    redactions: RedactionCountsSchema,
  }),
  /** The gateway refused the call and it did not run. */
  z.object({
    status: z.literal("denied"),
    traceId: z.string(),
    ruleId: z.string(),
    reason: z.string(),
  }),
  /** The policy allowed the call, but there is no result; `reason` says whether it ran. */
  z.object({
    status: z.literal("failed"),
    traceId: z.string(),
    ruleId: z.string(),
    reason: z.string(),
  }),
  z.object({ status: z.literal("pending_approval"), traceId: z.string(), approvalId: z.string() }),
  z.object({
    status: z.literal("quarantined"),
    traceId: z.string(),
    resultId: z.string(),
    signals: z.array(z.string()),
  }),
]);
export type CallOutcome = z.infer<typeof CallOutcomeSchema>;

export const AUDIT_KINDS = [
  "policy.loaded",
  "call.decided",
  "call.completed",
  "approval.requested",
  "approval.decided",
  "approval.executed",
  "auth.rejected",
  "anchor",
] as const;

/** What became of a call after the decision. `unknown` means that no process recorded a result. */
export const CallResultSchema = z.enum([
  "completed",
  "quarantined",
  "failed",
  "not_sent",
  "unknown",
]);
export type CallResult = z.infer<typeof CallResultSchema>;

export const AuditBodySchema = z.object({
  v: z.literal(1),
  kind: z.enum(AUDIT_KINDS),
  at: z.iso.datetime(),
  traceId: z.string().optional(),
  actor: z.discriminatedUnion("type", [
    z.object({ type: z.literal("agent"), keyId: z.string(), role: z.string() }),
    z.object({ type: z.literal("operator"), operatorId: z.string() }),
  ]),
  tool: z.string().optional(),
  effect: DecisionSchema.optional(),
  ruleId: z.string().optional(),
  outcome: CallResultSchema.optional(),
  argsFp: z.string().optional(),
  outputFp: z.string().optional(),
  redactions: RedactionCountsSchema.optional(),
  injection: InjectionVerdictSchema.optional(),
  latency: z.object({ totalMs: z.number().min(0), upstreamMs: z.number().min(0) }).optional(),
  policy: z.object({ version: z.number().int().positive(), sha: z.string() }).optional(),
  approvalId: z.string().optional(),
});
export type AuditBody = z.infer<typeof AuditBodySchema>;
