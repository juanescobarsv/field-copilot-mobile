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
  it("serves deep links: clean URLs and a page for /records/:id", () => {
    const config = JSON.parse(readFileSync(path.join(root, "vercel.json"), "utf8")) as {
      cleanUrls?: boolean;
      rewrites: { source: string; destination: string }[];
    };
    expect(config.cleanUrls).toBe(true);
    expect(config.rewrites).toContainEqual({
      source: "/records/:id",
      destination: "/record-detail",
    });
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
