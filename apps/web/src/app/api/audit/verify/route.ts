import { NextResponse } from "next/server";
import { verifyChain } from "@mcpgw/gateway/audit";
import { getSession } from "@/lib/auth";
import { getDb } from "@/lib/db";

export async function GET() {
  if (!(await getSession())) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json(await verifyChain(getDb()), {
      headers: { "cache-control": "no-store" },
    });
  } catch {
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
