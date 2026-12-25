import type { LlmProvider, LlmRequest } from "@field/ai";
import { createFakeProvider } from "@field/ai/testing";
import { fixedClock } from "@field/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBudget, guardProvider, parseBudgetLimits, type Budget } from "./budget.js";
import { migrate } from "./db/migrate.js";
import { AppError } from "./errors.js";
import { createTestDb, type TestDb } from "./test-db.js";

const START = 1_700_000_000_000;
const DAY = 86_400_000;
const T = 30_000;

const req: LlmRequest = {
  feature: "extract",
  tier: "fast",
  promptVersion: "v1",
  system: "s",
  messages: [{ role: "user", content: "hello" }],
  maxOutputTokens: 100,
  replay: { input: "x", step: 0 },
  requestId: "r1",
};

const limits = (calls: number, micros = 1_000_000_000) => ({
  extract: { calls, micros },
  judge: { calls, micros },
});

async function countRows(db: TestDb): Promise<number> {
  const { rows } = await db.pool.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM daily_budget",
  );
  return rows[0]?.n ?? -1;
}

describe("parseBudgetLimits", () => {
  const usd = (env: Record<string, string>) => {
    const { extract, judge } = parseBudgetLimits(env);
    return [extract.micros / 1_000_000, judge.micros / 1_000_000];
  };
  it("uses DAILY_BUDGET_USD for every bucket, below the per-bucket names", () => {
    expect(usd({})).toEqual([2, 2]);
    expect(usd({ DAILY_BUDGET_USD: "0" })).toEqual([0, 0]);
    expect(usd({ DAILY_BUDGET_USD: "1", DAILY_USD_JUDGE: "0.5" })).toEqual([1, 0.5]);
    expect(() => usd({ DAILY_BUDGET_USD: "one" })).toThrow();
  });
});

