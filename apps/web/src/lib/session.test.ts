import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { SESSION_TTL_SECONDS, signSession, verifySession } from "./session";

const secret = randomBytes(32).toString("hex");
const operator = { sub: "op-1", email: "approver@mcpgw.local", role: "approver" as const };

describe("session cookie", () => {
  it("accepts the issued cookie", () => {
    const token = signSession(operator, secret);
    expect(verifySession(token, secret)).toMatchObject(operator);
  });

  it("rejects the cookie with one byte flipped in the body or the tag", () => {
    const token = signSession(operator, secret);
    const flip = (i: number) =>
      token.slice(0, i) + (token[i] === "A" ? "B" : "A") + token.slice(i + 1);
    expect(verifySession(token, secret)).not.toBeNull();
    expect(verifySession(flip(3), secret)).toBeNull();
    expect(verifySession(flip(token.length - 3), secret)).toBeNull();
  });

  it("rejects a cookie signed with another secret", () => {
    const token = signSession(operator, randomBytes(32).toString("hex"));
    expect(verifySession(token, secret)).toBeNull();
  });

  it("expires after 12 hours", () => {
    const issued = Date.UTC(2026, 0, 1);
    const token = signSession(operator, secret, issued);
    expect(SESSION_TTL_SECONDS).toBe(43_200);
    expect(verifySession(token, secret, issued + (SESSION_TTL_SECONDS - 1) * 1000)).not.toBeNull();
    expect(verifySession(token, secret, issued + SESSION_TTL_SECONDS * 1000)).toBeNull();
  });

  it("rejects missing and malformed tokens", () => {
    expect(verifySession(undefined, secret)).toBeNull();
    expect(verifySession("", secret)).toBeNull();
    expect(verifySession("a.b.c", secret)).toBeNull();
  });
});
