export const TRANSCRIPT_FIXTURE_LABEL = "Transcript fixture";

export type FixtureSegment = { atMs: number; text: string; final: boolean };
export type TranscriptFixture = {
  id: string;
  title: string;
  label: typeof TRANSCRIPT_FIXTURE_LABEL;
  segments: readonly FixtureSegment[];
};

const SEGMENT_GAP_MS = 500;

function timedSegments(text: string): FixtureSegment[] {
  const words = text.split(" ");
  const partials = [Math.ceil(words.length / 3), Math.ceil((words.length * 2) / 3)].map(
    (end, i): FixtureSegment => ({
      atMs: (i + 1) * SEGMENT_GAP_MS,
      text: words.slice(0, end).join(" "),
      final: false,
    }),
  );
  return [...partials, { atMs: 3 * SEGMENT_GAP_MS, text, final: true }];
}

const DEMO_TRANSCRIPTS = [
  {
    id: "condenser-fan",
    title: "Condenser fan motor",
    text: "Replaced the condenser fan motor on rooftop unit 4. Unit is running and cooling normally. This one is done.",
  },
  {
    id: "backflow-preventer",
    title: "Backflow preventer",
    text: "Started on the leaking backflow preventer at the north parking lot. Shut off the supply, waiting on the rebuild kit to show up. Marking it in progress.",
  },
] as const;

export const TRANSCRIPT_FIXTURES: readonly TranscriptFixture[] = DEMO_TRANSCRIPTS.map((t) => ({
  id: t.id,
  title: t.title,
  label: TRANSCRIPT_FIXTURE_LABEL,
  segments: timedSegments(t.text),
}));

export function findTranscriptFixture(
  id: string,
  fixtures: readonly TranscriptFixture[] = TRANSCRIPT_FIXTURES,
): TranscriptFixture | undefined {
  return fixtures.find((f) => f.id === id);
}

export function finalTexts(fixture: TranscriptFixture): string[] {
  return fixture.segments.filter((s) => s.final).map((s) => s.text);
}
