import { DecisionSchema } from "@mcpgw/shared";
import { z } from "zod";

const required = z.boolean().default(false);

const StringArg = z.strictObject({
  type: z.literal("string"),
  required,
  maxLength: z.number().int().positive().optional(),
  enum: z.array(z.string()).min(1).optional(),
  pattern: z
    .string()
    .refine((p) => {
      try {
        new RegExp(p, "u");
        return true;
      } catch {
        return false;
      }
    }, "invalid regular expression")
    .optional(),
});

const NumberArg = z.strictObject({
  type: z.enum(["number", "integer"]),
  required,
  min: z.number().optional(),
  max: z.number().optional(),
});

export const ArgConstraintSchema = z.discriminatedUnion("type", [StringArg, NumberArg]);
export type ArgConstraint = z.infer<typeof ArgConstraintSchema>;

export const ToolRuleSchema = z.strictObject({
  id: z.string().min(1),
  effect: DecisionSchema,
  args: z.record(z.string().min(1), ArgConstraintSchema),
  rateLimit: z.strictObject({ perMinute: z.number().int().positive() }).optional(),
});
export type ToolRule = z.infer<typeof ToolRuleSchema>;

export const PolicyFileSchema = z.strictObject({
  version: z.number().int().positive(),
  default: z.literal("deny"),
  injection: z.enum(["quarantine", "flag"]),
  roles: z.record(z.string().min(1), z.record(z.string().min(1), ToolRuleSchema)),
});
export type PolicyFile = z.infer<typeof PolicyFileSchema>;

export const PolicyExpectSchema = z.array(
  z.strictObject({
    role: z.string(),
    tool: z.string(),
    args: z.record(z.string(), z.unknown()),
    effect: DecisionSchema,
  }),
);
