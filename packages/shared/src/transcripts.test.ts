import { describe, expect, it } from "vitest";
import {
  finalTexts,
  findTranscriptFixture,
  TRANSCRIPT_FIXTURE_LABEL,
  TRANSCRIPT_FIXTURES,
} from "./transcripts.js";

describe("transcript fixtures", () => {
  it("have unique ids, the fixture label, time-ordered segments and one final", () => {
    expect(TRANSCRIPT_FIXTURES.length).toBeGreaterThan(0);
    expect(new Set(TRANSCRIPT_FIXTURES.map((f) => f.id)).size).toBe(TRANSCRIPT_FIXTURES.length);
    for (const f of TRANSCRIPT_FIXTURES) {
      expect(f.label).toBe(TRANSCRIPT_FIXTURE_LABEL);
      const times = f.segments.map((s) => s.atMs);
      expect(times).toEqual([...times].sort((a, b) => a - b));
      expect(finalTexts(f)).toHaveLength(1);
    }
  });

  it("partials are prefixes of the final text", () => {
    for (const f of TRANSCRIPT_FIXTURES) {
      const [final] = finalTexts(f);
      const partials = f.segments.filter((s) => !s.final);
      expect(partials.length).toBeGreaterThan(0);
      for (const p of partials) expect(final?.startsWith(p.text)).toBe(true);
    }
  });

  it("finds by id and not by inherited keys", () => {
    expect(findTranscriptFixture("condenser-fan")?.id).toBe("condenser-fan");
    expect(findTranscriptFixture("constructor")).toBeUndefined();
  });
});
