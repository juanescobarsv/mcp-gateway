import { DecisionSchema, type Decision } from "@mcpgw/shared";

export * from "./upstreams/index.js";

/** Placeholder policy: deny by default until the policy engine lands (docs/plan.md). */
export function decide(): Decision {
  return DecisionSchema.parse("deny");
}
