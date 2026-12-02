import { Writable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { AppError } from "./errors.js";
import { createTestDb, type TestDb } from "./test-db.js";

function capture() {
  const lines: Record<string, unknown>[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      for (const line of chunk.toString().split("\n")) {
        if (line.trim()) lines.push(JSON.parse(line) as Record<string, unknown>);
      }
      cb();
    },
  });
  return { lines, stream };
}

describe("api", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDb();
  }, 15_000);
  afterAll(async () => {
    await db.drop();
  }, 15_000);

  it("GET /health reports db ok when the database is up", async () => {
    const app = await buildApp({ env: { DATABASE_URL: db.url, LOG_LEVEL: "silent" } });
    const res = await app.inject({ url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, db: "ok" });
    await app.close();
  }, 15_000);

  it("GET /health returns 503 when DATABASE_URL is unreachable", async () => {
    const dead = new URL(db.url);
    dead.port = "1";
    const app = await buildApp({ env: { DATABASE_URL: dead.toString(), LOG_LEVEL: "silent" } });
    const res = await app.inject({ url: "/health" });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ ok: false, db: "down" });
    await app.close();
  }, 15_000);

  it("every log line of one request shares one reqId, distinct per request", async () => {
    const { lines, stream } = capture();
    const app = await buildApp({
      env: { DATABASE_URL: db.url, LOG_LEVEL: "info" },
      logStream: stream,
    });
    await app.inject({ url: "/health" });
    await app.inject({ url: "/missing" });
    await app.close();
    const byReq = new Map<string, number>();
    for (const l of lines) {
      if (typeof l.reqId === "string") byReq.set(l.reqId, (byReq.get(l.reqId) ?? 0) + 1);
    }
    expect(byReq.size).toBe(2);
    for (const count of byReq.values()) expect(count).toBeGreaterThanOrEqual(2);
    const unattributed = lines.filter((l) => l.req !== undefined || l.res !== undefined);
    expect(unattributed.length).toBeGreaterThan(0);
    expect(unattributed.every((l) => typeof l.reqId === "string")).toBe(true);
  }, 15_000);

  it("maps AppError and unknown errors to typed bodies", async () => {
    const app = await buildApp({ env: { DATABASE_URL: db.url, LOG_LEVEL: "silent" } });
    app.get("/teapot", async () => {
      throw new AppError(418, "teapot", "short and stout");
    });
    app.get("/boom", async () => {
      throw new Error("secret internals");
    });
    const teapot = await app.inject({ url: "/teapot" });
    expect(teapot.statusCode).toBe(418);
    expect(teapot.json()).toMatchObject({ error: { code: "teapot", message: "short and stout" } });
    const boom = await app.inject({ url: "/boom" });
    expect(boom.statusCode).toBe(500);
    expect(boom.json()).toMatchObject({ error: { code: "internal_error" } });
    expect(boom.body).not.toContain("secret internals");
    await app.close();
  }, 15_000);
});
