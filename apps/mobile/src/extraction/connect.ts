import { ServerFrame, type ClientFrame } from "@field/shared";

export type ExtractionConfig =
  | { kind: "ws"; url: string; WebSocketImpl?: typeof WebSocket }
  | { kind: "http-ndjson"; url: string; fixtureId: string; fetchImpl?: typeof fetch };

export type ExtractionEvents = {
  onFrame(frame: ServerFrame): void;
  onError(error: Error): void;
  onClose(): void;
};

export type ExtractionConnection = {
  send(frame: ClientFrame): void;
  close(): void;
};

export function parseServerFrame(line: string): ServerFrame {
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    throw new Error("extraction frame is not JSON");
  }
  const parsed = ServerFrame.safeParse(json);
  if (!parsed.success) throw new Error(`invalid extraction frame: ${parsed.error.message}`);
  return parsed.data;
}

function toError(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e));
}

export const MAX_FRAME_LINE_CHARS = 64 * 1024;

function deliver(line: string, events: ExtractionEvents): void {
  if (line.length > MAX_FRAME_LINE_CHARS) {
    events.onError(new Error("extraction frame too long"));
    return;
  }
  if (line.trim() === "") return;
  try {
    events.onFrame(parseServerFrame(line));
  } catch (e) {
    events.onError(toError(e));
  }
}

function connectWs(
  config: Extract<ExtractionConfig, { kind: "ws" }>,
  events: ExtractionEvents,
): ExtractionConnection {
  const Impl = config.WebSocketImpl ?? WebSocket;
  const socket = new Impl(config.url);
  const pending: string[] = [];
  socket.onopen = () => {
    for (const msg of pending.splice(0)) socket.send(msg);
  };
  socket.onmessage = (ev) => deliver(String(ev.data), events);
  socket.onerror = () => events.onError(new Error("extraction socket error"));
  socket.onclose = () => events.onClose();
  return {
    send(frame) {
      const msg = JSON.stringify(frame);
      if (socket.readyState === 1) socket.send(msg);
      else pending.push(msg);
    },
    close: () => socket.close(),
  };
}

function connectNdjson(
  config: Extract<ExtractionConfig, { kind: "http-ndjson" }>,
  events: ExtractionEvents,
): ExtractionConnection {
  const doFetch = config.fetchImpl ?? fetch;
  const abort = new AbortController();
  void (async () => {
    try {
      const res = await doFetch(config.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fixture: config.fixtureId }),
        signal: abort.signal,
      });
      if (!res.ok || !res.body) throw new Error(`extraction stream failed: ${res.status}`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        if (buffer.length > MAX_FRAME_LINE_CHARS && !buffer.includes("\n")) {
          await reader.cancel();
          throw new Error("extraction frame too long");
        }
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) deliver(line, events);
      }
      deliver(buffer + decoder.decode(), events);
    } catch (e) {
      if (!abort.signal.aborted) events.onError(toError(e));
    } finally {
      events.onClose();
    }
  })();
  return { send: () => undefined, close: () => abort.abort() };
}

export function connectExtraction(
  config: ExtractionConfig,
  events: ExtractionEvents,
): ExtractionConnection {
  return config.kind === "ws" ? connectWs(config, events) : connectNdjson(config, events);
}
