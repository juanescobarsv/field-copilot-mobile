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

  it("rejects a non-numeric API_PORT", () => {
    expect(() => parseEnv({ DATABASE_URL: "x", API_PORT: "abc" })).toThrow(/API_PORT/);
  });
});
