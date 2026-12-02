import { DEMO_ERROR } from "./demo";

export const MAX_BODY_BYTES = 1024;
export const WINDOW_MS = 60_000;
export const LIMIT_DEFAULT = 120;
export const LIMIT_HEAVY = 10;
const MAX_TRACKED = 10_000;

/** Every route a demo visitor may read. Anything not listed is refused (deny by default). */
const READ_PATHS: readonly RegExp[] = [
  /^\/$/,
  /^\/(calls|approvals|policies|audit|redactions)$/,
  /^\/redactions\/[0-9a-f-]{36}$/,
  /^\/api\/calls$/,
  /^\/api\/audit\/verify$/,
  /^\/login$/,
];
const HEAVY_PATHS: readonly RegExp[] = [/^\/api\/audit\/verify$/];

export interface GuardInput {
  method: string;
  pathname: string;
  contentLength: number | null;
  ip: string;
  now?: number;
}

export type GuardResult =
  | { allow: true }
  | { allow: false; status: 403 | 404 | 413 | 429; error: string; retryAfter?: number };

const hits = new Map<string, { start: number; count: number }>();

export function resetLimiter(): void {
  hits.clear();
}

function overLimit(key: string, limit: number, now: number): number | null {
  if (hits.size >= MAX_TRACKED) {
    for (const [k, v] of hits) if (now - v.start >= WINDOW_MS) hits.delete(k);
    if (hits.size >= MAX_TRACKED) hits.clear();
  }
  const entry = hits.get(key);
  if (!entry || now - entry.start >= WINDOW_MS) {
    hits.set(key, { start: now, count: 1 });
    return null;
  }
  entry.count += 1;
  return entry.count > limit ? Math.ceil((entry.start + WINDOW_MS - now) / 1000) : null;
}

export function demoGuard(input: GuardInput): GuardResult {
  const { method, pathname, contentLength, ip, now = Date.now() } = input;
  if (contentLength !== null && contentLength > MAX_BODY_BYTES) {
    return { allow: false, status: 413, error: "payload_too_large" };
  }
  if (method !== "GET" && method !== "HEAD") {
    return { allow: false, status: 403, error: DEMO_ERROR };
  }
  if (!READ_PATHS.some((p) => p.test(pathname))) {
    return { allow: false, status: 404, error: "not_found" };
  }
  const heavy = HEAVY_PATHS.some((p) => p.test(pathname));
  const retryAfter = overLimit(
    `${heavy ? "h" : "d"}:${ip}`,
    heavy ? LIMIT_HEAVY : LIMIT_DEFAULT,
    now,
  );
  if (retryAfter !== null) return { allow: false, status: 429, error: "rate_limited", retryAfter };
  return { allow: true };
}
