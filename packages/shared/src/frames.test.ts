import { describe, expect, it } from "vitest";
import {
  ClientFrame,
  MAX_ERROR_MESSAGE_CHARS,
  MAX_EVIDENCE_CHARS,
  MAX_SEGMENT_CHARS,
  ServerFrame,
} from "./frames.js";

describe("server frame size caps", () => {
  const field = { type: "field", name: "title", value: "t", confidence: 0.9 };
  it("accepts evidence and message at the cap and rejects one char over", () => {
    expect(
      ServerFrame.safeParse({ ...field, evidence: "e".repeat(MAX_EVIDENCE_CHARS) }).success,
    ).toBe(true);
    expect(
      ServerFrame.safeParse({ ...field, evidence: "e".repeat(MAX_EVIDENCE_CHARS + 1) }).success,
    ).toBe(false);
    const error = { type: "error", code: "extraction_failed" };
    expect(
      ServerFrame.safeParse({ ...error, message: "m".repeat(MAX_ERROR_MESSAGE_CHARS) }).success,
    ).toBe(true);
    expect(
      ServerFrame.safeParse({ ...error, message: "m".repeat(MAX_ERROR_MESSAGE_CHARS + 1) }).success,
    ).toBe(false);
  });
});

describe("frames", () => {
  it("accepts each client frame type", () => {
    const frames = [
      { type: "start" },
      { type: "partial", text: "a" },
      { type: "final", text: "b" },
      { type: "end" },
    ];
    expect(frames).toHaveLength(4);
    for (const f of frames) expect(ClientFrame.safeParse(f).success).toBe(true);
  });

  it("rejects unknown types, empty text and oversized text", () => {
    expect(ClientFrame.safeParse({ type: "nope" }).success).toBe(false);
    expect(ClientFrame.safeParse({ type: "final", text: "" }).success).toBe(false);
    expect(
      ClientFrame.safeParse({ type: "final", text: "x".repeat(MAX_SEGMENT_CHARS + 1) }).success,
    ).toBe(false);
    expect(
      ClientFrame.safeParse({ type: "final", text: "x".repeat(MAX_SEGMENT_CHARS) }).success,
    ).toBe(true);
  });

  it("types the field value by name", () => {
    const ok = { type: "field", name: "status", value: "done", confidence: 1, evidence: "e" };
    expect(ServerFrame.safeParse(ok).success).toBe(true);
    expect(ServerFrame.safeParse({ ...ok, value: "finished" }).success).toBe(false);
    expect(ServerFrame.safeParse({ ...ok, confidence: 1.5 }).success).toBe(false);
  });
});
