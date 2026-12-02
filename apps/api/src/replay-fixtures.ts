import { readFileSync } from "node:fs";
import type { FixtureMap } from "@field/ai";
import { z } from "zod";

export const EVAL_FIXTURES_URL = new URL(
  "../../../packages/ai/evals/fixtures/extract.json",
  import.meta.url,
);

const FixtureFile = z.record(
  z.string(),
  z.object({
    feature: z.enum(["extract", "judge"]),
    input: z.string(),
    step: z.number().int().nonnegative(),
    text: z.string(),
    usage: z.object({
      inputTokens: z.number(),
      outputTokens: z.number(),
      cacheReadTokens: z.number().optional(),
    }),
    model: z.string(),
    provider: z.string(),
    promptVersion: z.string(),
    recordedAt: z.string(),
  }),
);

export function loadReplayFixtures(url: URL = EVAL_FIXTURES_URL): FixtureMap {
  return FixtureFile.parse(JSON.parse(readFileSync(url, "utf8")));
}
