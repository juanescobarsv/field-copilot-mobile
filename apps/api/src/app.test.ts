import { describe, expect, it } from "vitest";
import { buildApp } from "./app.js";

describe("api", () => {
  it("answers /health", async () => {
    const app = await buildApp();
    const res = await app.inject({ url: "/health" });
    expect(res.json()).toEqual({ ok: true });
    await app.close();
  });
});
