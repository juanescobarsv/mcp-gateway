import { ErrorState } from "@/components/ui/states";
import { listApprovals, type ApprovalLists as Lists } from "@/lib/approvals";
import { requireOperator } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { hmacKey } from "@/lib/gateway";
import { ApprovalLists } from "./approval-list";

export async function ApprovalsLoader() {
  const session = await requireOperator();
  let lists: Lists;
  try {
    lists = await listApprovals(getDb(), hmacKey());
  } catch {
    return <ErrorState title="Could not load approvals">Try again in a moment.</ErrorState>;
  }
  return <ApprovalLists {...lists} canDecide={session.role === "approver"} />;
}
