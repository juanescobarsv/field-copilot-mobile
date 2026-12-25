import { randomUUID } from "node:crypto";
import type { Writable } from "node:stream";
import websocket from "@fastify/websocket";
import Fastify from "fastify";
import pg from "pg";
import { bundledFixtures, createProvider, type LlmProvider } from "@field/ai";
import { systemClock, type Clock, type TranscriptFixture } from "@field/shared";
import { parseBudgetLimits, type BudgetLimits } from "./budget.js";
import { registerDemoGuard, type RouteEntry } from "./demo-guard.js";
import type { Env } from "./env.js";
import { errorHandler } from "./errors.js";
import { extractRoutes } from "./extract.js";
import { syncRoutes } from "./sync.js";

export const MAX_WS_PAYLOAD_BYTES = 16 * 1024;

export const WS_IDLE_MS = 60_000;

/** Neon suspends an idle database; the first connection waits for it to wake, which can take seconds. */
export const DB_CONNECT_TIMEOUT_MS = 10_000;

export type AppOptions = {
  env: Pick<Env, "DATABASE_URL" | "LOG_LEVEL">;
  logStream?: Writable;
  clock?: Clock;
  provider?: LlmProvider;
  limits?: BudgetLimits;
  wsIdleMs?: number;
  transcriptFixtures?: readonly TranscriptFixture[];
  publicDemo?: boolean;
  trustProxy?: boolean;
  wsAllowedOrigins?: readonly string[];
};

export async function buildApp({
  env,
  logStream,
  clock = systemClock,
  provider = createProvider("replay", { fixtures: bundledFixtures }),
  limits = parseBudgetLimits({}),
  wsIdleMs = WS_IDLE_MS,
  transcriptFixtures,
  publicDemo = false,
  trustProxy = false,
  wsAllowedOrigins = [],
}: AppOptions) {
  if (publicDemo && provider.name !== "replay") {
    throw new Error("Public demo mode serves recorded replay data only.");
  }
  const app = Fastify({
    logger: { level: env.LOG_LEVEL, ...(logStream ? { stream: logStream } : {}) },
    genReqId: () => randomUUID(),
    trustProxy,
  });
  const routes: RouteEntry[] = [];
  app.addHook("onRoute", (r) => {
    for (const method of [r.method].flat()) routes.push({ method, url: r.url });
  });
  app.decorate("routes", routes);
  const pool = new pg.Pool({
    connectionString: env.DATABASE_URL,
    connectionTimeoutMillis: DB_CONNECT_TIMEOUT_MS,
  });
  pool.on("error", (err) => app.log.warn({ err }, "idle db client error"));
  if (publicDemo) {
    pool.on("connect", (client) => {
      client.query("SET default_transaction_read_only = on").catch((err: unknown) => {
        app.log.warn({ err }, "could not set read-only session");
      });
    });
    registerDemoGuard(app, () => clock.now());
  }
  app.decorate("db", pool);
  app.addHook("onClose", async () => {
    await pool.end();
  });
  app.setErrorHandler(errorHandler);
  await app.register(websocket, { options: { maxPayload: MAX_WS_PAYLOAD_BYTES } });

  app.get("/health", async (req, reply) => {
    const mode = publicDemo ? { publicDemo: true } : {};
    try {
      await pool.query("SELECT 1");
      return { ok: true, db: "ok", ...mode };
    } catch (err) {
      req.log.warn({ err }, "health check: db down");
      return reply.status(503).send({ ok: false, db: "down", ...mode });
    }
  });
  await app.register(syncRoutes, { clock });
  await app.register(extractRoutes, {
    clock,
    provider,
    limits,
    wsIdleMs,
    wsAllowedOrigins,
    publicDemo,
    ...(transcriptFixtures ? { fixtures: transcriptFixtures } : {}),
  });
  return app;
}

declare module "fastify" {
  interface FastifyInstance {
    db: pg.Pool;
    routes: RouteEntry[];
  }
}
