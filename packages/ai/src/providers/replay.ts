import { LlmError } from "../errors.js";
import { type FixtureMap, bundledFixtures } from "../fixtures.js";
import { replayKey } from "../replay-key.js";
import type { LlmProvider } from "../types.js";

export function createReplayProvider(fixtures: FixtureMap = bundledFixtures): LlmProvider {
  return {
    name: "replay",
    async complete(req) {
      const started = Date.now();
      const key = await replayKey({
        feature: req.feature,
        promptVersion: req.promptVersion,
        input: req.replay.input,
        step: req.replay.step,
      });
      const hit = fixtures[key];
      if (!hit) {
        throw new LlmError(
          "replay_miss",
          `No recorded response for key ${key} (${req.feature}, prompt ${req.promptVersion}, step ${req.replay.step}).`,
        );
      }
      return {
        text: hit.text,
        usage: hit.usage,
        model: hit.model,
        provider: "replay",
        latencyMs: Date.now() - started,
      };
    },
  };
}
