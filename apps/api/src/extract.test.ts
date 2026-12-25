import http from "node:http";
import { Writable } from "node:stream";
import type { LlmProvider } from "@field/ai";
import { createFakeProvider } from "@field/ai/testing";
import { fixedClock, ServerFrame, type TranscriptFixture } from "@field/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp, MAX_WS_PAYLOAD_BYTES } from "./app.js";
import { parseBudgetLimits } from "./budget.js";
import { migrate } from "./db/migrate.js";
import { MAX_LIVE_CALLS_PER_CONNECTION, MAX_STREAM_BODY_BYTES } from "./extract.js";
import { createTestDb, type TestDb } from "./test-db.js";

const T = 20_000;
const START = 1_700_000_000_000;
const SEGMENTS = [
  "Replace the filter on pump four.",
  "It is in progress.",
  "Gasket was cracked.",
  "All done now.",
];
const PUMP_FIXTURE: TranscriptFixture = {
  id: "pump-filter",
  title: "Pump filter",
  label: "Transcript fixture",
  segments: SEGMENTS.map((text, i) => ({ atMs: i * 100, text, final: true })),
};

const title = { value: "Replace filter", confidence: 0.9, evidence: "Replace the filter" };
const inProgress = { value: "in_progress", confidence: 0.8, evidence: "in progress" };
const notes = { value: "Cracked gasket", confidence: 0.7, evidence: "Gasket was cracked" };
const done = { value: "done", confidence: 0.9, evidence: "All done" };
const reply = (fields: Record<string, unknown>) => JSON.stringify({ fields });
const script = () => [
  reply({ title }),
  reply({ title, status: inProgress }),
  reply({ title, status: inProgress, notes }),
  reply({ title, status: done, notes }),
];

function limits(calls: number) {
  return { ...parseBudgetLimits({}), extract: { calls, micros: 1_000_000_000 } };
}

function hangingProvider(name: LlmProvider["name"]) {
  const signals: AbortSignal[] = [];
  const provider: LlmProvider = {
    name,
    complete(_req, signal) {
      if (signal) signals.push(signal);
      return new Promise((_res, rej) => {
        signal?.addEventListener("abort", () => rej(new Error("aborted")));
      });
    },
  };
  return { provider, signals };
}

