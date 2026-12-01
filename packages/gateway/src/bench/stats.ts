export function quantile(values: readonly number[], q: number): number {
  if (values.length === 0) throw new Error("quantile of an empty sample");
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil(q * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1] ?? 0;
}

export interface Spread {
  min: number;
  max: number;
  range: number;
}

export function spread(values: readonly number[]): Spread {
  if (values.length === 0) throw new Error("spread of an empty sample");
  const min = Math.min(...values);
  const max = Math.max(...values);
  return { min, max, range: max - min };
}

export async function timeCalls(
  calls: number,
  concurrency: number,
  fn: (i: number) => Promise<void>,
): Promise<number[]> {
  const latencies: number[] = new Array<number>(calls);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < calls; i = next++) {
      const start = performance.now();
      await fn(i);
      latencies[i] = performance.now() - start;
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, calls) }, worker));
  return latencies;
}
