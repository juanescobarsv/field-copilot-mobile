import appJson from "../app.json";
import { extractionConfigFor, resolveApiBase } from "../src/extraction/config";

describe("resolveApiBase", () => {
  it("allows http only in development", () => {
    expect(resolveApiBase({ apiUrl: "http://10.0.0.2:8787", platform: "ios", dev: true })).toBe(
      "http://10.0.0.2:8787",
    );
    expect(() =>
      resolveApiBase({ apiUrl: "http://10.0.0.2:8787", platform: "ios", dev: false }),
    ).toThrow("https");
    expect(
      resolveApiBase({ apiUrl: "https://api.example.test/", platform: "ios", dev: false }),
    ).toBe("https://api.example.test");
  });

  it("rejects a release build with no URL on native, allows same-origin on web", () => {
    expect(() => resolveApiBase({ apiUrl: undefined, platform: "ios", dev: false })).toThrow(
      "must be set",
    );
    expect(resolveApiBase({ apiUrl: undefined, platform: "web", dev: false })).toBe("");
    expect(resolveApiBase({ apiUrl: undefined, platform: "android", dev: true })).toBe(
      "http://localhost:8787",
    );
  });

  it("rejects a malformed URL and a non-http scheme", () => {
    expect(() => resolveApiBase({ apiUrl: "not a url", platform: "ios", dev: true })).toThrow(
      "valid URL",
    );
    expect(() => resolveApiBase({ apiUrl: "ftp://x.test", platform: "ios", dev: true })).toThrow(
      "https",
    );
  });
});

describe("extractionConfigFor", () => {
  it("web uses the ndjson stream with a relative URL", () => {
    expect(
      extractionConfigFor({ apiUrl: undefined, platform: "web", dev: false }, "condenser-fan"),
    ).toEqual({
      kind: "http-ndjson",
      url: "/api/extract/stream",
      fixtureId: "condenser-fan",
    });
  });

  it("native uses wss for an https base and ws for dev http", () => {
    expect(
      extractionConfigFor({ apiUrl: "https://api.example.test", platform: "ios", dev: false }, "f"),
    ).toEqual({ kind: "ws", url: "wss://api.example.test/ws/extract" });
    expect(extractionConfigFor({ apiUrl: undefined, platform: "ios", dev: true }, "f")).toEqual({
      kind: "ws",
      url: "ws://localhost:8787/ws/extract",
    });
  });
});

describe("app.json speech recognition", () => {
  const plugins = appJson.expo.plugins as unknown[];
  const entry = plugins.find((p) => Array.isArray(p) && p[0] === "expo-speech-recognition") as
    [string, { microphonePermission: string; speechRecognitionPermission: string }] | undefined;

  it("registers the plugin with iOS microphone and speech usage strings", () => {
    expect(entry).toBeDefined();
    expect(entry?.[1].microphonePermission.length).toBeGreaterThan(20);
    expect(entry?.[1].speechRecognitionPermission.length).toBeGreaterThan(20);
  });
});
