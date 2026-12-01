import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { and, eq, gt, max } from "drizzle-orm";
import { z } from "zod";
import { AuditBodySchema, schema, type Db } from "@mcpgw/shared";
import type { Gateway } from "../pipeline/gateway.js";
import { quantile, spread, timeCalls, type Spread } from "./stats.js";

export const BenchOptionsSchema = z
  .object({
    calls: z.coerce.number().int().min(1).default(500),
    concurrency: z.coerce.number().int().min(1).default(10),
    runs: z.coerce.number().int().min(1).default(5),
  })
  .strict();
export type BenchOptions = z.infer<typeof BenchOptionsSchema>;

const TOOL = "tickets_list";
const ARGS = { status: "open" };

export interface ModeResult {
  concurrency: number;
  directP50: number;
  directP95: number;
  gatewayP50: number;
  gatewayP95: number;
  addedP50: number;
  addedP95: number;
  upstreamP50: number;
  overheadP50: number;
}

export interface BenchDeps {
  gateway: Gateway;
  direct: Client;
  db: Db;
  agentKeyId: string;
}

export interface BenchReport {
  options: BenchOptions;
  runs: ModeResult[][];
}

async function headSeq(db: Db): Promise<number> {
  const [row] = await db.select({ seq: max(schema.auditEvents.seq) }).from(schema.auditEvents);
  return row?.seq ?? 0;
}

async function completedLatencies(db: Db, after: number) {
  const rows = await db
    .select({ body: schema.auditEvents.body })
    .from(schema.auditEvents)
    .where(and(eq(schema.auditEvents.kind, "call.completed"), gt(schema.auditEvents.seq, after)));
  return rows.flatMap((r) => {
    const latency = AuditBodySchema.parse(JSON.parse(r.body)).latency;
    return latency ? [latency] : [];
  });
}

async function runMode(deps: BenchDeps, calls: number, concurrency: number): Promise<ModeResult> {
  const direct = await timeCalls(calls, concurrency, async () => {
    const res = await deps.direct.callTool({ name: TOOL, arguments: ARGS });
    if (res.isError) throw new Error("direct upstream call failed");
  });
  const after = await headSeq(deps.db);
  const gateway = await timeCalls(calls, concurrency, async () => {
    const out = await deps.gateway.handleCall({
      agentKeyId: deps.agentKeyId,
      role: "support",
      tool: TOOL,
      args: ARGS,
    });
    if (out.status !== "completed") throw new Error(`gateway call was ${out.status}`);
  });
  const fields = await completedLatencies(deps.db, after);
  if (fields.length !== calls) {
    throw new Error(`expected ${calls} call.completed latencies, found ${fields.length}`);
  }
  return {
    concurrency,
    directP50: quantile(direct, 0.5),
    directP95: quantile(direct, 0.95),
    gatewayP50: quantile(gateway, 0.5),
    gatewayP95: quantile(gateway, 0.95),
    addedP50: quantile(gateway, 0.5) - quantile(direct, 0.5),
    addedP95: quantile(gateway, 0.95) - quantile(direct, 0.95),
    upstreamP50: quantile(
      fields.map((l) => l.upstreamMs),
      0.5,
    ),
    overheadP50: quantile(
      fields.map((l) => l.totalMs - l.upstreamMs),
      0.5,
    ),
  };
}

export async function runBench(deps: BenchDeps, options: BenchOptions): Promise<BenchReport> {
  const modes = [...new Set([1, options.concurrency])];
  const runs: ModeResult[][] = [];
  for (let run = 0; run < options.runs; run++) {
    const results: ModeResult[] = [];
    for (const concurrency of modes) {
      results.push(await runMode(deps, options.calls, concurrency));
    }
    runs.push(results);
  }
  return { options, runs };
}

const ms = (v: number) => v.toFixed(2);
const range = (s: Spread) => `min=${ms(s.min)} max=${ms(s.max)} range=${ms(s.range)}`;

export function formatBench(report: BenchReport): string[] {
  const { options, runs } = report;
  const lines = [
    `bench tool=${TOOL} calls=${options.calls} runs=${options.runs} unit=ms (in-process gateway vs direct in-memory upstream, added = gateway - direct per percentile)`,
  ];
  runs.forEach((modes, i) => {
    for (const m of modes) {
      lines.push(
        `run=${i + 1} concurrency=${m.concurrency} direct_p50=${ms(m.directP50)} gateway_p50=${ms(m.gatewayP50)} added_p50=${ms(m.addedP50)} added_p95=${ms(m.addedP95)} upstream_p50=${ms(m.upstreamP50)} gateway_overhead_p50=${ms(m.overheadP50)}`,
      );
    }
  });
  for (const concurrency of new Set(runs.flatMap((r) => r.map((m) => m.concurrency)))) {
    const all = runs.flatMap((r) => r.filter((m) => m.concurrency === concurrency));
    lines.push(
      `spread concurrency=${concurrency} runs=${all.length} added_p50 ${range(spread(all.map((m) => m.addedP50)))} | added_p95 ${range(spread(all.map((m) => m.addedP95)))}`,
    );
  }
  return lines;
}
