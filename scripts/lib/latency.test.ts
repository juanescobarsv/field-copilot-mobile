import { createProvider, type FixtureMap } from "@field/ai";
import { TRANSCRIPT_FIXTURES } from "@field/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../../apps/api/src/app.js";
import { loadReplayFixtures } from "../../apps/api/src/replay-fixtures.js";
import { failures, measureSession } from "./latency.js";
import { percentile, summarizeRuns } from "./stats.js";

const fixture = TRANSCRIPT_FIXTURES[0]!;
let app: Awaited<ReturnType<typeof buildApp>> | undefined;

async function serve(fixtures: FixtureMap): Promise<string> {
  app = await buildApp({
    env: { DATABASE_URL: "postgres://unused@127.0.0.1:1/unused", LOG_LEVEL: "silent" },
    provider: createProvider("replay", { fixtures }),
  });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  return `ws://127.0.0.1:${address.port}/ws/extract`;
}

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe("percentile and summarizeRuns", () => {
  it("interpolates between ranks", () => {
    expect(percentile([10, 20, 30, 40], 50)).toBe(25);
    expect(percentile([1, 2, 3, 4, 5], 95)).toBeCloseTo(4.8);
  });

  it("rejects an empty list", () => {
    expect(() => percentile([], 50)).toThrow(RangeError);
  });

  it("reports the spread of per-run percentiles", () => {
    const summary = summarizeRuns([
      [1, 2, 3],
      [10, 20, 30],
      [4, 5, 6],
    ]);
    expect(summary.runs.map((r) => r.p50)).toEqual([2, 20, 5]);
    expect(summary.p50Spread).toEqual({ min: 2, max: 20 });
    expect(summary.pooled.n).toBe(9);
  });
});

describe("measureSession", () => {
  it("measures a replayed session from end to done", { timeout: 15_000 }, async () => {
    const url = await serve(loadReplayFixtures());
    const sample = await measureSession(url, fixture);
    expect(sample.errors).toEqual([]);
    expect(sample.fieldFrames).toBeGreaterThan(0);
    expect(sample.endToDoneMs).toBeGreaterThan(0);
    expect(failures([sample])).toEqual([]);
  });

  it("flags a replay miss as a failure", { timeout: 15_000 }, async () => {
    const url = await serve({});
    const sample = await measureSession(url, fixture);
    expect(sample.errors.length).toBeGreaterThan(0);
    expect(failures([sample]).length).toBeGreaterThan(0);
  });

  it("flags a session that finishes without fields", () => {
    const quiet = { endToDoneMs: 5, serverLatencyMs: 1, fieldFrames: 0, errors: [] };
    expect(failures([quiet])).toEqual(["session 0: done without a field frame"]);
  });
});
