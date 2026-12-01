import { describe, expect, it } from "vitest";
import { ScriptSchema, loadScript } from "./script.js";

describe("scripts", () => {
  it.each(["flow1", "flow2", "flow3"])("%s parses", (flow) => {
    const script = loadScript(flow);
    expect(script.name).toBe(flow);
    expect(script.steps.length).toBeGreaterThan(0);
  });

  it("flow1 is an allow then a deny", () => {
    expect(loadScript("flow1").steps.map((s) => s.expect)).toEqual(["completed", "denied"]);
  });

  it("rejects an unknown expectation and path traversal", () => {
    const bad = { name: "x", steps: [{ role: "a", tool: "t", args: {}, expect: "maybe" }] };
    expect(ScriptSchema.safeParse(bad).success).toBe(false);
    expect(() => loadScript("../package")).toThrow("invalid script name");
  });
});
