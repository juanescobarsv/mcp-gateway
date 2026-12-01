import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { CallsQuerySchema } from "@/lib/audit-rows";
import { listCallsAfter } from "@/lib/audit-queries";
import { getDb } from "@/lib/db";

export async function GET(request: NextRequest) {
  if (!(await getSession())) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const parsed = CallsQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid query" }, { status: 400 });
  }
  const rows = await listCallsAfter(getDb(), parsed.data);
  return NextResponse.json({ rows }, { headers: { "cache-control": "no-store" } });
}
