import { TRANSCRIPT_FIXTURE_LABEL } from "@field/shared";

export type SourceId = "fixture" | "device";

export type TranscriptHandlers = {
  onPartial(text: string): void;
  onFinal(text: string): void;
  onEnd(): void;
  onError(error: Error): void;
};

export type TranscriptSource = {
  id: SourceId;
  label: string;
  start(handlers: TranscriptHandlers): void;
  stop(): void;
};

export type FixtureSegment = { atMs: number; text: string; final: boolean };
export type TranscriptFixture = { id: string; segments: readonly FixtureSegment[] };

export type FixtureTimers = {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
};

export const FIXTURE_LABEL = TRANSCRIPT_FIXTURE_LABEL;

export function createFixtureSource(
  fixture: TranscriptFixture,
  timers: FixtureTimers,
): TranscriptSource {
  let handles: unknown[] = [];
  return {
    id: "fixture",
    label: FIXTURE_LABEL,
    start(h) {
      const last = Math.max(0, ...fixture.segments.map((s) => s.atMs));
      for (const seg of fixture.segments) {
        handles.push(
          timers.setTimeout(
            () => (seg.final ? h.onFinal(seg.text) : h.onPartial(seg.text)),
            seg.atMs,
          ),
        );
      }
      handles.push(timers.setTimeout(() => h.onEnd(), last));
    },
    stop() {
      for (const handle of handles) timers.clearTimeout(handle);
      handles = [];
    },
  };
}

export type SpeechStartOptions = {
  lang: string;
  interimResults: boolean;
  requiresOnDeviceRecognition: boolean;
};

export type SpeechModule = {
  start(options: SpeechStartOptions): void;
  stop(): void;
  supportsOnDevice(): boolean;
  requestPermissions(): Promise<boolean>;
  onResult(listener: (e: { isFinal: boolean; transcript: string }) => void): { remove(): void };
  onEnd(listener: () => void): { remove(): void };
  onError(listener: (e: { error: string; message: string }) => void): { remove(): void };
};

export function createDeviceSource(speech: SpeechModule, lang = "en-US"): TranscriptSource {
  let subs: { remove(): void }[] = [];
  let generation = 0;
  return {
    id: "device",
    label: "On-device dictation",
    start(h) {
      const mine = ++generation;
      void (async () => {
        if (!speech.supportsOnDevice()) {
          h.onError(new Error("on_device_unsupported"));
          return;
        }
        let granted = false;
        try {
          granted = await speech.requestPermissions();
        } catch {
          granted = false;
        }
        if (mine !== generation) return;
        if (!granted) {
          h.onError(new Error("permission_denied"));
          return;
        }
        subs = [
          speech.onResult((e) => (e.isFinal ? h.onFinal(e.transcript) : h.onPartial(e.transcript))),
          speech.onEnd(() => h.onEnd()),
          speech.onError((e) => h.onError(new Error(`${e.error}: ${e.message}`))),
        ];
        speech.start({ lang, interimResults: true, requiresOnDeviceRecognition: true });
      })();
    },
    stop() {
      generation += 1;
      speech.stop();
      for (const s of subs) s.remove();
      subs = [];
    },
  };
}

export function availableSources(platform: string): SourceId[] {
  return platform === "web" ? ["fixture"] : ["fixture", "device"];
}