describe("budget guard (real Postgres, owner role)", () => {
  let db: TestDb;
  const clock = fixedClock(START);
  let budget: Budget;

  beforeAll(async () => {
    db = await createTestDb();
    await migrate(db.pool);
    budget = createBudget(db.pool, clock, limits(3));
  }, T);
  afterAll(async () => {
    await db.drop();
  }, T);

  it(
    "five parallel reserves succeed exactly 3 times with limit 3",
    async () => {
      const held = await Promise.all(Array.from({ length: 5 }, () => db.pool.connect()));
      held.forEach((c) => c.release());
      const results = await Promise.all(
        Array.from({ length: 5 }, () => budget.reserve("extract", 1)),
      );
      expect(results.filter((r) => r !== null)).toHaveLength(3);
      expect(results.filter((r) => r === null)).toHaveLength(2);
      const { rows } = await db.pool.query(
        "SELECT calls FROM daily_budget WHERE bucket = 'extract'",
      );
      expect(rows.map((r) => r.calls)).toEqual([3]);
    },
    T,
  );

  it(
    "advancing the clock one day resets the count",
    async () => {
      expect(await budget.reserve("extract", 1)).toBeNull();
      clock.advance(DAY);
      expect(await budget.reserve("extract", 1)).not.toBeNull();
      const { rows } = await db.pool.query(
        "SELECT count(*)::int AS n FROM daily_budget WHERE bucket = 'extract'",
      );
      expect(rows[0].n).toBe(2);
    },
    T,
  );

  it(
    "buckets are independent",
    async () => {
      const b = createBudget(db.pool, fixedClock(START + 5 * DAY), limits(2));
      expect(await b.reserve("extract", 1)).not.toBeNull();
      expect(await b.reserve("extract", 1)).not.toBeNull();
      expect(await b.reserve("extract", 1)).toBeNull();
      expect(await b.reserve("judge", 1)).not.toBeNull();
      expect(await b.reserve("judge", 1)).not.toBeNull();
      expect(await b.reserve("judge", 1)).toBeNull();
      const { rows } = await db.pool.query(
        "SELECT bucket, calls FROM daily_budget WHERE day = $1 ORDER BY bucket",
        [new Date(START + 5 * DAY).toISOString().slice(0, 10)],
      );
      expect(rows).toEqual([
        { bucket: "extract", calls: 2 },
        { bucket: "judge", calls: 2 },
      ]);
    },
    T,
  );

  it(
    "treats the USD cap as soft: the call that crosses it is admitted, the next is refused",
    async () => {
      const b = createBudget(db.pool, fixedClock(START + 10 * DAY), limits(100, 1000));
      const first = await b.reserve("judge", 600);
      expect(await b.reserve("judge", 600)).not.toBeNull();
      expect(await b.reserve("judge", 600)).toBeNull();
      if (!first) throw new Error("first reserve refused");
      await b.settle(first, 0);
      expect(await b.reserve("judge", 600)).not.toBeNull();
    },
    T,
  );

  it(
    "the calls cap stays hard whatever the spend",
    async () => {
      const b = createBudget(db.pool, fixedClock(START + 11 * DAY), limits(2, 1_000_000_000));
      expect(await b.reserve("extract", 1)).not.toBeNull();
      expect(await b.reserve("extract", 1)).not.toBeNull();
      expect(await b.reserve("extract", 1)).toBeNull();
    },
    T,
  );

  it(
    "rejects negative or non-finite estimates and unknown buckets",
    async () => {
      const b = createBudget(db.pool, fixedClock(START + 12 * DAY), limits(5));
      await expect(b.reserve("extract", -1)).rejects.toThrow(RangeError);
      await expect(b.reserve("extract", Number.NaN)).rejects.toThrow(RangeError);
      await expect(b.reserve("bogus" as never, 1)).rejects.toThrow(/bucket/);
      const r = await b.reserve("extract", 5);
      if (!r) throw new Error("reserve refused");
      await expect(b.settle(r, -10)).rejects.toThrow(RangeError);
      expect(await b.reserve("extract", 1)).not.toBeNull();
    },
    T,
  );

  it(
    "a failed or aborted live call refunds spend but keeps its call count",
    async () => {
      const b = createBudget(db.pool, fixedClock(START + 13 * DAY), limits(1));
      const failing: LlmProvider = {
        name: "api",
        complete: () => Promise.reject(new Error("boom")),
      };
      await expect(guardProvider(failing, b).complete(req)).rejects.toThrow("boom");
      const ok: LlmProvider = { ...createFakeProvider(["{}"]), name: "api" };
      await expect(guardProvider(ok, b).complete(req)).rejects.toMatchObject({
        code: "budget_exhausted",
      });
      const { rows } = await db.pool.query(
        "SELECT calls, spent_micros::int AS spent FROM daily_budget WHERE day = $1 AND bucket = 'extract'",
        [new Date(START + 13 * DAY).toISOString().slice(0, 10)],
      );
      expect(rows).toEqual([{ calls: 1, spent: 0 }]);
    },
    T,
  );

  it(
    "missing usage settles at the estimate instead of refunding it",
    async () => {
      const day = START + 14 * DAY;
      const b = createBudget(db.pool, fixedClock(day), limits(5));
      const live: LlmProvider = { ...createFakeProvider(["{}"]), name: "claude-cli" };
      await guardProvider(live, b).complete(req);
      const { rows } = await db.pool.query<{ spent: number }>(
        "SELECT spent_micros::int AS spent FROM daily_budget WHERE day = $1 AND bucket = 'extract'",
        [new Date(day).toISOString().slice(0, 10)],
      );
      expect(rows[0]?.spent).toBeGreaterThan(0);
    },
    T,
  );

  it(
    "a per-connection guard stops one client before the shared budget",
    async () => {
      const b = createBudget(db.pool, fixedClock(START + 15 * DAY), limits(100));
      const live: LlmProvider = { ...createFakeProvider(["{}", "{}", "{}"]), name: "api" };
      const g = guardProvider(live, b, { maxCalls: 2 });
      await g.complete(req);
      await g.complete(req);
      await expect(g.complete(req)).rejects.toMatchObject({ code: "budget_exhausted" });
      const other = guardProvider(live, b, { maxCalls: 2 });
      await expect(other.complete(req)).resolves.toBeDefined();
    },
    T,
  );

  it(
    "settle refunds the reserve-time day when the clock crosses midnight",
    async () => {
      const c = fixedClock(START + 40 * DAY);
      const b = createBudget(db.pool, c, limits(100, 1000));
      const r = await b.reserve("extract", 600);
      if (!r) throw new Error("reserve refused");
      c.advance(DAY);
      await b.settle(r, 100);
      const { rows } = await db.pool.query(
        "SELECT spent_micros::int AS spent FROM daily_budget WHERE day = $1 AND bucket = 'extract'",
        [r.day],
      );
      expect(rows).toEqual([{ spent: 100 }]);
    },
    T,
  );

  it(
    "replay and fake providers never write daily_budget; live ones do",
    async () => {
      const b = createBudget(db.pool, fixedClock(START + 20 * DAY), limits(10));
      const before = await countRows(db);
      const fake = createFakeProvider(["{}", "{}"]);
      const replayLike: LlmProvider = { ...fake, name: "replay" };
      await guardProvider(replayLike, b).complete(req);
      await guardProvider(fake, b).complete(req);
      expect(await countRows(db)).toBe(before);
      const live: LlmProvider = { ...createFakeProvider(["{}"]), name: "api" };
      await guardProvider(live, b).complete(req);
      expect(await countRows(db)).toBe(before + 1);
    },
    T,
  );

  it(
    "a refused live call throws budget_exhausted with the user-facing message",
    async () => {
      const b = createBudget(db.pool, fixedClock(START + 30 * DAY), limits(0));
      const live: LlmProvider = { ...createFakeProvider(["{}"]), name: "api" };
      const err = await guardProvider(live, b)
        .complete(req)
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe("budget_exhausted");
      expect((err as AppError).statusCode).toBe(429);
      expect((err as AppError).message).toMatch(/daily limit/i);
    },
    T,
  );
});

describe("parseBudgetLimits", () => {
  it("reads per-bucket limits from env and converts USD to micros", () => {
    const l = parseBudgetLimits({ DAILY_CALLS_EXTRACT: "7", DAILY_USD_EXTRACT: "1.5" });
    expect(l.extract).toEqual({ calls: 7, micros: 1_500_000 });
    expect(l.judge.calls).toBeGreaterThan(0);
  });
  it("rejects invalid values", () => {
    expect(() => parseBudgetLimits({ DAILY_CALLS_JUDGE: "-1" })).toThrow();
  });
});
