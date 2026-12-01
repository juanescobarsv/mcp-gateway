import { ErrorState } from "@/components/ui/states";
import { requireOperator } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { loadPolicyView, type PolicyView } from "@/lib/policies";
import { PolicyPanels } from "./policy-matrix";

export async function PoliciesLoader() {
  await requireOperator();
  let view: PolicyView | null;
  try {
    view = await loadPolicyView(getDb());
  } catch {
    return <ErrorState title="Could not load the policy">Try again in a moment.</ErrorState>;
  }
  return <PolicyPanels view={view} />;
}
