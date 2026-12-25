import { describe, expect, it } from "vitest";
import { parseEnv } from "./env.js";

describe("parseEnv", () => {
  it("fails naming DATABASE_URL when it is missing", () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
  });

  it("applies defaults when only DATABASE_URL is set", () => {
    const env = parseEnv({ DATABASE_URL: "postgres://localhost/x" });
    expect(env).toMatchObject({ API_PORT: 8787, LOG_LEVEL: "info" });
  });

  it("listens on loopback unless API_HOST says otherwise", () => {
    expect(parseEnv({ DATABASE_URL: "x" }).API_HOST).toBe("127.0.0.1");
    expect(parseEnv({ DATABASE_URL: "x", API_HOST: "0.0.0.0" }).API_HOST).toBe("0.0.0.0");
  });

  it("rejects a non-numeric API_PORT", () => {
    expect(() => parseEnv({ DATABASE_URL: "x", API_PORT: "abc" })).toThrow(/API_PORT/);
  });
});
