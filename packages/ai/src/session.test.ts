import type { ServerFrame } from "@field/shared";
import { describe, expect, it } from "vitest";
import { createExtractionSession } from "./session.js";
import { LlmError } from "./errors.js";
import { createFakeProvider } from "./testing.js";
import type { LlmProvider } from "./types.js";

const SEGMENTS = [
  "Replace the filter on pump four.",
  "It is in progress.",
  "Gasket was cracked.",
  "All done now.",
];

function reply(fields: Record<string, unknown>): string {
  return JSON.stringify({ fields });
}

const title = { value: "Replace filter", confidence: 0.9, evidence: "Replace the filter" };
const inProgress = { value: "in_progress", confidence: 0.8, evidence: "in progress" };
const notes = { value: "Cracked gasket", confidence: 0.7, evidence: "Gasket was cracked" };
const done = { value: "done", confidence: 0.9, evidence: "All done" };

function setup(script: Parameters<typeof createFakeProvider>[0]) {
  const frames: ServerFrame[] = [];
  let tick = 0;
  const provider = createFakeProvider(script);
  const session = createExtractionSession({
    provider,
    send: (f) => frames.push(f),
    now: () => (tick += 5),
  });
  return { frames, provider, session };
}

describe("extraction session", () => {
  it("emits field frames only for changed values, then exactly one done", async () => {
    const { frames, provider, session } = setup([
      reply({ title }),
      reply({ title, status: inProgress }),
      reply({ title, status: inProgress, notes }),
      reply({ title, status: done, notes }),
    ]);
    await session.handle({ type: "start" });
    for (const text of SEGMENTS) await session.handle({ type: "final", text });
    await session.handle({ type: "end" });

    const fieldFrames = frames.filter((f) => f.type === "field");
    expect(
      fieldFrames.map((f) => [f.type === "field" && f.name, f.type === "field" && f.value]),
    ).toEqual([
      ["title", "Replace filter"],
      ["status", "in_progress"],
      ["notes", "Cracked gasket"],
      ["status", "done"],
    ]);
    const dones = frames.filter((f) => f.type === "done");
    expect(dones).toHaveLength(1);
    expect(frames.at(-1)).toMatchObject({ type: "done", calls: 4, repairs: 0 });
    expect(provider.requests).toHaveLength(4);
    expect(provider.requests[3]?.replay.input).toBe(SEGMENTS.join(" "));
  });

  it("extracts at end when a partial is pending and includes its text", async () => {
    const { frames, provider, session } = setup([reply({ title }), reply({ title, status: done })]);
    await session.handle({ type: "final", text: SEGMENTS[0] ?? "" });
    await session.handle({ type: "partial", text: "All done" });
    expect(provider.requests).toHaveLength(1);
    await session.handle({ type: "end" });
    expect(provider.requests).toHaveLength(2);
    expect(provider.requests[1]?.replay.input).toContain("All done");
    expect(frames.some((f) => f.type === "field" && f.name === "status")).toBe(true);
    expect(frames.filter((f) => f.type === "done")).toHaveLength(1);
  });

  it("answers an invalid client frame with an error frame and stays usable", async () => {
    const { frames, session } = setup([reply({ title })]);
    await session.handle({ type: "bogus" });
    await session.handle("not an object");
    expect(frames.filter((f) => f.type === "error")).toHaveLength(2);
    expect(frames[0]).toMatchObject({ type: "error", code: "invalid_frame" });
    await session.handle({ type: "final", text: SEGMENTS[0] ?? "" });
    expect(frames.some((f) => f.type === "field" && f.name === "title")).toBe(true);
  });

  it("reports a failed extraction as an error frame and keeps the session usable", async () => {
    const { frames, session } = setup([new LlmError("cli_timeout", "slow"), reply({ title })]);
    await session.handle({ type: "final", text: SEGMENTS[0] ?? "" });
    expect(frames).toEqual([
      { type: "error", code: "extraction_failed", message: "Extraction failed." },
    ]);
    expect(JSON.stringify(frames)).not.toContain("cli_timeout");
    await session.handle({ type: "final", text: SEGMENTS[1] ?? "" });
    expect(frames.some((f) => f.type === "field")).toBe(true);
  });

  it("rejects frames after done until a new start", async () => {
    const { frames, session } = setup([reply({ title }), reply({ title })]);
    await session.handle({ type: "final", text: SEGMENTS[0] ?? "" });
    await session.handle({ type: "end" });
    await session.handle({ type: "final", text: SEGMENTS[1] ?? "" });
    expect(frames.at(-1)).toMatchObject({ type: "error", code: "session_closed" });
    await session.handle({ type: "start" });
    await session.handle({ type: "final", text: SEGMENTS[1] ?? "" });
    expect(frames.at(-1)).toMatchObject({ type: "field", name: "title" });
  });

  it("serializes handle calls so frames apply in arrival order", async () => {
    const releases: (() => void)[] = [];
    const frames: ServerFrame[] = [];
    const seen: string[] = [];
    const provider: LlmProvider = {
      name: "fake",
      async complete(req) {
        seen.push(req.replay.input);
        await new Promise<void>((r) => releases.push(r));
        return {
          text: reply({ title }),
          usage: { inputTokens: 0, outputTokens: 0 },
          model: "m",
          provider: "fake",
          latencyMs: 0,
        };
      },
    };
    const session = createExtractionSession({
      provider,
      send: (f) => frames.push(f),
      now: () => 0,
    });
    const a = session.handle({ type: "final", text: "first segment" });
    await tick();
    const b = session.handle({ type: "final", text: "second segment" });
    const c = session.handle({ type: "end" });
    await tick();
    expect(seen).toEqual(["first segment"]);
    releases.shift()?.();
    await tick();
    expect(seen).toEqual(["first segment", "first segment second segment"]);
    expect(frames.some((f) => f.type === "done")).toBe(false);
    releases.shift()?.();
    await Promise.all([a, b, c]);
    expect(frames.at(-1)?.type).toBe("done");
    expect(frames.filter((f) => f.type === "done")).toHaveLength(1);
  });

  it("rejects frames beyond the pending cap and the segment and size caps", async () => {
    const gate = new Promise<void>(() => undefined);
    const stuck: LlmProvider = { name: "fake", complete: () => gate.then(() => never()) };
    const frames: ServerFrame[] = [];
    const s1 = createExtractionSession({
      provider: stuck,
      send: (f) => frames.push(f),
      now: () => 0,
      limits: { maxPending: 2 },
    });
    void s1.handle({ type: "final", text: "one" });
    void s1.handle({ type: "final", text: "two" });
    await s1.handle({ type: "final", text: "three" });
    expect(frames).toEqual([expect.objectContaining({ type: "error", code: "limit_exceeded" })]);

    const f2: ServerFrame[] = [];
    const capped = createExtractionSession({
      provider: createFakeProvider([reply({ title }), reply({ title })]),
      send: (f) => f2.push(f),
      now: () => 0,
      limits: { maxSegments: 2, maxTotalChars: 12 },
    });
    await capped.handle({ type: "final", text: "aaaa" });
    await capped.handle({ type: "final", text: "bbbb" });
    expect(f2.some((f) => f.type === "error")).toBe(false);
    await capped.handle({ type: "final", text: "cccc" });
    expect(f2.at(-1)).toMatchObject({ code: "limit_exceeded" });
    const sized = createExtractionSession({
      provider: createFakeProvider([reply({ title })]),
      send: (f) => f2.push(f),
      now: () => 0,
      limits: { maxTotalChars: 6 },
    });
    await sized.handle({ type: "final", text: "aaaa" });
    await sized.handle({ type: "final", text: "bbb" });
    expect(f2.at(-1)).toMatchObject({ code: "limit_exceeded" });
  });

  it("keeps every sentence and the end of a long dictation behind a slow call", async () => {
    const seen: string[] = [];
    let release: () => void = () => {};
    const provider: LlmProvider = {
      name: "fake",
      async complete(req) {
        seen.push(req.replay.input);
        if (seen.length === 1) await new Promise<void>((r) => (release = r));
        return {
          text: reply({ title }),
          usage: { inputTokens: 0, outputTokens: 0 },
          model: "m",
          provider: "fake",
          latencyMs: 0,
        };
      },
    };
    const frames: ServerFrame[] = [];
    const session = createExtractionSession({
      provider,
      send: (f) => frames.push(f),
      now: () => 0,
    });
    // A capture recorded offline arrives in one burst, and live speech sends many partials.
    const finals = Array.from({ length: 50 }, (_, i) => `s${i}`);
    const all = [session.handle({ type: "start" })];
    for (const text of finals) {
      for (let i = 0; i < 20; i++) all.push(session.handle({ type: "partial", text: `${text}?` }));
      all.push(session.handle({ type: "final", text }));
    }
    all.push(session.handle({ type: "partial", text: "last" }));
    all.push(session.handle({ type: "partial", text: "last words" }));
    all.push(session.handle({ type: "end" }));
    await tick();
    release();
    await Promise.all(all);
    expect(frames.filter((f) => f.type === "error")).toEqual([]);
    expect(seen.at(-1)).toBe([...finals, "last words"].join(" "));
    expect(frames.filter((f) => f.type === "done")).toHaveLength(1);
  });

  it("close aborts the in-flight provider call and sends nothing afterwards", async () => {
    let observed: AbortSignal | undefined;
    const provider: LlmProvider = {
      name: "fake",
      complete(_req, signal) {
        observed = signal;
        return new Promise((_res, rej) => {
          signal?.addEventListener("abort", () => rej(new Error("aborted")));
        });
      },
    };
    const frames: ServerFrame[] = [];
    const session = createExtractionSession({
      provider,
      send: (f) => frames.push(f),
      now: () => 0,
    });
    const pending = session.handle({ type: "final", text: "hello there" });
    await tick();
    expect(observed?.aborted).toBe(false);
    session.close();
    await pending;
    expect(observed?.aborted).toBe(true);
    expect(frames).toEqual([]);
  });

  it("maps budget_exhausted to its own frame code", async () => {
    const err = Object.assign(new Error("raw internal detail"), { code: "budget_exhausted" });
    const provider: LlmProvider = { name: "fake", complete: () => Promise.reject(err) };
    const frames: ServerFrame[] = [];
    const session = createExtractionSession({
      provider,
      send: (f) => frames.push(f),
      now: () => 0,
    });
    await session.handle({ type: "final", text: "hello there" });
    expect(frames).toEqual([expect.objectContaining({ type: "error", code: "budget_exhausted" })]);
    expect(JSON.stringify(frames)).not.toContain("raw internal detail");
  });
});

it("coalesces queued boundaries: four finals queued behind a slow call make two calls", async () => {
  const releases: (() => void)[] = [];
  const seen: string[] = [];
  const provider: LlmProvider = {
    name: "fake",
    async complete(req) {
      seen.push(req.replay.input);
      await new Promise<void>((r) => releases.push(r));
      return {
        text: reply({ title }),
        usage: { inputTokens: 0, outputTokens: 0 },
        model: "m",
        provider: "fake",
        latencyMs: 0,
      };
    },
  };
  const session = createExtractionSession({ provider, send: () => undefined, now: () => 0 });
  const first = session.handle({ type: "final", text: "a1" });
  await tick();
  const all = [first, ...["b2", "c3", "d4"].map((text) => session.handle({ type: "final", text }))];
  releases.shift()?.();
  await tick();
  releases.shift()?.();
  await Promise.all(all);
  expect(seen).toEqual(["a1", "a1 b2 c3 d4"]);
});

function tick() {
  return new Promise((r) => setTimeout(r, 20));
}

function never(): never {
  throw new Error("unreachable");
}
