import { createExtractionSession, createProvider } from "@field/ai";
import {
  FIELD_NAMES,
  finalTexts,
  TRANSCRIPT_FIXTURES,
  type ServerFrame,
  type TranscriptFixture,
} from "@field/shared";
import { describe, expect, it } from "vitest";
import { loadReplayFixtures } from "./replay-fixtures.js";

const T = 20_000;

async function play(fixture: TranscriptFixture): Promise<ServerFrame[]> {
  const frames: ServerFrame[] = [];
  const session = createExtractionSession({
    provider: createProvider("replay", { fixtures: loadReplayFixtures() }),
    now: () => 0,
    send: (f) => frames.push(f),
  });
  await session.handle({ type: "start" });
  for (const text of finalTexts(fixture)) await session.handle({ type: "final", text });
  await session.handle({ type: "end" });
  return frames;
}

describe("demo transcript fixtures replay from the recorded eval fixtures", () => {
  it(
    "each fixture yields every field and a done frame with no live call",
    { timeout: T },
    async () => {
      expect(TRANSCRIPT_FIXTURES.length).toBeGreaterThan(0);
      for (const fixture of TRANSCRIPT_FIXTURES) {
        const frames = await play(fixture);
        const names = frames.flatMap((f) => (f.type === "field" ? [f.name] : []));
        expect(names.sort()).toEqual([...FIELD_NAMES].sort());
        expect(frames.at(-1)?.type).toBe("done");
      }
    },
  );

  it(
    "a transcript with no recording ends in an error frame, not a hang",
    { timeout: T },
    async () => {
      const unrecorded: TranscriptFixture = {
        ...(TRANSCRIPT_FIXTURES[0] as TranscriptFixture),
        segments: [{ atMs: 0, text: "Nothing was ever recorded for this sentence.", final: true }],
      };
      const frames = await play(unrecorded);
      expect(frames.some((f) => f.type === "error")).toBe(true);
      expect(frames.some((f) => f.type === "field")).toBe(false);
    },
  );
});
