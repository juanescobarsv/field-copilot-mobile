import Anthropic from "@anthropic-ai/sdk";
import type {
  Message,
  MessageCreateParamsNonStreaming,
} from "@anthropic-ai/sdk/resources/messages";
import { assertLiveAllowed } from "../ci-guard.js";
import { LlmError } from "../errors.js";
import type { LlmProvider, LlmResponse, ModelTier } from "../types.js";

export interface MessagesClient {
  messages: {
    create(
      params: MessageCreateParamsNonStreaming,
      options?: { signal?: AbortSignal },
    ): PromiseLike<Message>;
  };
}

export const API_MODELS = {
  fast: "claude-haiku-5-5",
  smart: "claude-sonnet-5-5",
} as const satisfies Record<ModelTier, MessageCreateParamsNonStreaming["model"]>;

export interface AnthropicApiConfig {
  apiKey?: string;
  client?: MessagesClient;
  ci?: boolean;
}

export function toLlmResponse(message: Message, started: number): LlmResponse {
  return {
    text: message.content.map((b) => (b.type === "text" ? b.text : "")).join(""),
    usage: {
      inputTokens: message.usage.input_tokens + (message.usage.cache_creation_input_tokens ?? 0),
      outputTokens: message.usage.output_tokens,
      cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
    },
    model: message.model,
    provider: "api",
    latencyMs: Date.now() - started,
  };
}

export function createAnthropicApiProvider(config: AnthropicApiConfig = {}): LlmProvider {
  assertLiveAllowed("api", config.ci);
  let client = config.client;
  return {
    name: "api",
    async complete(req, signal) {
      const started = Date.now();
      if (!client) {
        if (!config.apiKey) throw new LlmError("api_error", "No Anthropic API key configured.");
        client = new Anthropic({ apiKey: config.apiKey });
      }
      let message: Message;
      try {
        message = await client.messages.create(
          {
            model: API_MODELS[req.tier],
            max_tokens: req.maxOutputTokens,
            system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
            messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
          },
          signal ? { signal } : undefined,
        );
      } catch (err) {
        const status = (err as { status?: number } | null)?.status;
        throw new LlmError(
          "api_error",
          `Anthropic API call failed${status ? ` (${status})` : ""}.`,
          { cause: err },
        );
      }
      return toLlmResponse(message, started);
    },
  };
}
