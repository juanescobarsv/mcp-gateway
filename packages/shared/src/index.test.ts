import { describe, expect, it } from "vitest";
import { ToolCallRequestSchema } from "./index";

describe("ToolCallRequestSchema", () => {
  it("accepts a well-formed request", () => {
    expect(
      ToolCallRequestSchema.safeParse({ role: "support", tool: "tickets.read", args: {} }).success,
    ).toBe(true);
  });
  it("rejects an unknown role", () => {
    expect(
      ToolCallRequestSchema.safeParse({ role: "root", tool: "tickets.read", args: {} }).success,
    ).toBe(false);
  });
});
