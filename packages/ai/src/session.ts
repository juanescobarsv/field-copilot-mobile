import {
  ClientFrame,
  FIELD_NAMES,
  FieldFrame,
  type FieldName,
  type ServerFrame,
} from "@field/shared";
import { extractFields } from "./extract.js";
import type { LlmProvider } from "./types.js";

export interface SessionLimits {
  maxPending: number;
  maxSegments: number;
  maxTotalChars: number;
}

export const DEFAULT_SESSION_LIMITS: SessionLimits = {
  // A whole capture can arrive at once: start, every segment and end.
  maxPending: 52,
  maxSegments: 50,
  maxTotalChars: 20_000,
};

export interface SessionOptions {
  provider: LlmProvider;
  send: (frame: ServerFrame) => void;
  now: () => number;
  limits?: Partial<SessionLimits>;
  onError?: (err: unknown) => void;
}

export interface ExtractionSession {
  handle(raw: unknown): Promise<void>;
  close(): void;
}

const typeOf = (raw: unknown) => (raw as { type?: unknown } | null)?.type;

function isBoundary(raw: unknown): boolean {
  const type = typeOf(raw);
  return type === "final" || type === "end";
}

export function createExtractionSession(options: SessionOptions): ExtractionSession {
  const { provider, now } = options;
  const limits = { ...DEFAULT_SESSION_LIMITS, ...options.limits };
  const abort = new AbortController();
  const send = (frame: ServerFrame) => {
    if (!abort.signal.aborted) options.send(frame);
  };
  let tail: Promise<void> = Promise.resolve();
  let pending = 0;
  let queuedBoundaries = 0;
  let waitingPartial: { raw: unknown; run: Promise<void> } | undefined;
  let totalChars = 0;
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
    totalChars = 0;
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
      const result = await extractFields(text, provider, { signal: abort.signal });
      calls += result.calls;
      repairs += result.repairs;
      extractedText = text;
      for (const name of FIELD_NAMES) {
        const field = result.fields[name];
        if (!field || emitted.get(name) === field.value) continue;
        emitted.set(name, field.value);
        send(FieldFrame.parse({ type: "field", name, ...field }));
      }
      return true;
    } catch (err) {
      if (!abort.signal.aborted) options.onError?.(err);
      if ((err as { code?: unknown }).code === "budget_exhausted") {
        send({
          type: "error",
          code: "budget_exhausted",
          message: "The daily limit for live AI calls has been reached.",
        });
      } else {
        send({ type: "error", code: "extraction_failed", message: "Extraction failed." });
      }
      return false;
    }
  }

  async function process(raw: unknown): Promise<void> {
    if (isBoundary(raw)) queuedBoundaries--;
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
      if (
        finals.length >= limits.maxSegments ||
        totalChars + frame.text.length > limits.maxTotalChars
      ) {
        send({
          type: "error",
          code: "limit_exceeded",
          message: "The transcript is too long for one session.",
        });
        return;
      }
      totalChars += frame.text.length;
      finals.push(frame.text);
      partial = "";
      if (queuedBoundaries === 0) await extract();
      return;
    }
    if (await extract()) {
      closed = true;
      send({ type: "done", latencyMs: Math.max(0, now() - startedAt), calls, repairs });
    }
  }

  /** Each partial replaces the one before it, so the queue holds at most one between other frames. */
  function handlePartial(raw: unknown): Promise<void> {
    if (waitingPartial) {
      waitingPartial.raw = raw;
      return waitingPartial.run;
    }
    const slot = { raw, run: tail };
    slot.run = tail.then(() => {
      if (waitingPartial === slot) waitingPartial = undefined;
      return abort.signal.aborted ? undefined : process(slot.raw);
    });
    waitingPartial = slot;
    tail = slot.run.catch(() => undefined);
    return slot.run;
  }

  return {
    handle(raw) {
      if (abort.signal.aborted) return Promise.resolve();
      if (typeOf(raw) === "partial") return handlePartial(raw);
      if (pending >= limits.maxPending) {
        send({
          type: "error",
          code: "limit_exceeded",
          message: "Too many frames are waiting. Slow down.",
        });
        return Promise.resolve();
      }
      waitingPartial = undefined;
      pending++;
      if (isBoundary(raw)) queuedBoundaries++;
      const run = tail.then(() => {
        if (!abort.signal.aborted) return process(raw);
        if (isBoundary(raw)) queuedBoundaries--;
        return undefined;
      });
      tail = run.then(
        () => {
          pending--;
        },
        () => {
          pending--;
        },
      );
      return run;
    },
    close() {
      abort.abort();
    },
  };
}
