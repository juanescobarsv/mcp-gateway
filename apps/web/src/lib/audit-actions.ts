"use server";

import { verifyChain, type VerifyResult } from "@mcpgw/gateway/audit";
import { requireOperator } from "./auth";
import { getDb } from "./db";

export async function verifyAuditChain(): Promise<VerifyResult> {
  await requireOperator();
  return verifyChain(getDb());
}
