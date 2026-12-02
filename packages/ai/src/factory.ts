import type { FixtureMap } from "./fixtures.js";
import { createAnthropicApiProvider } from "./providers/anthropic-api.js";
import { createClaudeCliProvider } from "./providers/claude-cli.js";
import { createReplayProvider } from "./providers/replay.js";
import { type LlmProvider, type ProviderName, aiEnvSchema } from "./types.js";

export interface ProviderConfig {
  ci?: boolean;
  fixtures?: FixtureMap;
  claudeCliPath?: string;
  claudeCliTimeoutMs?: number;
  claudeCliEnv?: Record<string, string | undefined>;
  anthropicApiKey?: string;
}

export function parseAiEnv(env: Record<string, string | undefined>): ProviderName {
  return aiEnvSchema.parse(env).AI_PROVIDER;
}

export function createProvider(name: ProviderName, config: ProviderConfig = {}): LlmProvider {
  switch (name) {
    case "replay":
      return createReplayProvider(config.fixtures);
    case "claude-cli":
      return createClaudeCliProvider({
        ...(config.ci !== undefined ? { ci: config.ci } : {}),
        ...(config.claudeCliPath ? { binary: config.claudeCliPath } : {}),
        ...(config.claudeCliTimeoutMs ? { timeoutMs: config.claudeCliTimeoutMs } : {}),
        ...(config.claudeCliEnv ? { env: config.claudeCliEnv } : {}),
      });
    case "api":
      return createAnthropicApiProvider({
        ...(config.ci !== undefined ? { ci: config.ci } : {}),
        ...(config.anthropicApiKey ? { apiKey: config.anthropicApiKey } : {}),
      });
  }
}
