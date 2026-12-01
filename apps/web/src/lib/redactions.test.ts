import type { Db } from "@mcpgw/shared";
import { describe, expect, it } from "vitest";
import { listRedactions, splitPlaceholders } from "./redactions";

describe("splitPlaceholders", () => {
  it("marks every placeholder and keeps the text between them", () => {
    const text = "mail [EMAIL_1] call [PHONE_2], key [API_KEY_1].";
    const parts = splitPlaceholders(text);
    expect(parts.filter((p) => p.placeholder).map((p) => p.text)).toEqual([
      "[EMAIL_1]",
      "[PHONE_2]",
      "[API_KEY_1]",
    ]);
    expect(parts.map((p) => p.text).join("")).toBe(text);
    expect(parts.filter((p) => !p.placeholder).length).toBeGreaterThan(0);
  });

  it("leaves lookalike brackets as plain text", () => {
    const text = "[email_1] [EMAIL_x] [NAME_1] [EMAIL_1";
    expect(splitPlaceholders(text)).toEqual([{ text, placeholder: false }]);
  });

  it("returns no parts for empty text", () => {
    expect(splitPlaceholders("")).toEqual([]);
  });
});

describe("listRedactions", () => {
  const result = (traceId: string) => ({
    id: `id-${traceId}`,
    traceId,
    createdAt: new Date("2026-12-01T10:00:00Z"),
    quarantined: false,
    signalIds: [],
  });
  const body = (traceId: string) =>
    JSON.stringify({
      v: 1,
      kind: "call.completed",
      at: "2026-12-01T10:00:00.000Z",
      traceId,
      actor: { type: "agent", keyId: "k", role: "support" },
      redactions: { email: 3, phone: 0, ssn: 0, card: 0, apiKey: 0 },
    });
  const fakeDb = (events: { seq: number; body: string }[]) => {
    const results = [result("good"), result("bad"), result("junk")];
    let call = 0;
    return {
      select: () => {
        const first = call++ === 0;
        const chain: Record<string, unknown> = {
          from: () => chain,
          where: () => chain,
          orderBy: () => (first ? chain : Promise.resolve(events)),
          limit: () => Promise.resolve(results),
        };
        return chain;
      },
    } as unknown as Db;
  };

  it("skips malformed audit rows and keeps counts for valid ones", async () => {
    const rows = await listRedactions(
      fakeDb([
        { seq: 1, body: body("good") },
        { seq: 2, body: '{"v":1,"kind":"nope"}' },
        { seq: 3, body: "not json" },
      ]),
    );
    expect(rows.map((r) => r.counts?.email ?? null)).toEqual([3, null, null]);
  });
});
