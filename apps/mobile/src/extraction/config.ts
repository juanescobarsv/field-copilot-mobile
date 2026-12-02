import type { ExtractionConfig } from "./connect";

export const DEFAULT_DEV_API = "http://localhost:8787";

export type ApiEnv = { apiUrl: string | undefined; platform: string; dev: boolean };

export function resolveApiBase({ apiUrl, platform, dev }: ApiEnv): string {
  const raw = apiUrl ?? (platform === "web" ? "" : dev ? DEFAULT_DEV_API : undefined);
  if (raw === undefined) throw new Error("EXPO_PUBLIC_API_URL must be set in release builds");
  if (raw === "") return raw;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("EXPO_PUBLIC_API_URL is not a valid URL");
  }
  if (url.protocol !== "https:" && !(dev && url.protocol === "http:")) {
    throw new Error("EXPO_PUBLIC_API_URL must use https outside development");
  }
  return raw.replace(/\/+$/, "");
}

export function extractionConfigFor(env: ApiEnv, fixtureId: string): ExtractionConfig {
  const base = resolveApiBase(env);
  if (env.platform === "web") {
    return { kind: "http-ndjson", url: `${base}/api/extract/stream`, fixtureId };
  }
  return { kind: "ws", url: `${base.replace(/^http/, "ws")}/ws/extract` };
}
