import { describe, expect, it } from "vitest";
import { fixedClock, systemClock } from "./clock.js";

describe("clock", () => {
  it("fixedClock returns its start and moves only when advanced", () => {
    const clock = fixedClock(1000);
    expect(clock.now()).toBe(1000);
    clock.advance(250);
    expect(clock.now()).toBe(1250);
  });

  it("systemClock returns a positive integer millisecond count", () => {
    expect(Number.isInteger(systemClock.now())).toBe(true);
    expect(systemClock.now()).toBeGreaterThan(0);
  });
});
