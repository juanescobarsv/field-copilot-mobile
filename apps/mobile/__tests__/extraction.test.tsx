import { act, renderHook } from "@testing-library/react-native";
import { FIELD_NAMES, type ClientFrame, type ServerFrame } from "@field/shared";
import {
  connectExtraction,
  type ExtractionConfig,
  type ExtractionConnection,
  type ExtractionEvents,
} from "../src/extraction/connect";
import {
  availableSources,
  createDeviceSource,
  createFixtureSource,
  FIXTURE_LABEL,
  type FixtureTimers,
  type SpeechModule,
} from "../src/extraction/transcript-source";
import { supportsOnDeviceOn } from "../src/extraction/device-speech";
import { useExtraction } from "../src/extraction/use-extraction";

const FRAMES: ServerFrame[] = [
  { type: "field", name: "title", value: "Replace pump", confidence: 0.9, evidence: "pump" },
  { type: "field", name: "status", value: "blocked", confidence: 0.4, evidence: "waiting" },
  { type: "field", name: "notes", value: "Part on order", confidence: 0.8, evidence: "order" },
  { type: "done", latencyMs: 5, calls: 1, repairs: 0 },
];

const UNICODE_FRAMES: ServerFrame[] = [
  {
    type: "field",
    name: "title",
    value: "Bomba de agua \u00f1 \u6c34\u6cf5 \ud83d\udd27",
    confidence: 0.9,
    evidence: "x",
  },
  ...FRAMES.slice(1),
];

class StubSocket {
  static last: StubSocket;
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(readonly url: string) {
    StubSocket.last = this;
  }
  send(msg: string) {
    this.sent.push(msg);
  }
  close() {
    this.onclose?.();
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  push(frames: unknown[]) {
    for (const f of frames) this.onmessage?.({ data: JSON.stringify(f) });
  }
}

function ndjsonFetch(frames: unknown[], chunkSize: number, trailingNewline = true): typeof fetch {
  const text = frames.map((f) => JSON.stringify(f)).join("\n") + (trailingNewline ? "\n" : "");
  const bytes = new TextEncoder().encode(text);
  return (async () => {
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < bytes.length; i += chunkSize) c.enqueue(bytes.slice(i, i + chunkSize));
        c.close();
      },
    });
    return new Response(body, { status: 200 });
  }) as typeof fetch;
}

function collect(config: ExtractionConfig) {
  const frames: ServerFrame[] = [];
  const errors: Error[] = [];
  let closed!: () => void;
  const closedP = new Promise<void>((r) => (closed = r));
  const conn = connectExtraction(config, {
    onFrame: (f) => frames.push(f),
    onError: (e) => errors.push(e),
    onClose: () => closed(),
  });
  return { frames, errors, conn, closedP };
}

const flush = () => act(async () => {});

