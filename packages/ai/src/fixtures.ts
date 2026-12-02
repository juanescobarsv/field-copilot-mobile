import type { Feature, LlmUsage } from "./types.js";

export interface FixtureEntry {
  feature: Feature;
  input: string;
  step: number;
  text: string;
  usage: LlmUsage;
  model: string;
  provider: string;
  promptVersion: string;
  recordedAt: string;
}

export type FixtureMap = Record<string, FixtureEntry>;

export const bundledFixtures: FixtureMap = {};
