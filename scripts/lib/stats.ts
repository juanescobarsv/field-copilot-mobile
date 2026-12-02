export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) throw new RangeError("percentile of an empty list");
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (rank - lo);
}

export type Spread = { min: number; max: number };

export type RunSummary = { n: number; p50: number; p95: number };

export type LatencySummary = {
  runs: RunSummary[];
  pooled: RunSummary;
  p50Spread: Spread;
  p95Spread: Spread;
};

const spread = (values: number[]): Spread => ({
  min: Math.min(...values),
  max: Math.max(...values),
});

const summarizeRun = (values: readonly number[]): RunSummary => ({
  n: values.length,
  p50: percentile(values, 50),
  p95: percentile(values, 95),
});

export function summarizeRuns(runs: readonly (readonly number[])[]): LatencySummary {
  const summaries = runs.map(summarizeRun);
  return {
    runs: summaries,
    pooled: summarizeRun(runs.flat()),
    p50Spread: spread(summaries.map((r) => r.p50)),
    p95Spread: spread(summaries.map((r) => r.p95)),
  };
}
