import type { ZodType } from "zod";
import { LlmError } from "./errors.js";
import type { LlmProvider, LlmRequest, LlmResponse } from "./types.js";

export const RETRY_STEP_OFFSET = 100;

export const MAX_JSON_SCAN_CHARS = 64 * 1024;

export function extractFirstJsonObject(text: string): string | null {
  if (text.length > MAX_JSON_SCAN_CHARS) return null;
  for (let start = text.indexOf("{"); start !== -1; start = text.indexOf("{", start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) {
          const candidate = text.slice(start, i + 1);
          try {
            JSON.parse(candidate);
            return candidate;
          } catch {
            break;
          }
        }
      }
    }
  }
  return null;
}

type Check<T> = { ok: true; data: T } | { ok: false; reason: string };

function check<T>(text: string, schema: ZodType<T>): Check<T> {
  const json = extractFirstJsonObject(text);
  if (json === null) return { ok: false, reason: "The reply contained no valid JSON object." };
  const parsed = schema.safeParse(JSON.parse(json));
  return parsed.success
    ? { ok: true, data: parsed.data }
    : { ok: false, reason: `The JSON failed validation: ${parsed.error.message}` };
}

export interface StructuredResult<T> {
  data: T;
  response: LlmResponse;
  repairs: 0 | 1;
}

export async function completeStructured<T>(
  provider: LlmProvider,
  req: LlmRequest,
  schema: ZodType<T>,
  signal?: AbortSignal,
): Promise<StructuredResult<T>> {
  const first = await provider.complete(req, signal);
  const firstCheck = check(first.text, schema);
  if (firstCheck.ok) return { data: firstCheck.data, response: first, repairs: 0 };

  const retry: LlmRequest = {
    ...req,
    replay: { ...req.replay, step: req.replay.step + RETRY_STEP_OFFSET },
    messages: [
      ...req.messages,
      { role: "assistant", content: first.text },
      {
        role: "user",
        content: `${firstCheck.reason} Reply again with exactly one JSON object that matches the required shape and nothing else.`,
      },
    ],
  };
  const second = await provider.complete(retry, signal);
  const secondCheck = check(second.text, schema);
  if (secondCheck.ok) return { data: secondCheck.data, response: second, repairs: 1 };
  throw new LlmError(
    "schema_invalid",
    `Model output was invalid after one repair. ${secondCheck.reason}`,
  );
}
