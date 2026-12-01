import { describe, expect, it } from "vitest";
import { canonicalJson, createLogger } from "./index.js";

describe("Date and Error serialization", () => {
  const when = new Date("2026-12-01T10:00:00.000Z");

  it("canonicalJson writes a Date as its ISO string", () => {
    expect(canonicalJson({ at: when })).toBe('{"at":"2026-12-01T10:00:00.000Z"}');
    expect(canonicalJson({ at: new Date("2026-12-01T10:00:01.000Z") })).not.toBe(
      canonicalJson({ at: when }),
    );
  });

  it("canonicalJson writes an Error as name and message", () => {
    expect(canonicalJson({ err: new TypeError("boom") })).toBe(
      '{"err":{"message":"boom","name":"TypeError"}}',
    );
  });

  it("logger keeps the Date and the Error name but not the message", () => {
    const lines: string[] = [];
    const log = createLogger({ write: (l) => lines.push(l) });
    log.error("failed", { at: when, err: new RangeError("bad"), text: "dropped" });
    const entry = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
    expect(entry.at).toBe("2026-12-01T10:00:00.000Z");
    expect(entry.err).toEqual({ name: "RangeError" });
    expect(lines[0]).not.toContain("bad");
    expect(entry).not.toHaveProperty("text");
  });
});
