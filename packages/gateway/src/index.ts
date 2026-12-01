import { DecisionSchema, type Decision } from "@mcpgw/shared";

/** Placeholder policy: deny by default until the policy engine lands (docs/plan.md). */
export function decide(): Decision {
  return DecisionSchema.parse("deny");
}
