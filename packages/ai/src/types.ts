import { z } from "zod";

export const PROVIDER_NAMES = ["replay", "claude-cli", "api"] as const;
export const providerNameSchema = z.enum(PROVIDER_NAMES);
export type ProviderName = z.infer<typeof providerNameSchema>;
export type ProviderKind = ProviderName | "fake";

export const aiEnvSchema = z.object({
  AI_PROVIDER: providerNameSchema.default("replay"),
});

export type Feature = "extract" | "judge";
export type ModelTier = "fast" | "smart";

export interface LlmMessage {
  role: "user" | "assistant";
  content: string;
}

export interface LlmRequest {
  feature: Feature;
  tier: ModelTier;
  promptVersion: string;
  system: string;
  messages: LlmMessage[];
  maxOutputTokens: number;
  replay: { input: string; step: number };
  requestId: string;
}

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
}

export interface LlmResponse {
  text: string;
  usage: LlmUsage;
  model: string;
  provider: ProviderKind;
  latencyMs: number;
}

export interface LlmProvider {
  readonly name: ProviderKind;
  complete(req: LlmRequest, signal?: AbortSignal): Promise<LlmResponse>;
}
