import { describe, expect, it } from "vitest";
import { compareHlc, tickHlc } from "./hlc.js";

describe("hlc", () => {
  const base = { wall: 100, counter: 0, node: "a" };

  it("advances the wall clock and resets the counter", () => {
    expect(tickHlc(base, 200)).toEqual({ wall: 200, counter: 0, node: "a" });
  });

  it("bumps the counter when the clock does not advance", () => {
    expect(tickHlc(base, 50)).toEqual({ wall: 100, counter: 1, node: "a" });
  });

  it("orders by wall, counter, then node", () => {
    expect(compareHlc(base, { ...base, wall: 101 })).toBe(-1);
    expect(compareHlc({ ...base, counter: 2 }, base)).toBe(1);
    expect(compareHlc(base, { ...base, node: "b" })).toBe(-1);
    expect(compareHlc(base, base)).toBe(0);
  });
});
