import { LlmError } from "./errors.js";

export function assertLiveAllowed(provider: string, ci: boolean | undefined): void {
  if (ci ?? Boolean(process.env["CI"])) {
    throw new LlmError("live_disabled_in_ci", `Provider ${provider} is disabled in CI.`);
  }
}