async function until(cond: () => boolean | Promise<boolean>, ms = 5_000) {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe("extraction streaming routes (real Postgres, real sockets)", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDb();
    await migrate(db.pool);
  }, T);
  afterAll(async () => {
    await db.drop();
  }, T);

  beforeEach(async () => {
    await db.pool.query("TRUNCATE daily_budget");
  });

  async function start(
    provider: LlmProvider,
    calls = 100,
    logStream?: Writable,
    wsIdleMs?: number,
  ) {
    const app = await buildApp({
      env: { DATABASE_URL: db.url, LOG_LEVEL: logStream ? "info" : "silent" },
      clock: fixedClock(START),
      provider,
      limits: limits(calls),
      transcriptFixtures: [PUMP_FIXTURE],
      ...(wsIdleMs ? { wsIdleMs } : {}),
      ...(logStream ? { logStream } : {}),
    });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const addr = app.server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    return { app, port };
  }

  /**
   * Finals that wait behind a running extraction are merged into one provider call. A test that
   * needs one call per final sets `lockstep`: the next frame goes out only after the previous final
   * was answered. Each final must then change exactly one field.
   */
  function wsSession(
    port: number,
    sendFrames: { type: string; text?: string }[],
    { lockstep = false } = {},
  ): Promise<ServerFrame[]> {
    return new Promise((resolve, reject) => {
      const frames: ServerFrame[] = [];
      const queue = [...sendFrames];
      const sendNext = () => {
        for (let f = queue.shift(); f; f = queue.shift()) {
          ws.send(JSON.stringify(f));
          if (lockstep && f.type === "final") return;
        }
      };
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/extract`);
      ws.onopen = sendNext;
      ws.onmessage = (ev) => {
        const frame = ServerFrame.parse(JSON.parse(String(ev.data)));
        frames.push(frame);
        if (frame.type === "done" || frame.type === "error") {
          ws.close();
          resolve(frames);
        } else if (lockstep) {
          sendNext();
        }
      };
      ws.onerror = () => reject(new Error("ws error"));
    });
  }

  const fixtureFrames = [
    { type: "start" },
    ...SEGMENTS.map((text) => ({ type: "final", text })),
    { type: "end" },
  ];

  async function ndjson(port: number): Promise<ServerFrame[]> {
    const res = await fetch(`http://127.0.0.1:${port}/api/extract/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fixture: "pump-filter" }),
    });
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    const text = await res.text();
    return text
      .split("\n")
      .filter(Boolean)
      .map((l) => ServerFrame.parse(JSON.parse(l)));
  }

  it(
    "ws: a field frame precedes done and done.latencyMs is a number; ndjson yields the same frame types",
    async () => {
      const a = await start(createFakeProvider(script()));
      const b = await start(createFakeProvider(script()));
      try {
        const wsFrames = await wsSession(a.port, fixtureFrames, { lockstep: true });
        const httpFrames = await ndjson(b.port);
        const firstField = wsFrames.findIndex((f) => f.type === "field");
        const doneAt = wsFrames.findIndex((f) => f.type === "done");
        expect(firstField).toBeGreaterThanOrEqual(0);
        expect(doneAt).toBeGreaterThan(firstField);
        const d = wsFrames[doneAt];
        expect(d?.type === "done" && typeof d.latencyMs).toBe("number");
        expect(httpFrames.map((f) => f.type)).toEqual(wsFrames.map((f) => f.type));
        expect(httpFrames.map((f) => f.type)).toContain("field");
      } finally {
        await a.app.close();
        await b.app.close();
      }
    },
    T,
  );

  it(
    "ws: refuses a page from another site before any provider call, and serves local origins",
    async () => {
      const live: LlmProvider = { ...createFakeProvider(script()), name: "api" };
      const { app, port } = await start(live);
      const status = (headers: Record<string, string>) =>
        new Promise<number | undefined>((resolve, reject) => {
          const req = http.get({
            host: "127.0.0.1",
            port,
            path: "/ws/extract",
            headers: {
              connection: "Upgrade",
              upgrade: "websocket",
              "sec-websocket-version": "13",
              "sec-websocket-key": Buffer.alloc(16).toString("base64"),
              ...headers,
            },
          });
          req.on("response", (res) => {
            res.resume();
            resolve(res.statusCode);
          });
          req.on("upgrade", (res, socket) => {
            socket.destroy();
            resolve(res.statusCode);
          });
          req.on("error", reject);
        });
      try {
        expect(await status({ origin: "https://other.example" })).toBe(403);
        expect(await status({ origin: "null" })).toBe(403);
        // A name that resolves here is not proof of a local page.
        expect(await status({ origin: "http://a.example:81", host: "a.example:81" })).toBe(403);
        expect(await status({})).toBe(101);
        expect(await status({ origin: "http://localhost:8081" })).toBe(101);
        expect(await status({ origin: `http://127.0.0.1:${port}` })).toBe(101);
        expect(await status({ origin: "http://10.0.0.5:8081", host: `10.0.0.5:${port}` })).toBe(
          101,
        );
        expect(await status({ origin: "http://10.0.0.6:8081", host: `10.0.0.5:${port}` })).toBe(
          403,
        );
      } finally {
        await app.close();
      }
    },
    T,
  );

  it(
    "ndjson: unknown fixture is a 404 and a malformed body a 400",
    async () => {
      const { app, port } = await start(createFakeProvider([]));
      try {
        const post = (body: unknown) =>
          fetch(`http://127.0.0.1:${port}/api/extract/stream`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          });
        expect((await post({ fixture: "nope" })).status).toBe(404);
        expect((await post({ fixture: 3 })).status).toBe(400);
        expect((await post({ fixture: "constructor" })).status).toBe(404);
      } finally {
        await app.close();
      }
    },
    T,
  );

  it(
    "closing the socket mid-session aborts the provider call and still counts the call",
    async () => {
      const { provider, signals } = hangingProvider("api");
      const { app, port } = await start(provider, 1);
      try {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/extract`);
        await new Promise<void>((r) => (ws.onopen = () => r()));
        ws.send(JSON.stringify({ type: "final", text: "Replace the filter on pump four." }));
        await until(() => signals.length === 1);
        const reserved = await db.pool.query("SELECT calls FROM daily_budget WHERE calls > 0");
        expect(reserved.rowCount).toBeGreaterThan(0);
        expect(signals[0]?.aborted).toBe(false);
        ws.close();
        await until(() => signals[0]?.aborted === true);
        await new Promise((r) => setTimeout(r, 200));
        const { rows } = await db.pool.query<{ calls: number }>(
          "SELECT sum(calls)::int AS calls FROM daily_budget",
        );
        expect(rows[0]?.calls).toBe(1);
        const next = await wsSession(port, [{ type: "final", text: "Replace the filter." }]);
        expect(next.at(-1)).toMatchObject({ type: "error", code: "budget_exhausted" });
      } finally {
        await app.close();
      }
    },
    T,
  );

  it(
    "budget exhaustion yields a budget_exhausted error frame on ws and ndjson",
    async () => {
      const live: LlmProvider = { ...createFakeProvider(script()), name: "api" };
      const { app, port } = await start(live, 0);
      try {
        const wsFrames = await wsSession(port, fixtureFrames);
        expect(wsFrames.at(-1)).toMatchObject({ type: "error", code: "budget_exhausted" });
        const httpFrames = await ndjson(port);
        expect(httpFrames.some((f) => f.type === "error" && f.code === "budget_exhausted")).toBe(
          true,
        );
        expect(httpFrames.some((f) => f.type === "done")).toBe(false);
      } finally {
        await app.close();
      }
    },
    T,
  );

  it(
    "a live provider passes the budget guard and one connection is capped",
    async () => {
      const many = Array.from({ length: MAX_LIVE_CALLS_PER_CONNECTION + 2 }, (_, i) =>
        reply({ title: { ...title, value: `Replace filter ${i}` } }),
      );
      const live: LlmProvider = { ...createFakeProvider(many), name: "api" };
      const { app, port } = await start(live, 1000);
      try {
        const segs = Array.from({ length: MAX_LIVE_CALLS_PER_CONNECTION + 1 }, (_, i) => ({
          type: "final",
          text: `Replace the filter on pump ${i}.`,
        }));
        const frames = await wsSession(port, [{ type: "start" }, ...segs, { type: "end" }], {
          lockstep: true,
        });
        expect(frames.at(-1)).toMatchObject({ type: "error", code: "budget_exhausted" });
        expect(frames.filter((f) => f.type === "field")).toHaveLength(
          MAX_LIVE_CALLS_PER_CONNECTION,
        );
        const { rows } = await db.pool.query<{ calls: number }>(
          "SELECT sum(calls)::int AS calls FROM daily_budget",
        );
        expect(rows[0]?.calls).toBe(MAX_LIVE_CALLS_PER_CONNECTION);
        const second = await wsSession(port, [
          { type: "final", text: "Replace the filter on pump nine." },
          { type: "end" },
        ]);
        expect(second.some((f) => f.type === "field")).toBe(true);
      } finally {
        await app.close();
      }
    },
    T,
  );

  it(
    "ws frames above the payload cap close the socket",
    async () => {
      const { app, port } = await start(createFakeProvider([]));
      try {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/extract`);
        await new Promise<void>((r) => (ws.onopen = () => r()));
        const closed = new Promise<number>((r) => (ws.onclose = (e) => r(e.code)));
        ws.send("x".repeat(MAX_WS_PAYLOAD_BYTES + 1));
        expect(await closed).toBe(1009);
        const ok = await wsSession(port, [{ type: "bogus" }]);
        expect(ok.at(-1)).toMatchObject({ type: "error", code: "invalid_frame" });
      } finally {
        await app.close();
      }
    },
    T,
  );

  it(
    "repeated ws connect, one final, close cannot dodge the calls cap",
    async () => {
      const { provider, signals } = hangingProvider("api");
      const { app, port } = await start(provider, 3);
      try {
        for (let i = 1; i <= 3; i++) {
          const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/extract`);
          await new Promise<void>((r) => (ws.onopen = () => r()));
          ws.send(JSON.stringify({ type: "final", text: "Replace the filter." }));
          await until(() => signals.length === i);
          ws.close();
          await until(() => signals[i - 1]?.aborted === true);
          await new Promise((r) => setTimeout(r, 100));
        }
        const fourth = await wsSession(port, [{ type: "final", text: "Replace the filter." }]);
        expect(fourth.at(-1)).toMatchObject({ type: "error", code: "budget_exhausted" });
        expect(signals).toHaveLength(3);
      } finally {
        await app.close();
      }
    },
    T,
  );

  it(
    "repeated aborted POST streams cannot dodge the calls cap",
    async () => {
      const { provider, signals } = hangingProvider("api");
      const { app, port } = await start(provider, 3);
      try {
        for (let i = 1; i <= 3; i++) {
          const ctl = new AbortController();
          const pending = fetch(`http://127.0.0.1:${port}/api/extract/stream`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ fixture: "pump-filter" }),
            signal: ctl.signal,
          }).catch(() => undefined);
          await until(() => signals.length === i);
          ctl.abort();
          await pending;
          await until(() => signals[i - 1]?.aborted === true);
          await new Promise((r) => setTimeout(r, 100));
        }
        const frames = await ndjson(port);
        expect(frames.some((f) => f.type === "error" && f.code === "budget_exhausted")).toBe(true);
        expect(signals).toHaveLength(3);
      } finally {
        await app.close();
      }
    },
    T,
  );

  it(
    "rejects an oversized POST body and closes an idle socket",
    async () => {
      const { app, port } = await start(createFakeProvider([]), 100, undefined, 150);
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/extract/stream`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ fixture: "x".repeat(MAX_STREAM_BODY_BYTES + 1) }),
        });
        expect(res.status).toBe(413);
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/extract`);
        const code = await new Promise<number>((r) => (ws.onclose = (e) => r(e.code)));
        expect(code).toBe(1001);
      } finally {
        await app.close();
      }
    },
    T,
  );

  it(
    "logs a swallowed provider error without sending its detail to the client",
    async () => {
      const lines: Record<string, unknown>[] = [];
      const stream = new Writable({
        write(chunk: Buffer, _e, cb) {
          for (const l of chunk.toString().split("\n")) if (l.trim()) lines.push(JSON.parse(l));
          cb();
        },
      });
      const failing: LlmProvider = {
        name: "fake",
        complete: () => Promise.reject(new Error("secret provider detail")),
      };
      const { app, port } = await start(failing, 100, stream);
      try {
        const frames = await wsSession(port, [{ type: "final", text: "Replace the filter." }]);
        expect(frames.at(-1)).toMatchObject({ type: "error", code: "extraction_failed" });
        expect(JSON.stringify(frames)).not.toContain("secret provider detail");
        expect(lines.some((l) => l.msg === "extract.provider_error")).toBe(true);
      } finally {
        await app.close();
      }
    },
    T,
  );

  it(
    "logs extract.done with provider, calls, repairs and latency",
    async () => {
      const lines: Record<string, unknown>[] = [];
      const stream = new Writable({
        write(chunk: Buffer, _e, cb) {
          for (const l of chunk.toString().split("\n")) if (l.trim()) lines.push(JSON.parse(l));
          cb();
        },
      });
      const { app, port } = await start(createFakeProvider(script()), 100, stream);
      try {
        await ndjson(port);
        const line = lines.find((l) => l.msg === "extract.done");
        expect(line).toMatchObject({ provider: "fake", calls: 4, repairs: 0 });
        expect(typeof line?.latencyMs).toBe("number");
      } finally {
        await app.close();
      }
    },
    T,
  );
});