describe("transports", () => {
  it("ws and http-ndjson parse the same frame sequence", async () => {
    const ws = collect({
      kind: "ws",
      url: "ws://stub",
      WebSocketImpl: StubSocket as unknown as typeof WebSocket,
    });
    StubSocket.last.open();
    StubSocket.last.push(FRAMES);

    const nd = collect({
      kind: "http-ndjson",
      url: "http://stub/extract",
      fixtureId: "f1",
      fetchImpl: ndjsonFetch(FRAMES, 7),
    });
    await nd.closedP;

    expect(ws.frames).toEqual(FRAMES);
    expect(nd.frames).toEqual(FRAMES);
    expect(nd.errors).toEqual([]);
  }, 10_000);

  it.each([1, 7, 4096])(
    "ndjson keeps order, UTF-8 and the last line at chunk size %i",
    async (size) => {
      for (const trailing of [true, false]) {
        const nd = collect({
          kind: "http-ndjson",
          url: "http://stub/extract",
          fixtureId: "f1",
          fetchImpl: ndjsonFetch(UNICODE_FRAMES, size, trailing),
        });
        await nd.closedP;
        expect(nd.errors).toEqual([]);
        expect(nd.frames).toEqual(UNICODE_FRAMES);
      }
    },
    10_000,
  );

  it("reports an invalid frame instead of delivering it", async () => {
    const bad = [{ type: "field", name: "nope", value: 1 }, FRAMES[3]];
    const nd = collect({
      kind: "http-ndjson",
      url: "http://stub/extract",
      fixtureId: "f1",
      fetchImpl: ndjsonFetch(bad, 1000),
    });
    await nd.closedP;
    expect(nd.errors).toHaveLength(1);
    expect(nd.frames).toEqual([FRAMES[3]]);
  }, 10_000);

  it("ndjson posts the fixture id under the key the server reads", async () => {
    let body: unknown;
    const fetchImpl = (async (_url: string, init: { body: string }) => {
      body = JSON.parse(init.body);
      return new Response(null, { status: 500 });
    }) as unknown as typeof fetch;
    const nd = collect({ kind: "http-ndjson", url: "http://stub/x", fixtureId: "f1", fetchImpl });
    await nd.closedP;
    expect(body).toEqual({ fixture: "f1" });
  });

  it("ndjson rejects a line over the cap instead of buffering it", async () => {
    const huge = { type: "error", code: "extraction_failed", message: "x" };
    const text = `${JSON.stringify(huge)}${" ".repeat(100_000)}\n${JSON.stringify(FRAMES[3])}\n`;
    const fetchImpl = (async () =>
      new Response(new TextEncoder().encode(text), { status: 200 })) as typeof fetch;
    const nd = collect({ kind: "http-ndjson", url: "http://stub/x", fixtureId: "f", fetchImpl });
    await nd.closedP;
    expect(nd.errors.map((e) => e.message)).toContain("extraction frame too long");
    expect(nd.frames).toEqual([FRAMES[3]]);
  });

  it("ndjson cancels the stream on an unterminated line over the cap", async () => {
    const enc = new TextEncoder();
    let pulls = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(enc.encode(pulls === 1 ? "x".repeat(100_000) : "x".repeat(10)));
        if (pulls === 3) controller.close();
      },
      cancel() {
        cancelled = true;
      },
    });
    const fetchImpl = (async () => new Response(body, { status: 200 })) as typeof fetch;
    const nd = collect({ kind: "http-ndjson", url: "http://stub/x", fixtureId: "f", fetchImpl });
    await nd.closedP;
    expect(nd.errors.map((e) => e.message)).toEqual(["extraction frame too long"]);
    expect(cancelled).toBe(true);
    expect(pulls).toBeLessThanOrEqual(2);
  });

  it("ws rejects an oversized message", () => {
    const ws = collect({
      kind: "ws",
      url: "ws://stub",
      WebSocketImpl: StubSocket as unknown as typeof WebSocket,
    });
    StubSocket.last.open();
    StubSocket.last.onmessage?.({ data: "x".repeat(100_000) });
    expect(ws.errors.map((e) => e.message)).toEqual(["extraction frame too long"]);
    expect(ws.frames).toEqual([]);
  });

  it("ws queues client frames until the socket opens", async () => {
    const ws = collect({
      kind: "ws",
      url: "ws://stub",
      WebSocketImpl: StubSocket as unknown as typeof WebSocket,
    });
    ws.conn.send({ type: "start" });
    expect(StubSocket.last.sent).toEqual([]);
    StubSocket.last.open();
    expect(StubSocket.last.sent.map((s) => JSON.parse(s))).toEqual([{ type: "start" }]);
  });
});

