import os from "node:os";
import { createProvider, providerNameSchema } from "@field/ai";
import { TRANSCRIPT_FIXTURES } from "@field/shared";
import { buildApp } from "../apps/api/src/app.js";
import { parseBudgetLimits } from "../apps/api/src/budget.js";
import { loadReplayFixtures } from "../apps/api/src/replay-fixtures.js";
import { failures, measureSession, type Sample } from "./lib/latency.js";
import { summarizeRuns } from "./lib/stats.js";

const args = process.argv.slice(2);
const flag = (name: string, fallback: string) => {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? fallback : (args[at + 1] ?? fallback);
};

const provider = providerNameSchema.parse(flag("provider", "replay"));
const runs = Number(flag("runs", "3"));
const perRun = Number(flag("n", "30"));
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required (migrated database)");

const app = await buildApp({
  env: { DATABASE_URL: databaseUrl, LOG_LEVEL: "silent" },
  provider: createProvider(provider, { fixtures: loadReplayFixtures() }),
  limits: parseBudgetLimits({ DAILY_CALLS_EXTRACT: "1000", DAILY_USD_EXTRACT: "20" }),
});
await app.listen({ port: 0, host: "127.0.0.1" });
const address = app.server.address();
if (address === null || typeof address === "string") throw new Error("no port");
const url = `ws://127.0.0.1:${address.port}/ws/extract`;

const samples: Sample[][] = [];
for (let run = 0; run < runs; run++) {
  const batch: Sample[] = [];
  for (let i = 0; i < perRun; i++) {
    const fixture = TRANSCRIPT_FIXTURES[i % TRANSCRIPT_FIXTURES.length]!;
    batch.push(await measureSession(url, fixture));
  }
  samples.push(batch);
}
await app.close();

const problems = failures(samples.flat());
const ok = (batch: Sample[]) =>
  batch.flatMap((s) => (s.endToDoneMs === null ? [] : [s.endToDoneMs]));
console.log(
  JSON.stringify(
    {
      provider,
      date: new Date().toISOString(),
      machine: `${os.cpus()[0]?.model}, ${os.cpus().length} cores, ${os.platform()} ${os.release()}, node ${process.version}`,
      runs,
      perRun,
      fixtures: TRANSCRIPT_FIXTURES.map((f) => f.id),
      sessions: samples.flat().length,
      failedSessions: problems.length,
      problems: problems.slice(0, 10),
      endToDoneMs: problems.length === 0 ? summarizeRuns(samples.map(ok)) : null,
      serverLatencyMs:
        problems.length === 0
          ? summarizeRuns(samples.map((b) => b.map((s) => s.serverLatencyMs ?? 0)))
          : null,
    },
    null,
    2,
  ),
);
process.exit(problems.length === 0 ? 0 : 1);
