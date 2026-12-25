"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ForbiddenError as GatewayForbiddenError } from "@mcpgw/gateway";
import { assertWritable } from "./demo";
import { ForbiddenError, requireApprover } from "./auth";
import { getGateway } from "./gateway";

const DecisionFormSchema = z
  .object({
    id: z.uuid(),
    decision: z.enum(["approve", "reject"]),
    reason: z
      .string()
      .trim()
      .max(500)
      .transform((v) => v || undefined),
  })
  .refine((v) => v.decision === "approve" || v.reason !== undefined, {
    path: ["reason"],
    message: "Enter a reason to reject.",
  });

export type DecideState =
  | { ok: null }
  | { ok: true; status: "executed" | "rejected" | "failed" }
  | { ok: false; status: 400 | 403 | 404 | 409 | 410 | 503; error: string };

const FAILURES = {
  not_found: [404, "This approval no longer exists."],
  conflict: [409, "Another operator already decided this approval."],
  expired: [410, "This approval expired before it was decided."],
  audit_unavailable: [503, "The audit log is unavailable. Try again shortly."],
  audit_unrecorded: [
    503,
    "The approved call ran or may have run, but the result was not recorded. Check the target system before asking for it again.",
  ],
  config_mismatch: [
    503,
    "This admin runs with a different policy or key than the gateway. Restart it with the gateway's settings, then decide again.",
  ],
} as const;

export async function decideApprovalAction(
  _prev: DecideState,
  form: FormData,
): Promise<DecideState> {
  assertWritable();
  let operatorId: string;
  try {
    operatorId = (await requireApprover()).sub;
  } catch (error) {
    if (error instanceof ForbiddenError) {
      return { ok: false, status: 403, error: "Only approvers can decide approvals." };
    }
    throw error;
  }
  const parsed = DecisionFormSchema.safeParse({
    id: form.get("id"),
    decision: form.get("decision"),
    reason: form.get("reason") ?? "",
  });
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      error: parsed.error.issues[0]?.message ?? "Invalid decision.",
    };
  }
  let result;
  try {
    result = await (await getGateway()).decideApproval({ operatorId, ...parsed.data });
  } catch (error) {
    if (error instanceof GatewayForbiddenError) {
      return { ok: false, status: 403, error: "Only approvers can decide approvals." };
    }
    throw error;
  }
  revalidatePath("/approvals");
  if (result.ok) return { ok: true, status: result.status };
  const [status, error] = FAILURES[result.error];
  return { ok: false, status, error };
}
