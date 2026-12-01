import { describe, expect, it } from "vitest";
import { config } from "./proxy";

const pattern = new RegExp(`^${config.matcher[0]}$`);
const gated = (path: string) => pattern.test(path);

describe("proxy matcher", () => {
  it("lets /login and static assets through", () => {
    expect(gated("/login")).toBe(false);
    expect(gated("/_next/static/chunk.js")).toBe(false);
    expect(gated("/_next/image")).toBe(false);
    expect(gated("/favicon.ico")).toBe(false);
  });

  it("gates look-alike paths and app pages", () => {
    expect(gated("/calls")).toBe(true);
    expect(gated("/LOGIN")).toBe(true);
    expect(gated("/favicon.icoX")).toBe(true);
    expect(gated("/favicon-ico")).toBe(true);
    expect(gated("/_next/staticx")).toBe(true);
  });
});
