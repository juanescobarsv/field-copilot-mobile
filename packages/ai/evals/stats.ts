// Copied from churn-radar packages/evals/src/stats.ts; the bootstrap takes a statistic so it covers
// ratios of sums (field precision and recall resampled by case), not only means.

const Z95 = 1.959964;

export interface Interval {
  low: number;
  high: number;
}

export function wilson(successes: number, n: number, z: number = Z95): Interval {
  if (n === 0) return { low: 0, high: 1 };
  const p = successes / n;
  const z2 = z * z;
  const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (z / (1 + z2 / n)) * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Percentile bootstrap (2.5th and 97.5th) of `stat` over resampled items, fixed seed. */
export function bootstrap<T>(
  items: readonly T[],
  stat: (sample: readonly T[]) => number,
  options: { resamples?: number; seed?: number } = {},
): Interval {
  if (items.length === 0) return { low: 0, high: 0 };
  const resamples = options.resamples ?? 5000;
  const rand = prng(options.seed ?? 26);
  const values: number[] = [];
  for (let r = 0; r < resamples; r++) {
    const sample = Array.from(items, () => items[Math.floor(rand() * items.length)] as T);
    values.push(stat(sample));
  }
  values.sort((a, b) => a - b);
  const at = (q: number) => values[Math.min(values.length - 1, Math.floor(q * values.length))] ?? 0;
  return { low: at(0.025), high: at(0.975) };
}

export function round(value: number, digits = 4): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}
