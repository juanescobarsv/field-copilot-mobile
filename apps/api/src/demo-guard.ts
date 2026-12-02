import type { FastifyInstance, FastifyRequest } from "fastify";

export const DEMO_DENIED_BODY = { error: "demo_read_only" } as const;
export const DEMO_REPLAY_MESSAGE =
  "This public demo replays recorded examples only. Pick one of the bundled sample transcripts.";

type ReadRoute = { limitPerMinute: number };

/** The only routes reachable in public demo mode. Everything else is denied. */
export const DEMO_READ_ROUTES: Readonly<Record<string, ReadRoute>> = {
  "GET /health": { limitPerMinute: 120 },
  "GET /api/sync": { limitPerMinute: 60 },
  "GET /api/conflicts": { limitPerMinute: 60 },
  // Replays a recorded extraction for a bundled fixture id. No model call, no writes.
  "POST /api/extract/stream": { limitPerMinute: 10 },
};

const WINDOW_MS = 60_000;
const MAX_TRACKED_KEYS = 10_000;

export type RouteEntry = { method: string; url: string };

export function routeKey(method: string, url: string | undefined): string {
  return `${method === "HEAD" ? "GET" : method} ${url ?? "<unmatched>"}`;
}

export function createRateLimiter(now: () => number) {
  const hits = new Map<string, { windowStart: number; count: number }>();
  return function take(key: string, limit: number): number | null {
    const t = now();
    let entry = hits.get(key);
    if (!entry || t - entry.windowStart >= WINDOW_MS) {
      if (hits.size >= MAX_TRACKED_KEYS) {
        for (const [k, v] of hits) if (t - v.windowStart >= WINDOW_MS) hits.delete(k);
        const oldest = hits.keys().next();
        if (hits.size >= MAX_TRACKED_KEYS && !oldest.done) hits.delete(oldest.value);
      }
      entry = { windowStart: t, count: 0 };
      hits.set(key, entry);
    }
    entry.count++;
    return entry.count > limit ? Math.ceil((entry.windowStart + WINDOW_MS - t) / 1000) : null;
  };
}

/**
 * Deny by default: a route is served in demo mode only if it is in DEMO_READ_ROUTES.
 * Runs in onRequest, before body parsing, so a refused write never reads its payload.
 */
export function registerDemoGuard(app: FastifyInstance, now: () => number): void {
  const take = createRateLimiter(now);
  app.addHook("onRequest", async (req: FastifyRequest, reply) => {
    const key = routeKey(req.method, req.routeOptions.url);
    const route = DEMO_READ_ROUTES[key];
    if (!route || !Object.hasOwn(DEMO_READ_ROUTES, key)) {
      return reply.status(403).send(DEMO_DENIED_BODY);
    }
    const retryAfter = take(`${key}|${req.ip}`, route.limitPerMinute);
    if (retryAfter !== null) {
      return reply
        .status(429)
        .header("retry-after", String(retryAfter))
        .send({ error: "rate_limited" });
    }
  });
}
