import type { FixtureMap } from "./fixtures.js";
import { replayKey } from "./replay-key.js";
import type { LlmProvider } from "./types.js";

export interface RecorderOptions {
  fixtures: FixtureMap;
  now: () => Date;
  force?: boolean;
}

export function createRecorder(inner: LlmProvider, options: RecorderOptions): LlmProvider {
  return {
    name: inner.name,
    async complete(req, signal) {
      const key = await replayKey({
        feature: req.feature,
        promptVersion: req.promptVersion,
        input: req.replay.input,
        step: req.replay.step,
      });
      const existing = options.fixtures[key];
      if (existing && !options.force) {
        return {
          text: existing.text,
          usage: existing.usage,
          model: existing.model,
          provider: "replay",
          latencyMs: 0,
        };
      }
      const res = await inner.complete(req, signal);
      options.fixtures[key] = {
        feature: req.feature,
        input: req.replay.input,
        step: req.replay.step,
        text: res.text,
        usage: res.usage,
        model: res.model,
        provider: res.provider,
        promptVersion: req.promptVersion,
        recordedAt: options.now().toISOString(),
      };
      return res;
    },
  };
}

export function serializeFixtures(map: FixtureMap): string {
  const sorted = Object.fromEntries(Object.entries(map).sort(([a], [b]) => a.localeCompare(b)));
  return `${JSON.stringify(sorted, null, 2)}\n`;
}
