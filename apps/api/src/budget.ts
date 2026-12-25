import type { Feature, LlmProvider, LlmRequest, LlmResponse, ModelTier } from "@field/ai";
import type { Clock } from "@field/shared";
import type { Pool } from "pg";
import { z } from "zod";
import { AppError } from "./errors.js";

export const BUDGET_BUCKETS = ["extract", "judge"] as const satisfies readonly Feature[];
export type BudgetBucket = (typeof BUDGET_BUCKETS)[number];
export type BucketLimit = { calls: number; micros: number };
export type BudgetLimits = Record<BudgetBucket, BucketLimit>;

export const BUDGET_EXHAUSTED_MESSAGE =
  "The daily limit for live AI calls has been reached. Try again tomorrow, or use the recorded transcript fixtures.";

const MICROS_PER_USD = 1_000_000;
const LIVE_PROVIDERS = new Set(["claude-cli", "api"]);
const USD_PER_MTOK: Record<ModelTier, { input: number; output: number }> = {
  fast: { input: 1, output: 5 },
  smart: { input: 3, output: 15 },
};

const limitEnv = z.object({
  calls: z.coerce.number().int().min(0),
  usd: z.coerce.number().min(0),
});

/** Per bucket and UTC day. DAILY_BUDGET_USD sets every bucket; DAILY_USD_<BUCKET> overrides one. */
export function parseBudgetLimits(env: Record<string, string | undefined>): BudgetLimits {
  const out = {} as BudgetLimits;
  for (const bucket of BUDGET_BUCKETS) {
    const key = bucket.toUpperCase();
    const parsed = limitEnv.parse({
      calls: env[`DAILY_CALLS_${key}`] ?? 200,
      usd: env[`DAILY_USD_${key}`] ?? env.DAILY_BUDGET_USD ?? 2,
    });
    out[bucket] = { calls: parsed.calls, micros: Math.round(parsed.usd * MICROS_PER_USD) };
  }
  return out;
}

export type Reservation = { day: string; bucket: BudgetBucket; estimateMicros: number };

export type Budget = {
  reserve(bucket: BudgetBucket, estimateMicros: number): Promise<Reservation | null>;
  settle(reservation: Reservation, actualMicros: number): Promise<void>;
  release(reservation: Reservation): Promise<void>;
};

function assertMicros(value: number, what: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${what} must be a finite non-negative number, got ${value}`);
  }
}

export function createBudget(pool: Pool, clock: Clock, limits: BudgetLimits): Budget {
  const day = () => new Date(clock.now()).toISOString().slice(0, 10);
  return {
    async reserve(bucket, estimateMicros) {
      if (!BUDGET_BUCKETS.includes(bucket))
        throw new RangeError(`Unknown budget bucket: ${bucket}`);
      assertMicros(estimateMicros, "estimate");
      const limit = limits[bucket];
      if (limit.calls < 1 || limit.micros < 1) return null;
      const reservedDay = day();
      const { rowCount } = await pool.query(
        `INSERT INTO daily_budget (day, bucket, spent_micros, calls) VALUES ($1, $2, $3, 1)
         ON CONFLICT (day, bucket) DO UPDATE
           SET calls = daily_budget.calls + 1, spent_micros = daily_budget.spent_micros + $3
           WHERE daily_budget.calls < $4 AND daily_budget.spent_micros < $5`,
        [reservedDay, bucket, estimateMicros, limit.calls, limit.micros],
      );
      return rowCount === 1 ? { day: reservedDay, bucket, estimateMicros } : null;
    },
    async settle({ day: reservedDay, bucket, estimateMicros }, actualMicros) {
      assertMicros(actualMicros, "actual cost");
      await pool.query(
        `UPDATE daily_budget SET spent_micros = GREATEST(0, spent_micros + $3)
         WHERE day = $1 AND bucket = $2`,
        [reservedDay, bucket, actualMicros - estimateMicros],
      );
    },
    async release({ day: reservedDay, bucket, estimateMicros }) {
      await pool.query(
        `UPDATE daily_budget
         SET spent_micros = GREATEST(0, spent_micros - $3)
         WHERE day = $1 AND bucket = $2`,
        [reservedDay, bucket, estimateMicros],
      );
    },
  };
}

function costMicros(tier: ModelTier, inputTokens: number, outputTokens: number): number {
  const rate = USD_PER_MTOK[tier];
  return Math.ceil(inputTokens * rate.input + outputTokens * rate.output);
}

function estimateMicros(req: LlmRequest): number {
  const chars = req.system.length + req.messages.reduce((n, m) => n + m.content.length, 0);
  return costMicros(req.tier, Math.ceil(chars / 4), req.maxOutputTokens);
}

export function guardProvider(
  provider: LlmProvider,
  budget: Budget,
  options: { maxCalls?: number } = {},
): LlmProvider {
  if (!LIVE_PROVIDERS.has(provider.name)) return provider;
  const maxCalls = options.maxCalls ?? Infinity;
  let used = 0;
  return {
    name: provider.name,
    async complete(req, signal) {
      if (used >= maxCalls) {
        throw new AppError(429, "budget_exhausted", BUDGET_EXHAUSTED_MESSAGE);
      }
      used++;
      const estimate = estimateMicros(req);
      const reservation = await budget.reserve(req.feature, estimate);
      if (!reservation) {
        throw new AppError(429, "budget_exhausted", BUDGET_EXHAUSTED_MESSAGE);
      }
      let res: LlmResponse;
      try {
        res = await provider.complete(req, signal);
      } catch (err) {
        await budget.release(reservation);
        throw err;
      }
      const { inputTokens, outputTokens } = res.usage;
      const reported = inputTokens > 0 || outputTokens > 0;
      await budget.settle(
        reservation,
        reported ? costMicros(req.tier, inputTokens, outputTokens) : estimate,
      );
      return res;
    },
  };
}
