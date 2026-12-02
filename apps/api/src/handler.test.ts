import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { parseEnv } from "./env.js";
import { createHandler } from "./handler.js";

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

async function serve(source: Record<string, string | undefined>): Promise<string> {
  const server = createServer(createHandler(source));
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("DEMO_MODE env", () => {
  it("defaults to false and parses true", () => {
    expect(parseEnv({ DATABASE_URL: "x" }).DEMO_MODE).toBe(false);
    expect(parseEnv({ DATABASE_URL: "x", DEMO_MODE: "true" }).DEMO_MODE).toBe(true);
  });

  it("rejects other values", () => {
    expect(() => parseEnv({ DATABASE_URL: "x", DEMO_MODE: "yes" })).toThrow(/DEMO_MODE/);
  });
});

describe("PUBLIC_DEMO env", () => {
  it("defaults to off, parses 1, rejects other values", () => {
    expect(parseEnv({ DATABASE_URL: "x" }).PUBLIC_DEMO).toBe(false);
    expect(parseEnv({ DATABASE_URL: "x", PUBLIC_DEMO: "1" }).PUBLIC_DEMO).toBe(true);
    expect(() => parseEnv({ DATABASE_URL: "x", PUBLIC_DEMO: "true" })).toThrow(/PUBLIC_DEMO/);
  });

  it("satisfies the Vercel start guard", () => {
    const base = { DATABASE_URL: "postgres://127.0.0.1:1/none", LOG_LEVEL: "silent" };
    expect(() => createHandler({ ...base, VERCEL: "1", PUBLIC_DEMO: "1" })).not.toThrow();
  });
});

describe("Vercel guard", () => {
  const base = { DATABASE_URL: "postgres://127.0.0.1:1/none", LOG_LEVEL: "silent" };

  it("refuses to start on Vercel unless DEMO_MODE is true", () => {
    expect(() => createHandler({ ...base, VERCEL: "1" })).toThrow(/DEMO_MODE/);
    expect(() => createHandler({ ...base, VERCEL: "1", DEMO_MODE: "false" })).toThrow(/DEMO_MODE/);
  });

  it("starts on Vercel with DEMO_MODE true and off Vercel without it", () => {
    expect(() => createHandler({ ...base, VERCEL: "1", DEMO_MODE: "true" })).not.toThrow();
    expect(() => createHandler(base)).not.toThrow();
  });
});

describe("serverless handler", () => {
  it("serves /health through a plain node http server", { timeout: 15_000 }, async () => {
    const url = await serve({
      DATABASE_URL: "postgres://127.0.0.1:1/none",
      LOG_LEVEL: "silent",
      DEMO_MODE: "true",
    });
    const res = await fetch(`${url}/health`);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, db: "down" });
  });

  it(
    "streams NDJSON from the replay provider even when AI_PROVIDER asks for the api",
    { timeout: 15_000 },
    async () => {
      const url = await serve({
        DATABASE_URL: "postgres://127.0.0.1:1/none",
        LOG_LEVEL: "silent",
        DEMO_MODE: "true",
        AI_PROVIDER: "api",
      });
      const res = await fetch(`${url}/api/extract/stream`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fixture: "condenser-fan" }),
      });
      expect(res.headers.get("content-type")).toContain("application/x-ndjson");
      const types = (await res.text())
        .split("\n")
        .filter(Boolean)
        .map((l) => (JSON.parse(l) as { type: string }).type);
      expect(types).toContain("field");
      expect(types).toContain("done");
    },
  );
});
