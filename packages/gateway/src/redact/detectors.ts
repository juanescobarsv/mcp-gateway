import type { RedactionCounts } from "@mcpgw/shared";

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

function validCard(match: string): boolean {
  const digits = match.replace(/\D/g, "");
  return digits.length >= 13 && digits.length <= 19 && luhnValid(digits);
}

function validSsn(match: string): boolean {
  const [area = "", group = "", serial = ""] = match.split(/[- ]/);
  const n = Number(area);
  return n !== 0 && n !== 666 && n < 900 && group !== "00" && serial !== "0000";
}

const EDGE_BEFORE = String.raw`(?<![\w-])`;
const EDGE_AFTER = String.raw`(?![\w-])`;

const DETECTORS: Detector[] = [
  {
    type: "email",
    pattern: /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g,
  },
  {
    type: "phone",
    pattern: new RegExp(
      String.raw`${EDGE_BEFORE}(?:\+1[\s.-]?|1[\s.-])?(?:\([2-9]\d{2}\)\s?|[2-9]\d{2}[\s.-]?)[2-9]\d{2}[\s.-]?\d{4}${EDGE_AFTER}`,
      "g",
    ),
  },
  {
    type: "phone",
    pattern: new RegExp(String.raw`(?<![\w+])\+[1-9]\d{7,14}${EDGE_AFTER}`, "g"),
  },
  {
    type: "ssn",
    pattern: new RegExp(String.raw`${EDGE_BEFORE}\d{3}([- ])\d{2}\1\d{4}${EDGE_AFTER}`, "g"),
    accept: validSsn,
  },
  {
    type: "card",
    pattern: new RegExp(String.raw`${EDGE_BEFORE}\d(?:[ -]?\d){12,18}${EDGE_AFTER}`, "g"),
    accept: validCard,
  },
  { type: "apiKey", pattern: /(?<![\w-])AKIA[0-9A-Za-z]{16}(?!\w)/g },
  { type: "apiKey", pattern: /(?<![\w-])gh[pousr]_[A-Za-z0-9]{36,}/g },
  { type: "apiKey", pattern: /(?<![\w-])xox[abprs]-[A-Za-z0-9-]{10,}/g },
  { type: "apiKey", pattern: /(?<![\w-])[spr]k_(?:live|test)_[A-Za-z0-9]{16,}/g },
  { type: "apiKey", pattern: /(?<![\w-])sk-[A-Za-z0-9_-]{20,}/g },
  {
    type: "apiKey",
    pattern: /(?<=\bapi[_-]?key["']?\s*[=:]\s*["']?)[A-Za-z0-9_\-./+]{16,}/gi,
  },
];

export function findSpans(text: string): Span[] {
  const spans: Span[] = [];
  for (const { type, pattern, accept } of DETECTORS) {
    for (const m of text.matchAll(pattern)) {
      if (accept && !accept(m[0])) continue;
      spans.push({ type, start: m.index, end: m.index + m[0].length });
    }
  }
  return spans;
}
