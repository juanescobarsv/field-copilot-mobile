import { readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(__dirname, "../../..");

interface HeaderRule {
  source: string;
  headers: { key: string; value: string }[];
}

function globalHeaders(): Map<string, string> {
  const config = JSON.parse(readFileSync(path.join(root, "vercel.json"), "utf8")) as {
    headers: HeaderRule[];
  };
  const rule = config.headers.find((h) => h.source === "/(.*)");
  return new Map((rule?.headers ?? []).map((h) => [h.key.toLowerCase(), h.value]));
}

describe("vercel.json routes", () => {
  it("serves deep links with rewrites and keeps the API function reachable", () => {
    const config = JSON.parse(readFileSync(path.join(root, "vercel.json"), "utf8")) as {
      cleanUrls?: boolean;
      rewrites: { source: string; destination: string }[];
    };
    // cleanUrls turns the rewrite target /api/index.mjs into a redirect, which took the API down.
    expect(config.cleanUrls).toBeUndefined();
    for (const [source, destination] of [
      ["/health", "/api/index.mjs"],
      ["/records", "/records.html"],
      ["/sync-log", "/sync-log.html"],
      ["/records/:id", "/record-detail.html"],
    ]) {
      expect(config.rewrites).toContainEqual({ source, destination });
    }
  });
});

describe("vercel.json headers", () => {
  it("keeps cross-origin isolation", () => {
    const headers = globalHeaders();
    expect(headers.get("cross-origin-opener-policy")).toBe("same-origin");
    expect(headers.get("cross-origin-embedder-policy")).toBe("require-corp");
  });

  it("blocks sniffing and framing", () => {
    const headers = globalHeaders();
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  });
});

describe("metro.config.js", () => {
  interface Context {
    originModulePath: string;
    resolveRequest(context: Context, name: string, platform: string): unknown;
  }
  const { resolver } = jest.requireActual<{
    resolver: { resolveRequest: Context["resolveRequest"] };
  }>("../metro.config.js");
  const resolve = (originModulePath: string, name: string) =>
    resolver.resolveRequest({ originModulePath, resolveRequest: () => "default" }, name, "web");

  it("leaves out the zod language index but keeps English", () => {
    const zod = path.dirname(require.resolve("zod/package.json"));
    const external = path.join(zod, "v4/classic/external.js");
    const schemas = path.join(zod, "v4/classic/schemas.js");
    expect(readFileSync(external, "utf8")).toContain('"../locales/index.js"');
    expect(readFileSync(schemas, "utf8")).toContain('"../locales/en.js"');
    expect(resolve(external, "../locales/index.js")).toEqual({ type: "empty" });
    expect(resolve(schemas, "../locales/en.js")).toBe("default");
    expect(resolve("/app/src/a.ts", "../locales/index.js")).toBe("default");
  });
});
