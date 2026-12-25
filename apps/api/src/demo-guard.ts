import { isIPv6 } from "node:net";
import type { FastifyInstance, FastifyRequest } from "fastify";

export const DEMO_DENIED_BODY = { error: "demo_read_only" } as const;
export const DEMO_REPLAY_MESSAGE =
  "This public demo replays recorded examples only. Pick one of the bundled sample transcripts.";

type ReadRoute = { limitPerMinute: number; sharedCache?: boolean };

/** The only routes reachable in public demo mode. Everything else is denied. */
export const DEMO_READ_ROUTES: Readonly<Record<string, ReadRoute>> = {
  "GET /health": { limitPerMinute: 120 },
  "GET /api/sync": { limitPerMinute: 60, sharedCache: true },
  "GET /api/conflicts": { limitPerMinute: 60, sharedCache: true },
  // Replays a recorded extraction for a bundled fixture id. No model call, no writes.
  "POST /api/extract/stream": { limitPerMinute: 10 },
};

/** Demo data changes only when the owner seeds it, so the CDN may answer for a minute. */
const SHARED_CACHE = "public, max-age=0, s-maxage=60";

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
 * The part of an address that identifies one client: an IPv6 connection usually owns a whole /64,
 * so only that prefix counts. IPv4 is used as it is, also when mapped into IPv6.
 */
export function clientNetwork(ip: string): string {
  if (!isIPv6(ip) || ip.includes("%")) return ip;
  // The URL parser gives one canonical spelling: lower case, no leading zeros, "::" for the gap.
  const [head = "", tail = ""] = new URL(`http://[${ip}]`).hostname.slice(1, -1).split("::");
  const left = head.split(":").filter(Boolean);
  const right = tail.split(":").filter(Boolean);
  const groups = [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  if (groups.slice(0, 5).every((g) => g === "0") && groups[5] === "ffff") {
    const bytes = groups.slice(6).flatMap((g) => [parseInt(g, 16) >> 8, parseInt(g, 16) & 255]);
    return bytes.join(".");
  }
  return `${groups.slice(0, 4).join(":")}::/64`;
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
    const retryAfter = take(`${key}|${clientNetwork(req.ip)}`, route.limitPerMinute);
    if (retryAfter !== null) {
      return reply
        .status(429)
        .header("retry-after", String(retryAfter))
        .send({ error: "rate_limited" });
    }
  });
  app.addHook("onSend", async (req, reply) => {
    const route = DEMO_READ_ROUTES[routeKey(req.method, req.routeOptions.url)];
    if (route?.sharedCache && reply.statusCode === 200) {
      reply.header("cache-control", SHARED_CACHE);
    }
  });
}
