export type TranscriptFixture = { label: "Transcript fixture"; segments: readonly string[] };

export const TRANSCRIPT_FIXTURES = {
  "pump-filter": {
    label: "Transcript fixture",
    segments: [
      "Replace the filter on pump four.",
      "It is in progress.",
      "Gasket was cracked.",
      "All done now.",
    ],
  },
} as const satisfies Record<string, TranscriptFixture>;

export type TranscriptFixtureId = keyof typeof TRANSCRIPT_FIXTURES;

export function findTranscriptFixture(id: string): TranscriptFixture | undefined {
  return Object.hasOwn(TRANSCRIPT_FIXTURES, id)
    ? TRANSCRIPT_FIXTURES[id as TranscriptFixtureId]
    : undefined;
}
