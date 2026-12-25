import type { Span } from "./detectors.js";

/** The part of the text a placeholder replaces, and the quote to put around it, if any. */
export interface Cut {
  start: number;
  end: number;
  quote: string;
}

const NUMBER = /-?\d[\d.eE+-]*/y;
const KEY_BEFORE = /(\\+")\s*:\s*$/;
const VALUE_END = /^\s*[,}\]]/;
const CONTEXT = 64;

/** A number in JSON that sits inside a JSON string: the key's own closing quote shows the escape. */
function nestedQuote(text: string, span: Span): string {
  if (!VALUE_END.test(text.slice(span.end, span.end + CONTEXT))) return "";
  return KEY_BEFORE.exec(text.slice(Math.max(0, span.start - CONTEXT), span.start))?.[1] ?? "";
}

/**
 * A placeholder is not a JSON number, so one that replaces a bare number becomes a string and takes
 * the whole number with it. `spans` must be sorted and must not overlap. The scan starts at the
 * first bracket, because tool output can put prose before the JSON. A line break ends any open
 * string: JSON strings hold no raw line breaks, so a stray quote in prose affects only its line.
 */
export function placeholderCuts(text: string, spans: Span[]): Cut[] {
  const cuts: Cut[] = spans.map(({ start, end }) => ({ start, end, quote: "" }));
  const open = /[[{]/.exec(text);
  if (!open) return cuts;
  let inString = false;
  let next = 0;
  let i = open.index;
  while (next < spans.length && (spans[next] as Span).start < i) next += 1;
  while (i < text.length && next < spans.length) {
    const span = spans[next] as Span;
    if (inString && i >= span.start) {
      const quote = nestedQuote(text, span);
      cuts[next] = { start: span.start, end: span.end, quote };
      next += 1;
      i = span.end;
      continue;
    }
    const char = text[i] as string;
    if (char === '"') inString = !inString;
    else if (char === "\n") inString = false;
    if (inString || !/[-\d]/.test(char)) {
      i += inString && char === "\\" ? 2 : 1;
      if (!inString) while (next < spans.length && (spans[next] as Span).start < i) next += 1;
      continue;
    }
    NUMBER.lastIndex = i;
    const end = NUMBER.exec(text) ? NUMBER.lastIndex : i + 1;
    if (span.start >= i && span.end <= end) cuts[next] = { start: i, end, quote: '"' };
    while (next < spans.length && (spans[next] as Span).start < end) next += 1;
    i = end;
  }
  return cuts;
}
