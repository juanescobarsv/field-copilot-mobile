export const LLM_ERROR_CODES = [
  "cli_missing",
  "cli_timeout",
  "cli_exit",
  "api_error",
  "replay_miss",
  "invalid_output",
  "schema_invalid",
  "live_disabled_in_ci",
] as const;

export type LlmErrorCode = (typeof LLM_ERROR_CODES)[number];

export class LlmError extends Error {
  readonly code: LlmErrorCode;

  constructor(code: LlmErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "LlmError";
    this.code = code;
  }
}

export function isLlmError(err: unknown): err is LlmError {
  return err instanceof LlmError;
}
