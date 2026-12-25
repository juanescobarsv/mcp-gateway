import type { RedactionCounts } from "@mcpgw/shared";
import { foldForDetection, type Folded } from "../text/fold.js";

export type PiiType = keyof RedactionCounts;

export interface Span {
  type: PiiType;
  start: number;
  end: number;
}

export const PLACEHOLDER_LABEL: Record<PiiType, string> = {
  email: "EMAIL",
  phone: "PHONE",
  ssn: "SSN",
  card: "CARD",
  apiKey: "API_KEY",
};

interface Detector {
  type: PiiType;
  pattern: RegExp;
  accept?: (match: string) => boolean;
  exempt?: (before: string, match: string) => boolean;
}

export function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

// Leading digits that card networks issue. One number in ten passes Luhn, so without this check
// epoch timestamps (which start with 1) and compact dates (which start with 20) read as cards.
const CARD_PREFIX = /^(?:4|5[0-8]|6|3[04-9]|2[2-7]|8[12]|9792)/;
// Old JCB numbers. Only with 15 digits, a length that no epoch timestamp has.
const OLD_JCB = /^(?:1800|2131)\d{11}$/;

function validCard(match: string): boolean {
  const digits = match.replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 19) return false;
  // Only Visa has issued 13-digit numbers.
  const issued =
    digits.length === 13
      ? digits.startsWith("4")
      : CARD_PREFIX.test(digits) || OLD_JCB.test(digits);
  return issued && luhnValid(digits);
}

function validSsn(match: string): boolean {
  const digits = match.replace(/\D/g, "");
  const area = Number(digits.slice(0, 3));
  return (
    area !== 0 &&
    area !== 666 &&
    area < 900 &&
    digits.slice(3, 5) !== "00" &&
    digits.slice(5) !== "0000"
  );
}

const notCodeReference = (match: string): boolean => !/^process\.env\./i.test(match);

const afterSkuOrPartNumber = (before: string): boolean => /\b(?:sku|part number)\W*$/i.test(before);

const imeiNumber = (before: string, match: string): boolean =>
  /\bimei\W*$/i.test(before) && /^\d{15}$/.test(match);

/** Unseparated digits after "37." are the rest of a decimal, such as a coordinate. */
const decimalPart = (before: string, match: string): boolean =>
  /\d\.$/.test(before) && /^\d+$/.test(match);

const EDGE_BEFORE = String.raw`(?<![\w-])`;
const EDGE_AFTER = String.raw`(?![\w-])`;

const DETECTORS: Detector[] = [
  {
    type: "email",
    pattern:
      /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g,
  },
  {
    type: "phone",
    pattern: new RegExp(
      String.raw`${EDGE_BEFORE}(?:\+1[\s.-]?|1[\s.-])?(?:\([2-9]\d{2}\)\s?|[2-9]\d{2}[\s.-]?)[2-9]\d{2}[\s.-]?\d{4}${EDGE_AFTER}`,
      "g",
    ),
    exempt: decimalPart,
  },
  {
    type: "phone",
    pattern: new RegExp(String.raw`(?<![\w+])\+[1-9](?:[ .-]?\d){7,14}${EDGE_AFTER}`, "g"),
  },
  {
    type: "ssn",
    pattern: new RegExp(String.raw`${EDGE_BEFORE}\d{3}([-. ])\d{2}\1\d{4}${EDGE_AFTER}`, "g"),
    accept: validSsn,
    exempt: afterSkuOrPartNumber,
  },
  {
    type: "ssn",
    pattern: /(?<=\b(?:ssn|social|tax id)\b\W{0,4}(?:is\s{1,4})?)\d{9}(?!\w)/gi,
    accept: validSsn,
  },
  {
    type: "card",
    pattern: new RegExp(String.raw`${EDGE_BEFORE}\d(?:[ -]?\d){12,18}${EDGE_AFTER}`, "g"),
    accept: validCard,
    exempt: (before, match) => imeiNumber(before, match) || decimalPart(before, match),
  },
  {
    // Dots only in the printed grouping, so a long decimal is not read as a card.
    type: "card",
    pattern: new RegExp(
      String.raw`${EDGE_BEFORE}(?:\d{4}(?:\.\d{4}){3}|\d{4}\.\d{6}\.\d{5})${EDGE_AFTER}`,
      "g",
    ),
    accept: validCard,
  },
  { type: "apiKey", pattern: /(?<![\w-])AKIA[0-9A-Za-z]{16}(?!\w)/g },
  { type: "apiKey", pattern: /(?<![\w-])gh[pousr]_[A-Za-z0-9]{36,}/g },
  { type: "apiKey", pattern: /(?<![\w-])xox[abprs]-[A-Za-z0-9-]{10,}/g },
  { type: "apiKey", pattern: /(?<![\w-])[spr]k_(?:live|test)_[A-Za-z0-9]{16,}/g },
  { type: "apiKey", pattern: /(?<![\w-])sk-[A-Za-z0-9_-]{20,}/g },
  { type: "apiKey", pattern: /(?<![\w-])github_pat_[A-Za-z0-9_]{50,}/g },
  {
    type: "apiKey",
    pattern:
      /(?<=(?:\bapi[_-]?key|\bkey|secret)["']?\s{0,4}[=:]\s{0,4}["']?)[A-Za-z0-9_\-./+]{16,}/gi,
    accept: notCodeReference,
  },
];

function scan({ text, at }: Folded): Span[] {
  const spans: Span[] = [];
  for (const { type, pattern, accept, exempt } of DETECTORS) {
    for (const m of text.matchAll(pattern)) {
      if (accept && !accept(m[0])) continue;
      if (exempt?.(text.slice(Math.max(0, m.index - 24), m.index), m[0])) continue;
      const end = m.index + m[0].length;
      spans.push({ type, start: at?.[m.index] ?? m.index, end: at?.[end] ?? end });
    }
  }
  return spans;
}

export function findSpans(text: string): Span[] {
  const views = foldForDetection(text);
  const spans = views.flatMap(scan);
  if (views.every((v) => v.text === text)) return spans;
  // Plain text can hold a backslash that is not an escape, so the text as written is scanned too.
  // Folded matches win an overlap: a raw match may start inside an escape sequence.
  const asWritten = scan({ text }).filter(
    (raw) => !spans.some((s) => raw.start < s.end && s.start < raw.end),
  );
  return [...spans, ...asWritten];
}
