import { ClientFrame, FIELD_NAMES, type FieldName, type ServerFrame } from "@field/shared";
import { extractFields } from "./extract.js";
import type { LlmProvider } from "./types.js";

export interface SessionOptions {
  provider: LlmProvider;
  send: (frame: ServerFrame) => void;
  now: () => number;
}

export interface ExtractionSession {
  handle(raw: unknown): Promise<void>;
}

export function createExtractionSession(options: SessionOptions): ExtractionSession {
  const { provider, send, now } = options;
  let finals: string[] = [];
  let partial = "";
  let extractedText = "";
  let emitted = new Map<FieldName, string>();
  let calls = 0;
  let repairs = 0;
  let startedAt = now();
  let closed = false;

  function reset() {
    finals = [];
    partial = "";
    extractedText = "";
    emitted = new Map();
    calls = 0;
    repairs = 0;
    startedAt = now();
    closed = false;
  }

  function currentText(): string {
    return [...finals, partial].filter(Boolean).join(" ");
  }

  async function extract(): Promise<boolean> {
    const text = currentText();
    if (text === extractedText) return true;
    try {
      const result = await extractFields(text, provider);
      calls += result.calls;
      repairs += result.repairs;
      extractedText = text;
      for (const name of FIELD_NAMES) {
        const field = result.fields[name];
        if (!field || emitted.get(name) === field.value) continue;
        emitted.set(name, field.value);
        send({ type: "field", name, ...field } as ServerFrame);
      }
      return true;
    } catch (err) {
      const code = (err as { code?: string }).code;
      send({
        type: "error",
        code: "extraction_failed",
        message: `Extraction failed${code ? ` (${code})` : ""}.`,
      });
      return false;
    }
  }

  return {
    async handle(raw) {
      const parsed = ClientFrame.safeParse(raw);
      if (!parsed.success) {
        send({
          type: "error",
          code: "invalid_frame",
          message: parsed.error.issues[0]?.message ?? "Invalid frame.",
        });
        return;
      }
      const frame = parsed.data;
      if (frame.type === "start") {
        reset();
        return;
      }
      if (closed) {
        send({
          type: "error",
          code: "session_closed",
          message: "Send start to begin a new session.",
        });
        return;
      }
      if (frame.type === "partial") {
        partial = frame.text;
        return;
      }
      if (frame.type === "final") {
        finals.push(frame.text);
        partial = "";
        await extract();
        return;
      }
      if (await extract()) {
        closed = true;
        send({ type: "done", latencyMs: Math.max(0, now() - startedAt), calls, repairs });
      }
    },
  };
}
