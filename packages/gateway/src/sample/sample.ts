import { eq, inArray, sql } from "drizzle-orm";
import { schema, type Db } from "@mcpgw/shared";
import { loadScript } from "../demo/script.js";
import type { Gateway } from "../pipeline/gateway.js";

export const SAMPLE_FLOWS = ["flow1", "flow2", "flow3"] as const;

export interface SampleResult {
  skipped: boolean;
  calls: number;
  decided: number;
}

export async function runSample(
  gateway: Gateway,
  db: Db,
  write: (line: string) => void,
): Promise<SampleResult> {
  const [existing] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.auditEvents)
    .where(inArray(schema.auditEvents.kind, ["call.decided", "approval.decided"]));
  if ((existing?.n ?? 0) > 0) {
    write("sample: audit log already has calls, nothing added");
    return { skipped: true, calls: 0, decided: 0 };
  }

  const keys = new Map((await db.select().from(schema.agentKeys)).map((k) => [k.role, k.id]));
  const [approver] = await db
    .select({ id: schema.operators.id })
    .from(schema.operators)
    .where(eq(schema.operators.role, "approver"));
  if (!approver) throw new Error("no approver operator; run db:seed first");

  let calls = 0;
  let decided = 0;
  for (const flow of SAMPLE_FLOWS) {
    for (const step of loadScript(flow).steps) {
      const agentKeyId = keys.get(step.role);
      if (!agentKeyId) throw new Error(`no agent key for role ${step.role}; run db:seed first`);
      const outcome = await gateway.handleCall({
        agentKeyId,
        role: step.role,
        tool: step.tool,
        args: step.args,
      });
      calls += 1;
      write(`sample ${flow} ${step.role} ${step.tool}: ${outcome.status}`);
      if (outcome.status === "pending_approval" && step.waitFor) {
        const result = await gateway.decideApproval({
          id: outcome.approvalId,
          operatorId: approver.id,
          decision: step.waitFor === "executed" ? "approve" : "reject",
        });
        decided += 1;
        write(`sample ${flow} approval: ${result.ok ? result.status : result.error}`);
      }
    }
  }
  return { skipped: false, calls, decided };
}
