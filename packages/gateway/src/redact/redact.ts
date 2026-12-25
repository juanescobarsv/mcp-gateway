import { createHmac } from "node:crypto";
import type { RedactionCounts } from "@mcpgw/shared";
import { PLACEHOLDER_LABEL, findSpans, type Span } from "./detectors.js";
import { placeholderCuts, type Cut } from "./json-numbers.js";

export interface RedactionResult {
  text: string;
  counts: RedactionCounts;
  fingerprint: string;
}

function resolveOverlaps(spans: Span[]): Span[] {
  const byLength = [...spans].sort(
    (a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start,
  );
  const kept: Span[] = [];
  for (const span of byLength) {
    if (!kept.some((k) => span.start < k.end && k.start < span.end)) kept.push(span);
  }
  return kept.sort((a, b) => a.start - b.start);
}

export const detect = (input: string): Span[] => resolveOverlaps(findSpans(input));

export function redact(input: string, hmacKey: string): RedactionResult {
  if (!hmacKey) throw new Error("redact requires a non-empty HMAC key");
  const counts: RedactionCounts = { email: 0, phone: 0, ssn: 0, card: 0, apiKey: 0 };
  let text = "";
  let cursor = 0;
  const spans = detect(input);
  const cuts = placeholderCuts(input, spans);
  for (const [i, { type }] of spans.entries()) {
    const { start, end, quote } = cuts[i] as Cut;
    counts[type] += 1;
    text += `${input.slice(cursor, start)}${quote}[${PLACEHOLDER_LABEL[type]}_${counts[type]}]${quote}`;
    cursor = end;
  }
  text += input.slice(cursor);
  const fingerprint = createHmac("sha256", hmacKey).update(text).digest("hex");
  return { text, counts, fingerprint };
}
