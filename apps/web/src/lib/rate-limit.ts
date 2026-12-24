export const WINDOW_MS = 60_000;
const MAX_TRACKED = 10_000;

const hits = new Map<string, { start: number; count: number }>();

export function resetLimiter(): void {
  hits.clear();
}

export function clearHits(key: string): void {
  hits.delete(key);
}

/** Counts a hit in this process. Returns the seconds to wait when over the limit, else null. */
export function overLimit(key: string, limit: number, now = Date.now()): number | null {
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
