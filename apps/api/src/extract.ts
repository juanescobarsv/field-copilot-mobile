import { isIP } from "node:net";
import { createExtractionSession, type LlmProvider } from "@field/ai";
import {
  finalTexts,
  findTranscriptFixture,
  TRANSCRIPT_FIXTURES,
  type ClientFrame,
  type Clock,
  type ServerFrame,
  type TranscriptFixture,
} from "@field/shared";
import type { FastifyBaseLogger, FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { createBudget, guardProvider, type BudgetLimits } from "./budget.js";
import { DEMO_REPLAY_MESSAGE } from "./demo-guard.js";
import { AppError } from "./errors.js";

export const MAX_LIVE_CALLS_PER_CONNECTION = 20;

export type ExtractRoutesOptions = {
  clock: Clock;
  provider: LlmProvider;
  limits: BudgetLimits;
  wsIdleMs: number;
  wsAllowedOrigins: readonly string[];
  fixtures?: readonly TranscriptFixture[];
  publicDemo?: boolean;
};

export const MAX_STREAM_BODY_BYTES = 1024;

const StreamBody = z.object({ fixture: z.string().min(1).max(64) });

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Browsers let any page open a WebSocket, so the server has to check where it comes from. Allowed:
 * no Origin (not a browser), a page on this machine, a page on the same IP address as the API (a
 * phone on the local network), and the listed origins. A matching host name is not enough, because
 * a site can point its own name at a local address.
 */
export function isAllowedOrigin(
  origin: string | undefined,
  host: string | undefined,
  allowed: readonly string[],
): boolean {
  if (origin === undefined || allowed.includes(origin)) return true;
  if (!URL.canParse(origin)) return false;
  const { hostname } = new URL(origin);
  if (LOOPBACK.has(hostname)) return true;
  const target = `http://${host}`;
  return (
    isIP(hostname.replace(/^\[|\]$/g, "")) !== 0 &&
    URL.canParse(target) &&
    new URL(target).hostname === hostname
  );
}

export async function extractRoutes(app: FastifyInstance, opts: ExtractRoutesOptions) {
  const budget = createBudget(app.db, opts.clock, opts.limits);

  function openSession(log: FastifyBaseLogger, send: (frame: ServerFrame) => void) {
    return createExtractionSession({
      provider: guardProvider(opts.provider, budget, { maxCalls: MAX_LIVE_CALLS_PER_CONNECTION }),
      now: () => opts.clock.now(),
      onError: (err) => log.warn({ err }, "extract.provider_error"),
      send(frame) {
        if (frame.type === "done") {
          log.info(
            {
              provider: opts.provider.name,
              calls: frame.calls,
              repairs: frame.repairs,
              latencyMs: frame.latencyMs,
            },
            "extract.done",
          );
        }
        send(frame);
      },
    });
  }

  const checkOrigin = async (req: FastifyRequest) => {
    if (!isAllowedOrigin(req.headers.origin, req.headers.host, opts.wsAllowedOrigins)) {
      throw new AppError(403, "origin_not_allowed", "This origin may not open a session.");
    }
  };

  app.get("/ws/extract", { websocket: true, onRequest: checkOrigin }, (socket, req) => {
    const session = openSession(req.log, (frame) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(frame));
    });
    const idle = () => setTimeout(() => socket.close(1001, "idle"), opts.wsIdleMs);
    let idleTimer = idle();
    socket.on("message", (data: Buffer) => {
      clearTimeout(idleTimer);
      idleTimer = idle();
      let raw: unknown;
      try {
        raw = JSON.parse(data.toString());
      } catch {
        raw = null;
      }
      void session.handle(raw);
    });
    socket.on("close", () => {
      clearTimeout(idleTimer);
      session.close();
    });
  });

  app.post("/api/extract/stream", { bodyLimit: MAX_STREAM_BODY_BYTES }, async (req, reply) => {
    const { fixture: id } = StreamBody.parse(req.body);
    const fixture = findTranscriptFixture(id, opts.fixtures ?? TRANSCRIPT_FIXTURES);
    if (!fixture) {
      throw opts.publicDemo
        ? new AppError(404, "demo_replay_only", DEMO_REPLAY_MESSAGE)
        : new AppError(404, "fixture_not_found", "Unknown transcript fixture.");
    }

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
    const session = openSession(req.log, (frame) => {
      if (!res.writableEnded) res.write(`${JSON.stringify(frame)}\n`);
    });
    res.on("close", () => session.close());
    const frames: ClientFrame[] = [
      { type: "start" },
      ...finalTexts(fixture).map((text): ClientFrame => ({ type: "final", text })),
      { type: "end" },
    ];
    for (const frame of frames) await session.handle(frame);
    res.end();
  });
}
