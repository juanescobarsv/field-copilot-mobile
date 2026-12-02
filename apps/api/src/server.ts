import { createProvider, parseAiEnv } from "@field/ai";
import { buildApp } from "./app.js";
import { parseBudgetLimits } from "./budget.js";
import { parseEnv } from "./env.js";
import { loadReplayFixtures } from "./replay-fixtures.js";

const env = parseEnv(process.env);
const app = await buildApp({
  env,
  publicDemo: env.PUBLIC_DEMO,
  provider: createProvider(env.PUBLIC_DEMO ? "replay" : parseAiEnv(process.env), {
    fixtures: loadReplayFixtures(),
  }),
  limits: parseBudgetLimits(process.env),
});
await app.listen({ port: env.API_PORT, host: "0.0.0.0" });
