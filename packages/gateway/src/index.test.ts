import { describe, expect, it } from "vitest";
import { decide } from "./index";

describe("decide", () => {
  it("denies by default", () => {
    expect(decide()).toBe("deny");
  });
});
