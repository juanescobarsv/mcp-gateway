import { z } from "zod";

export const RoleSchema = z.enum(["support", "billing", "admin"]);
export type Role = z.infer<typeof RoleSchema>;

export const DecisionSchema = z.enum(["allow", "deny", "needs_approval"]);
export type Decision = z.infer<typeof DecisionSchema>;

export const ToolCallRequestSchema = z.object({
  role: RoleSchema,
  tool: z.string().min(1),
  args: z.record(z.string(), z.unknown()),
});
export type ToolCallRequest = z.infer<typeof ToolCallRequestSchema>;