describe("useExtraction", () => {
  async function setup() {
    let events!: ExtractionEvents;
    const sent: ClientFrame[] = [];
    const conn: ExtractionConnection = { send: (f) => sent.push(f), close: () => undefined };
    const deps = {
      connect: (_c: ExtractionConfig, e: ExtractionEvents) => {
        events = e;
        return conn;
      },
    };
    const fired: (() => void)[] = [];
    const timers: FixtureTimers = {
      setTimeout: (fn) => fired.push(fn),
      clearTimeout: () => undefined,
    };
    const source = createFixtureSource(
      {
        id: "f",
        segments: [
          { atMs: 0, text: "pump is leaking", final: false },
          { atMs: 10, text: "pump is leaking badly", final: true },
        ],
      },
      timers,
    );
    const hook = await renderHook(() => useExtraction(deps));
    return {
      hook,
      sent,
      fired,
      source,
      emit: (f: ServerFrame) => events.onFrame(f),
      close: () => events.onClose(),
    };
  }
  const config: ExtractionConfig = { kind: "ws", url: "ws://stub" };

  it("fills fields in arrival order and finishes on done", async () => {
    const { hook, emit, source } = await setup();
    await act(() => hook.result.current.start(config, source));
    const seen: string[] = [];
    for (const f of FRAMES) {
      await act(() => emit(f));
      seen.push(Object.keys(hook.result.current.fields).join(","));
    }
    expect(seen).toEqual(["title", "title,status", "title,status,notes", "title,status,notes"]);
    expect(hook.result.current.status).toBe("done");
    expect(Object.keys(hook.result.current.fields).sort()).toEqual([...FIELD_NAMES].sort());
  });

  it("an edited field ignores later frames while others keep updating", async () => {
    const { hook, emit, source } = await setup();
    await act(() => hook.result.current.start(config, source));
    await act(() => emit(FRAMES[0]!));
    await act(() => hook.result.current.edit("title", "My title"));
    await act(() => emit({ ...(FRAMES[0] as object), value: "Server title" } as ServerFrame));
    await act(() => emit(FRAMES[1]!));
    expect(hook.result.current.fields.title).toMatchObject({ value: "My title", edited: true });
    expect(hook.result.current.fields.status).toMatchObject({ value: "blocked", edited: false });
  });

  it("a stream that closes without done ends in error stream_closed", async () => {
    const { hook, emit, close, source } = await setup();
    await act(() => hook.result.current.start(config, source));
    await act(() => emit(FRAMES[0]!));
    await act(() => close());
    expect(hook.result.current.status).toBe("error");
    expect(hook.result.current.error).toBe("stream_closed");
  });

  it("a close after done keeps status done", async () => {
    const { hook, emit, close, source } = await setup();
    await act(() => hook.result.current.start(config, source));
    await act(() => emit(FRAMES[3]!));
    await act(() => close());
    expect(hook.result.current.status).toBe("done");
    expect(hook.result.current.error).toBeNull();
  });

  it("a done after an error does not leave done with an error set", async () => {
    const { hook, emit, source } = await setup();
    await act(() => hook.result.current.start(config, source));
    await act(() => emit({ type: "error", code: "extraction_failed", message: "boom" }));
    await act(() => emit(FRAMES[3]!));
    expect(hook.result.current.status).toBe("error");
    expect(hook.result.current.error).toBe("boom");
    expect(hook.result.current.done).toBeNull();
  });

  it("sends start, then source text, then end", async () => {
    const { hook, sent, fired, source } = await setup();
    await act(() => hook.result.current.start(config, source));
    await act(() => fired.forEach((fn) => fn()));
    expect(sent).toEqual([
      { type: "start" },
      { type: "partial", text: "pump is leaking" },
      { type: "final", text: "pump is leaking badly" },
      { type: "end" },
    ]);
  });
});

