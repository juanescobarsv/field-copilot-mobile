import { ServerFrame, finalTexts, type TranscriptFixture } from "@field/shared";

export type Sample = {
  endToDoneMs: number | null;
  serverLatencyMs: number | null;
  fieldFrames: number;
  errors: string[];
};

export function measureSession(wsUrl: string, fixture: TranscriptFixture): Promise<Sample> {
  return new Promise((resolve) => {
    const sample: Sample = { endToDoneMs: null, serverLatencyMs: null, fieldFrames: 0, errors: [] };
    const socket = new WebSocket(wsUrl);
    let endSentAt = 0;
    let settled = false;
    const finish = (error?: string) => {
      if (settled) return;
      settled = true;
      if (error) sample.errors.push(error);
      socket.close();
      resolve(sample);
    };
    socket.onopen = () => {
      socket.send(JSON.stringify({ type: "start" }));
      for (const text of finalTexts(fixture)) socket.send(JSON.stringify({ type: "final", text }));
      endSentAt = performance.now();
      socket.send(JSON.stringify({ type: "end" }));
    };
    socket.onmessage = (event) => {
      const arrivedAt = performance.now();
      const parsed = ServerFrame.safeParse(JSON.parse(String(event.data)));
      if (!parsed.success) return finish("unparseable server frame");
      const frame = parsed.data;
      if (frame.type === "field") sample.fieldFrames++;
      if (frame.type === "error") return finish(`${frame.code}: ${frame.message}`);
      if (frame.type === "done") {
        sample.endToDoneMs = arrivedAt - endSentAt;
        sample.serverLatencyMs = frame.latencyMs;
        finish();
      }
    };
    socket.onerror = () => finish("socket error");
    socket.onclose = () => finish("socket closed before done");
  });
}

export function failures(samples: readonly Sample[]): string[] {
  return samples.flatMap((s, i) => {
    const problems = [...s.errors];
    if (s.endToDoneMs !== null && s.fieldFrames === 0) problems.push("done without a field frame");
    return problems.map((p) => `session ${i}: ${p}`);
  });
}
