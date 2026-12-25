import { describe, expect, it } from "vitest";
import { canonicalJson, type AuditBody } from "@mcpgw/shared";
import {
  CallsQuerySchema,
  parseEvent,
  parseEvents,
  toCallRow,
  type StoredEvent,
} from "./audit-rows";

const body: AuditBody = {
  v: 1,
  kind: "call.completed",
  at: "2026-12-01T10:00:00.000Z",
  traceId: "t1",
  actor: { type: "agent", keyId: "key-1", role: "support" },
  tool: "tickets_get",
  effect: "allow",
  ruleId: "support.read",
  argsFp: "fp-args",
  outputFp: "fp-out",
  redactions: { email: 2, phone: 1, ssn: 0, card: 0, apiKey: 1 },
  injection: { score: 0.1, verdict: "clean", signals: [] },
  latency: { totalMs: 12, upstreamMs: 5 },
  policy: { version: 1, sha: "sha-policy" },
};

const stored = (seq: number, b: unknown = body): StoredEvent => ({
  seq,
  body: typeof b === "string" ? b : canonicalJson(b),
  hash: `h${seq}`,
  prevHash: `h${seq - 1}`,
});

describe("audit rows", () => {
  it("projects a call.completed body into detail and a call row without fingerprints", () => {
    const d = parseEvent(stored(7));
    expect(d).toMatchObject({
      seq: 7,
      agent: "key-1",
      role: "support",
      tool: "tickets_get",
      effect: "allow",
      ruleId: "support.read",
      latencyMs: 12,
      argsFp: "fp-args",
      outputFp: "fp-out",
      policySha: "sha-policy",
      hash: "h7",
      prevHash: "h6",
    });
    const row = toCallRow(d);
    expect(row).toMatchObject({ seq: 7, tool: "tickets_get" });
    expect(row).not.toHaveProperty("argsFp");
    expect(row).not.toHaveProperty("hash");
  });

  it("maps an operator actor to a null role", () => {
    const anchor = {
      v: 1,
      kind: "anchor",
      at: body.at,
      actor: { type: "operator", operatorId: "system" },
    };
    expect(parseEvent(stored(1, anchor))).toMatchObject({
      agent: "system",
      role: null,
      kind: "anchor",
    });
  });

  it("keeps a row whose body is not JSON or fails the schema, marked unreadable", () => {
    const rows = [stored(1), stored(2, "not json"), stored(3, { v: 2 }), stored(4)];
    const parsed = parseEvents(rows);
    expect(parsed.map((r) => [r.seq, r.kind])).toEqual([
      [1, "call.completed"],
      [2, "unreadable"],
      [3, "unreadable"],
      [4, "call.completed"],
    ]);
    expect(parsed[1]).toMatchObject({ at: null, agent: "-", effect: null, hash: "h2" });
  });

  it("carries the outcome of a call", () => {
    expect(parseEvent(stored(1, { ...body, outcome: "not_sent" })).outcome).toBe("not_sent");
    expect(parseEvent(stored(2)).outcome).toBeNull();
  });

  it("parses the calls query: defaults, valid input and bad input", () => {
    expect(CallsQuerySchema.parse({}).after).toBe(0);
    expect(CallsQuerySchema.parse({ after: "12" })).toEqual({ after: 12 });
    expect(CallsQuerySchema.safeParse({ after: "abc" }).success).toBe(false);
    expect(CallsQuerySchema.safeParse({ after: "-1" }).success).toBe(false);
    expect(CallsQuerySchema.safeParse({ after: "1.5" }).success).toBe(false);
  });
});