describe("transcript sources", () => {
  it("fixture source is labelled and plays segments in time order", async () => {
    const calls: { fn: () => void; ms: number }[] = [];
    const timers: FixtureTimers = {
      setTimeout: (fn, ms) => calls.push({ fn, ms }),
      clearTimeout: () => undefined,
    };
    const source = createFixtureSource(
      { id: "f", segments: [{ atMs: 50, text: "a", final: true }] },
      timers,
    );
    expect(source.label).toBe(FIXTURE_LABEL);
    expect(source.label).toBe("Transcript fixture");
    const out: string[] = [];
    source.start({
      onPartial: () => out.push("p"),
      onFinal: (t) => out.push(`f:${t}`),
      onEnd: () => out.push("end"),
      onError: () => undefined,
    });
    expect(calls.map((c) => c.ms)).toEqual([50, 50]);
    calls.forEach((c) => c.fn());
    expect(out).toEqual(["f:a", "end"]);
  });

  const handlers = () => ({
    onPartial: jest.fn(),
    onFinal: jest.fn(),
    onEnd: jest.fn(),
    onError: jest.fn(),
  });

  const deviceSpeech = (over: Partial<SpeechModule> = {}): SpeechModule => ({
    start: jest.fn(),
    stop: jest.fn(),
    supportsOnDevice: () => true,
    requestPermissions: async () => true,
    onResult: () => ({ remove: jest.fn() }),
    onEnd: () => ({ remove: jest.fn() }),
    onError: () => ({ remove: jest.fn() }),
    ...over,
  });

  it("device source fails closed when on-device recognition is unsupported", async () => {
    const start = jest.fn();
    const h = handlers();
    createDeviceSource({
      start,
      stop: jest.fn(),
      supportsOnDevice: () => false,
      requestPermissions: async () => true,
      onResult: () => ({ remove: jest.fn() }),
      onEnd: () => ({ remove: jest.fn() }),
      onError: () => ({ remove: jest.fn() }),
    }).start(h);
    expect(start).not.toHaveBeenCalled();
    expect(h.onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "on_device_unsupported" }),
    );
  });

  it("device source requires on-device recognition", async () => {
    const start = jest.fn();
    const speech: SpeechModule = {
      start,
      stop: jest.fn(),
      supportsOnDevice: () => true,
      requestPermissions: async () => true,
      onResult: () => ({ remove: jest.fn() }),
      onEnd: () => ({ remove: jest.fn() }),
      onError: () => ({ remove: jest.fn() }),
    };
    createDeviceSource(speech).start({
      onPartial: jest.fn(),
      onFinal: jest.fn(),
      onEnd: jest.fn(),
      onError: jest.fn(),
    });
    await flush();
    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({ requiresOnDeviceRecognition: true }),
    );
  });

  it("device source requests permission before it starts recognition", async () => {
    const order: string[] = [];
    const speech = deviceSpeech({
      requestPermissions: async () => {
        order.push("permission");
        return true;
      },
      start: () => order.push("start"),
    });
    createDeviceSource(speech).start(handlers());
    await flush();
    expect(order).toEqual(["permission", "start"]);
  });

  it("device source never starts when permission is denied", async () => {
    const start = jest.fn();
    const h = handlers();
    createDeviceSource(deviceSpeech({ requestPermissions: async () => false, start })).start(h);
    await flush();
    expect(start).not.toHaveBeenCalled();
    expect(h.onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "permission_denied" }),
    );
  });

  it("device source does not start if stopped while permission is pending", async () => {
    const start = jest.fn();
    let grant!: (v: boolean) => void;
    const source = createDeviceSource(
      deviceSpeech({ requestPermissions: () => new Promise((r) => (grant = r)), start }),
    );
    source.start(handlers());
    source.stop();
    grant(true);
    await flush();
    expect(start).not.toHaveBeenCalled();
  });

  it("web offers only fixture; native offers fixture and device", async () => {
    expect(availableSources("web")).toEqual(["fixture"]);
    expect(availableSources("ios")).toEqual(["fixture", "device"]);
    expect(availableSources("android")).toContain("device");
  });
});

jest.mock("expo-speech-recognition", () => ({ ExpoSpeechRecognitionModule: {} }));

describe("supportsOnDeviceOn", () => {
  it("refuses Android below API 33 even when the library says true", () => {
    expect(supportsOnDeviceOn("android", 32, true)).toBe(false);
    expect(supportsOnDeviceOn("android", 31, true)).toBe(false);
  });

  it("follows the library on Android 33 and on iOS", () => {
    expect(supportsOnDeviceOn("android", 33, true)).toBe(true);
    expect(supportsOnDeviceOn("android", 33, false)).toBe(false);
    expect(supportsOnDeviceOn("ios", "17.0", true)).toBe(true);
    expect(supportsOnDeviceOn("ios", "17.0", false)).toBe(false);
  });
});
