import { once } from "node:events";
import net, { type AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { createTestDb, type TestDb } from "./test-db.js";

/** Longer than the 1.5 s connect timeout that failed in production while Neon was waking. */
const WAKE_MS = 3_000;

let db: TestDb;
let proxy: net.Server;
const sockets = new Set<net.Socket>();

beforeAll(async () => {
  db = await createTestDb();
  const target = new URL(db.url);
  // Accepts at once and passes nothing on until the wake time is over, like a suspended compute.
  proxy = net.createServer((client) => {
    sockets.add(client);
    client.on("error", () => undefined);
    client.pause();
    setTimeout(() => {
      if (client.destroyed) return;
      const server = net.connect(Number(target.port || 5432), target.hostname);
      sockets.add(server);
      server.on("error", () => client.destroy());
      client.pipe(server).pipe(client);
    }, WAKE_MS);
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
}, 15_000);

afterAll(async () => {
  for (const s of sockets) s.destroy();
  proxy.close();
  await db.drop();
}, 15_000);

it("the first request waits for a suspended database to wake", async () => {
  const url = new URL(db.url);
  url.hostname = "127.0.0.1";
  url.port = String((proxy.address() as AddressInfo).port);
  const app = await buildApp({ env: { DATABASE_URL: url.toString(), LOG_LEVEL: "silent" } });
  try {
    const res = await app.inject({ url: "/health" });
    expect(res.json()).toEqual({ ok: true, db: "ok" });
    expect(res.statusCode).toBe(200);
  } finally {
    await app.close();
  }
}, 20_000);
