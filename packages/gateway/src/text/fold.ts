/**
 * Text prepared for matching. `at[i]` is the offset in the original text of folded unit `i`, and
 * the last entry is the original length, so a match can be cut out of the original.
 */
export interface Folded {
  text: string;
  at?: number[];
}

// The lookbehind starts each run of backslashes once, which keeps the scan linear. A run covers
// JSON nested inside a JSON string, where each level doubles the backslashes.
const ESCAPE = /(?<!\\)\\+(?:u[0-9a-fA-F]{4}|[nrtbf"/])/g;
const CONTROL: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: " ", f: " " };

// Invisible code points: zero-width, bidi, tag characters, variation selectors, fillers.
const HIDDEN = /\p{Default_Ignorable_Code_Point}/gu;
const TAG = /[\u{e0020}-\u{e007e}]/gu;
const SPACE_LIKE = /(?![ -])[\p{Zs}\p{Pd}\u2212]/gu;
const WIDE = /[\uff10-\uff19\uff20\uff0e]/g;

function rewrite(input: Folded, pattern: RegExp, to: (match: string) => string): Folded {
  const { text } = input;
  let out = "";
  let cursor = 0;
  const at: number[] = [];
  const origin = (i: number): number => input.at?.[i] ?? i;
  const keep = (end: number): void => {
    out += text.slice(cursor, end);
    for (let i = cursor; i < end; i++) at.push(origin(i));
  };
  for (const m of text.matchAll(pattern)) {
    keep(m.index);
    const replacement = to(m[0]);
    out += replacement;
    for (let i = 0; i < replacement.length; i++) at.push(origin(m.index));
    cursor = m.index + m[0].length;
  }
  if (cursor === 0) return input;
  keep(text.length);
  at.push(origin(text.length));
  return { text: out, at };
}

function unescapeOne(match: string): string {
  const code = match.replace(/^\\+/, "");
  if (code.length > 1) return String.fromCharCode(Number.parseInt(code.slice(1), 16));
  return CONTROL[code] ?? code;
}

const unescapeJson = (text: string): Folded => rewrite({ text }, ESCAPE, unescapeOne);

const toAscii = (input: Folded): Folded =>
  rewrite(
    // A dash becomes a space: "SSN\u2014219-09-9999" must not look like a longer dashed id.
    rewrite(input, SPACE_LIKE, () => " "),
    WIDE,
    (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0),
  );

/**
 * Views of the text for detection: string escapes decoded, Unicode separators as ASCII, and hidden
 * characters either dropped (they split a value) or read as a space (they sit next to one).
 */
export function foldForDetection(text: string): Folded[] {
  const decoded = unescapeJson(text);
  const dropped = rewrite(decoded, HIDDEN, () => "");
  if (dropped === decoded) return [toAscii(decoded)];
  return [toAscii(dropped), toAscii(rewrite(decoded, HIDDEN, () => " "))];
}

const tagToAscii = (c: string): string => String.fromCharCode((c.codePointAt(0) ?? 0) - 0xe0000);

/** The text as written plus every reading of it that a model could follow. */
export function scoringViews(text: string): string[] {
  const decoded = unescapeJson(text).text;
  const views = [text, decoded, ...foldForDetection(text).map((v) => v.text)];
  const tags = decoded.match(TAG);
  if (tags) views.push(decoded.replace(TAG, tagToAscii), tags.map(tagToAscii).join(""));
  // In JSON each string starts its own line, as it would if the field were read alone.
  if (/^\s*[[{"]/.test(text)) views.push(decoded.replaceAll('"', "\n"));
  return [...new Set(views)];
}

/** Replaces invisible characters with a marker such as U+202E in angle brackets. */
export function revealHidden(text: string): string {
  return text.replace(HIDDEN, (c, offset: number) => {
    const code = c.codePointAt(0) ?? 0;
    // One presentation selector after a visible character is ordinary emoji text.
    const emoji = code === 0xfe0f || code === 0xfe0e;
    if (
      emoji &&
      offset > 0 &&
      !/\p{Default_Ignorable_Code_Point}$/u.test(text.slice(offset - 2, offset))
    )
      return c;
    return `\u27e8U+${code.toString(16).toUpperCase().padStart(4, "0")}\u27e9`;
  });
}
