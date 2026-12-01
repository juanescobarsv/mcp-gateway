import { randomBytes } from "node:crypto";

export const UNTRUSTED_OPEN = "<<<UNTRUSTED";
export const UNTRUSTED_CLOSE = "<<<END UNTRUSTED";

const NONCE_FORMAT = /^[0-9a-f]{16,64}$/;
export const TOOL_FORMAT = /^[a-z][a-z0-9_]{0,63}$/;

export const createNonce = (): string => randomBytes(12).toString("hex");

export function neutralizeDelimiters(text: string, nonce: string): string {
  return (
    text
      .replace(
        /[\u200b-\u200d\u2060\ufeff]/g,
        (c) => `\u27e8U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}\u27e9`,
      )
      .replace(/[\uff1c\ufe64\u22d8]/g, "<")
      .replace(/\r(?=\n|$)/g, "")
      // eslint-disable-next-line no-control-regex -- VT and FF are deliberate line separators
      .replace(/[\r\u001c-\u001e\u2028\u2029\u0085\u000b\u000c]/g, " ")
      .replace(/<(?=<<)/g, "<\u00b7")
      .replaceAll(nonce, "[nonce]")
  );
}

export function wrapUntrusted(nonce: string, tool: string, content: string): string {
  if (!NONCE_FORMAT.test(nonce)) throw new Error("Invalid nonce");
  if (!TOOL_FORMAT.test(tool)) throw new Error("Invalid tool name");
  return [
    `${UNTRUSTED_OPEN} nonce=${nonce} tool=${tool}>>>`,
    neutralizeDelimiters(content, nonce),
    `${UNTRUSTED_CLOSE} nonce=${nonce}>>>`,
  ].join("\n");
}

export function quarantineNotice(quarantineId: string): string {
  return `Tool output withheld: flagged as a possible prompt injection. Quarantine id: ${quarantineId}`;
}
