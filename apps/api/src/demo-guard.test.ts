import http from "node:http";
import https from "node:https";
import net from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp } from "./app.js";
import { DEMO_READ_ROUTES, DEMO_REPLAY_MESSAGE, routeKey } from "./demo-guard.js";
import { migrate } from "./db/migrate.js";
import { createHandler } from "./handler.js";
import { loadReplayFixtures } from "./replay-fixtures.js";
import { createTestDb, type TestDb } from "./test-db.js";
import { createProvider } from "@field/ai";
import { fixedClock } from "@field/shared";

const DENIED = { error: "demo_read_only" };
const json = { "content-type": "application/json" };

describe("public demo guard", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDb();
  }, 15_000);
  afterAll(async () => {
    await db.drop();
  }, 15_000);
  afterEach(() => vi.restoreAllMocks());

  const env = () => ({ DATABASE_URL: db.url, LOG_LEVEL: "silent" as const });
  const replay = () => createProvider("replay", { fixtures: loadReplayFixtures() });
  const demoApp = (clock = fixedClock(1_000)) =>
    buildApp({ env: env(), publicDemo: true, provider: replay(), clock });

  it("denies every registered route that is not on the read allowlist, and serves the allowlisted ones", async () => {
    const app = await demoApp();
    const denied: string[] = [];
    const served: string[] = [];
    for (const { method, url } of app.routes) {
      if (method === "HEAD") continue;
      const key = routeKey(method, url);
      const res = await app.inject({
        method: method as "GET",
        url,
        headers: json,
        payload: method === "POST" ? "{}" : undefined,
      });
      if (key in DEMO_READ_ROUTES) {
        served.push(key);
        expect(res.statusCode, key).not.toBe(403);
      } else {
        denied.push(key);
        expect(res.statusCode, key).toBe(403);
        expect(res.json(), key).toEqual(DENIED);
      }
    }
    expect(denied).toContain("POST /api/sync");
    expect(denied).toContain("GET /ws/extract");
    expect(served.sort()).toEqual(Object.keys(DEMO_READ_ROUTES).sort());
    await app.close();
  }, 15_000);

  it("denies unmatched routes and non-read methods on read paths", async () => {
    const app = await demoApp();
    for (const [method, url] of [
      ["GET", "/nope"],
      ["DELETE", "/api/sync"],
      ["PUT", "/api/sync"],
      ["POST", "/api/conflicts"],
    ] as const) {
      const res = await app.inject({
        method,
        url,
        headers: json,
        payload: method === "GET" ? undefined : "{}",
      });
      expect(res.statusCode, `${method} ${url}`).toBe(403);
      expect(res.json()).toEqual(DENIED);
    }
    await app.close();
  }, 15_000);

  it("refuses a sync push before any database or body handling", async () => {
    const app = await demoApp();
    const connect = vi.spyOn(app.db, "connect");
    const query = vi.spyOn(app.db, "query");
    const res = await app.inject({
      method: "POST",
      url: "/api/sync",
      headers: json,
      payload: JSON.stringify({ mutations: [] }),
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual(DENIED);
    expect(connect).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
    await app.close();
  }, 15_000);

  it("mode off keeps the full behaviour", async () => {
    const app = await buildApp({ env: env(), provider: replay() });
    expect(app.routes.map((r) => routeKey(r.method, r.url))).toContain("POST /api/sync");
    const sync = await app.inject({
      method: "POST",
      url: "/api/sync",
      headers: json,
      payload: JSON.stringify({ mutations: [] }),
    });
    expect(sync.json()).not.toEqual(DENIED);
    expect((await app.inject({ url: "/health" })).json()).toEqual({ ok: true, db: "ok" });
    expect((await app.inject({ url: "/nope" })).statusCode).toBe(404);
    await app.close();
  }, 15_000);

  it("refuses to start in demo mode with a live provider", async () => {
    const fake = { name: "claude-cli", complete: vi.fn() };
    await expect(
      buildApp({ env: env(), publicDemo: true, provider: fake as never }),
    ).rejects.toThrow(/replay/);
  });

  it("makes the demo connection read-only at the session level", async () => {
    const app = await demoApp();
    await app.ready();
    await expect(app.db.query("CREATE TABLE demo_write_probe (x int)")).rejects.toThrow(
      /read-only/,
    );
    await expect(app.db.query("SELECT 1")).resolves.toBeDefined();
    await app.close();
  }, 15_000);

  it("replays a bundled fixture and answers an unknown one with a friendly message", async () => {
    const app = await demoApp();
    const ok = await app.inject({
      method: "POST",
      url: "/api/extract/stream",
      headers: json,
      payload: JSON.stringify({ fixture: "condenser-fan" }),
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toContain('"type":"done"');
    const miss = await app.inject({
      method: "POST",
      url: "/api/extract/stream",
      headers: json,
      payload: JSON.stringify({ fixture: "something-new" }),
    });
    expect(miss.statusCode).toBe(404);
    expect(miss.json().error).toMatchObject({
      code: "demo_replay_only",
      message: DEMO_REPLAY_MESSAGE,
    });
    await app.close();
  }, 15_000);

  it("caps the request body on the one route that reads one", async () => {
    const app = await demoApp();
    const res = await app.inject({
      method: "POST",
      url: "/api/extract/stream",
      headers: json,
      payload: JSON.stringify({ fixture: "x".repeat(5000) }),
    });
    expect(res.statusCode).toBe(413);
    await app.close();
  }, 15_000);

  it("denies before the body is parsed", async () => {
    const app = await demoApp();
    const res = await app.inject({ method: "POST", url: "/api/sync", headers: json, payload: "{" });
    expect(res.statusCode).toBe(403);
    await app.close();
  }, 15_000);

  it("rate limits per IP and resets after the window", async () => {
    const clock = fixedClock(1_000);
    const app = await demoApp(clock);
    const post = (ip: string) =>
      app.inject({
        method: "POST",
        url: "/api/extract/stream",
        remoteAddress: ip,
        headers: json,
        payload: JSON.stringify({ fixture: "nope" }),
      });
    const limit = DEMO_READ_ROUTES["POST /api/extract/stream"]?.limitPerMinute ?? 0;
    for (let i = 0; i < limit; i++) expect((await post("10.0.0.1")).statusCode).toBe(404);
    const blocked = await post("10.0.0.1");
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toEqual({ error: "rate_limited" });
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    expect((await post("10.0.0.2")).statusCode).toBe(404);
    clock.advance(60_001);
    expect((await post("10.0.0.1")).statusCode).toBe(404);
    await app.close();
  }, 15_000);

  it("counts an IPv6 /64 as one client and an IPv4-mapped address as its IPv4 address", async () => {
    const app = await demoApp();
    const post = async (ip: string) =>
      (
        await app.inject({
          method: "POST",
          url: "/api/extract/stream",
          remoteAddress: ip,
          headers: json,
          payload: JSON.stringify({ fixture: "nope" }),
        })
      ).statusCode;
    const limit = DEMO_READ_ROUTES["POST /api/extract/stream"]?.limitPerMinute ?? 0;
    for (let i = 1; i <= limit; i++) expect(await post(`2001:db8:1:2::${i}`)).toBe(404);
    expect(await post("2001:0db8:1:2:ffff::1")).toBe(429);
    expect(await post("2001:db8:1:3::1")).toBe(404);
    for (let i = 0; i < limit; i++) expect(await post("::ffff:10.0.0.7")).toBe(404);
    expect(await post("10.0.0.7")).toBe(429);
    expect(await post("::ffff:10.0.0.8")).toBe(404);
    await app.close();
  }, 15_000);

  it("lets a shared cache answer the public reads, and nothing else", async () => {
    await migrate(db.pool);
    const app = await demoApp();
    for (const url of ["/api/sync?cursor=0", "/api/conflicts"]) {
      const res = await app.inject({ url });
      expect(res.statusCode).toBe(200);
      expect(res.headers["cache-control"], url).toBe("public, max-age=0, s-maxage=60");
    }
    expect((await app.inject({ url: "/health" })).headers["cache-control"]).toBeUndefined();
    const bad = await app.inject({ url: "/api/sync?cursor=x" });
    expect(bad.statusCode).toBe(400);
    expect(bad.headers["cache-control"]).toBeUndefined();
    await app.close();
    const full = await buildApp({ env: env(), provider: replay() });
    expect((await full.inject({ url: "/api/sync" })).headers["cache-control"]).toBeUndefined();
    await full.close();
  }, 15_000);

  it("answers 400 to an unstorable work order id", async () => {
    const app = await demoApp();
    expect((await app.inject({ url: "/api/conflicts?workOrderId=%00" })).statusCode).toBe(400);
    await app.close();
  }, 15_000);

  it("leaks no connection string, stack or env name in errors or /health", async () => {
    const dead = new URL(db.url);
    dead.port = "1";
    const app = await buildApp({
      env: { DATABASE_URL: dead.toString(), LOG_LEVEL: "silent" },
      publicDemo: true,
      provider: replay(),
    });
    const bodies = [
      (await app.inject({ url: "/api/sync" })).body,
      (await app.inject({ url: "/api/conflicts" })).body,
      (await app.inject({ url: "/health" })).body,
      (await app.inject({ method: "POST", url: "/api/sync", headers: json, payload: "{" })).body,
    ];
    for (const body of bodies) {
      expect(body).not.toMatch(
        /postgres|DATABASE_URL|ECONNREFUSED|\n\s+at |127\.0\.0\.1|field_t01a/i,
      );
    }
    expect(JSON.parse(bodies[2] ?? "")).toEqual({ ok: false, db: "down", publicDemo: true });
    expect((await app.inject({ url: "/api/sync" })).statusCode).toBe(500);
    await app.close();
  }, 15_000);

  it("reports only ok, db and publicDemo on /health", async () => {
    const app = await demoApp();
    expect((await app.inject({ url: "/health" })).json()).toEqual({
      ok: true,
      db: "ok",
      publicDemo: true,
    });
    await app.close();
  }, 15_000);
});

describe("public demo makes no external calls", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDb();
  }, 15_000);
  afterAll(async () => {
    await db.drop();
  }, 15_000);
  afterEach(() => vi.restoreAllMocks());

  it("never reaches a provider, Anthropic, GitHub or any non-local host, even with live provider env set", async () => {
    const external: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      external.push(`fetch ${String(input)}`);
      throw new Error("blocked");
    });
    const httpSpy = vi.spyOn(http, "request").mockImplementation(((...a: unknown[]) => {
      external.push(`http ${String(a[0])}`);
      throw new Error("blocked");
    }) as never);
    const httpsSpy = vi.spyOn(https, "request").mockImplementation(((...a: unknown[]) => {
      external.push(`https ${String(a[0])}`);
      throw new Error("blocked");
    }) as never);
    const realConnect = net.Socket.prototype.connect;
    vi.spyOn(net.Socket.prototype, "connect").mockImplementation(function (
      this: net.Socket,
      ...args: unknown[]
    ) {
      const first = args[0] as { host?: string } | number | string;
      const host = typeof first === "object" ? first.host : undefined;
      if (host && !["127.0.0.1", "localhost", "::1"].includes(host)) external.push(`net ${host}`);
      return (realConnect as (...a: unknown[]) => net.Socket).apply(this, args);
    } as never);

    const liveKey = ["sk", "ant", "x".repeat(12)].join("-");
    const handler = createHandler({
      DATABASE_URL: db.url,
      LOG_LEVEL: "silent",
      PUBLIC_DEMO: "1",
      AI_PROVIDER: "api",
      ANTHROPIC_API_KEY_DEMO: liveKey,
    });
    const server = http.createServer(handler);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as net.AddressInfo;
    const base = `http://127.0.0.1:${port}`;
    fetchSpy.mockRestore();
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (!String(input).startsWith(base)) {
        external.push(`fetch ${String(input)}`);
        throw new Error("blocked");
      }
      return realFetch(input, init);
    });
    httpSpy.mockRestore();
    httpsSpy.mockRestore();

    const stream = await fetch(`${base}/api/extract/stream`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ fixture: "backflow-preventer" }),
    });
    expect(stream.status).toBe(200);
    expect(await stream.text()).toContain('"type":"done"');
    const ws = await fetch(`${base}/ws/extract`);
    expect(ws.status).toBe(403);
    expect(
      (await fetch(`${base}/api/sync`, { method: "POST", headers: json, body: "{}" })).status,
    ).toBe(403);
    server.close();
    expect(external).toEqual([]);
  }, 30_000);

  it("the spy itself catches a call to an external host", async () => {
    const external: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      external.push(String(input));
      throw new Error("blocked");
    });
    await fetch("https://api.anthropic.com/v1/messages").catch(() => undefined);
    expect(external).toEqual(["https://api.anthropic.com/v1/messages"]);
  });
});
