import type { IncomingMessage, ServerResponse } from "node:http";
import { createProvider, parseAiEnv } from "@field/ai";
import { buildApp } from "./app.js";
import { parseBudgetLimits } from "./budget.js";
import { parseEnv } from "./env.js";
import { loadReplayFixtures } from "./replay-fixtures.js";

export type NodeHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

export function createHandler(source: Record<string, string | undefined>): NodeHandler {
  const env = parseEnv(source);
  if (source.VERCEL && !env.DEMO_MODE && !env.PUBLIC_DEMO) {
    throw new Error("Refusing to start on Vercel: set DEMO_MODE=true (replay provider only).");
  }
  const providerName = env.DEMO_MODE || env.PUBLIC_DEMO ? "replay" : parseAiEnv(source);
  const ready = buildApp({
    env,
    publicDemo: env.PUBLIC_DEMO,
    trustProxy: Boolean(source.VERCEL),
    provider: createProvider(providerName, { fixtures: loadReplayFixtures() }),
    limits: parseBudgetLimits(source),
  }).then(async (app) => {
    await app.ready();
    return app;
  });
  return async (req, res) => {
    (await ready).server.emit("request", req, res);
  };
}
