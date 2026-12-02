import { randomUUID } from "node:crypto";
import type { Writable } from "node:stream";
import websocket from "@fastify/websocket";
import Fastify from "fastify";
import pg from "pg";
import { systemClock, type Clock } from "@field/shared";
import type { Env } from "./env.js";
import { errorHandler } from "./errors.js";
import { syncRoutes } from "./sync.js";

export type AppOptions = {
  env: Pick<Env, "DATABASE_URL" | "LOG_LEVEL">;
  logStream?: Writable;
  clock?: Clock;
};

export async function buildApp({ env, logStream, clock = systemClock }: AppOptions) {
  const app = Fastify({
    logger: { level: env.LOG_LEVEL, ...(logStream ? { stream: logStream } : {}) },
    genReqId: () => randomUUID(),
  });
  const pool = new pg.Pool({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 1500 });
  pool.on("error", (err) => app.log.warn({ err }, "idle db client error"));
  app.decorate("db", pool);
  app.addHook("onClose", async () => {
    await pool.end();
  });
  app.setErrorHandler(errorHandler);
  await app.register(websocket);

  app.get("/health", async (req, reply) => {
    try {
      await pool.query("SELECT 1");
      return { ok: true, db: "ok" };
    } catch (err) {
      req.log.warn({ err }, "health check: db down");
      return reply.status(503).send({ ok: false, db: "down" });
    }
  });
  await app.register(syncRoutes, { clock });
  return app;
}

declare module "fastify" {
  interface FastifyInstance {
    db: pg.Pool;
  }
}
