import { expect, it } from "vitest";
import { APP_NAME } from "./version";

it("exposes the app name", () => {
  expect(APP_NAME).toBe("MCP Gateway");
});
