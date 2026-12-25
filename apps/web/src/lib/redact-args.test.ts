import { describe, expect, it } from "vitest";
import { synthSecret } from "@mcpgw/shared";
import { redactArgs } from "./approvals";

const KEY = "0123456789abcdef0123456789abcdef";

describe("redactArgs", () => {
  it("redacts phone, ssn, card and key-shaped values that follow a newline or tab", () => {
    const apiKey = synthSecret("api");
    const phone = "+1 415 555 0132";
    const ssn = "123-45-6789";
    const card = "4111 1111 1111 1111";
    const out = redactArgs(
      {
        body: `line one\n${phone}\n${ssn}\t${card}\n${apiKey}`,
        nested: { list: [`x\n${apiKey}`] },
        amount: 5,
      },
      KEY,
    );
    for (const raw of [phone, ssn, card, apiKey]) expect(out).not.toContain(raw);
    for (const placeholder of ["[PHONE_", "[SSN_", "[CARD_", "[API_KEY_"]) {
      expect(out).toContain(placeholder);
    }
    expect(out).toContain('"amount":5');
  });

  it("redacts numbers and values that need their field name as context", () => {
    const out = redactArgs({ card: 4111111111111111, ssn: "219099999", note: "ok" }, KEY);
    expect(out).toBe('{"card":"[CARD_1]","ssn":"[SSN_1]","note":"ok"}');
  });

  it("shows hidden characters to the approver as markers", () => {
    const bidi = String.fromCodePoint(0x202e);
    const tag = String.fromCodePoint(0xe0041);
    expect(redactArgs({ note: `pay${bidi}05${tag}` }, KEY)).toBe(
      '{"note":"pay\u27e8U+202E\u27e905\u27e8U+E0041\u27e9"}',
    );
  });

  it("leaves plain values readable", () => {
    expect(redactArgs({ customer_id: "1", amount: 50 }, KEY)).toBe(
      '{"customer_id":"1","amount":50}',
    );
  });
});
