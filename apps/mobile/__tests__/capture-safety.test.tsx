import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { TRANSCRIPT_FIXTURES, finalTexts, fixedClock, type WorkOrder } from "@field/shared";
import { AppContext } from "../src/app-context";
import { createAppModel, type AppModel } from "../src/app-model";
import { CaptureScreen, QUEUED_LABEL, type CaptureDeps } from "../src/capture/CaptureScreen";
import type { ExtractionEvents } from "../src/extraction/connect";
import type { SpeechModule } from "../src/extraction/transcript-source";
import { startSync } from "../src/sync/start-sync";
import { ThemeProvider } from "../src/theme";
import { openNodeDb, type NodeDb } from "./support/node-db";
import { createSyncServer } from "./support/sync-server";

jest.setTimeout(30_000);

const NOW = 1_800_000_000_000;
const OLD_NOTES = "Half the bearings done. Lockout tag 4471.";
const order: WorkOrder = {
  id: "wo-1",
  title: "Lubricate press bearings",
  status: "open",
  site: "Plant A",
  asset: "Press 2",
  notes: OLD_NOTES,
  transcript: "",
  partsUsed: [],
  followUps: [],
  sample: true,
  seq: 1,
  createdAt: NOW,
  updatedAt: NOW,
};
const [first, second] = TRANSCRIPT_FIXTURES as [
  (typeof TRANSCRIPT_FIXTURES)[number],
  (typeof TRANSCRIPT_FIXTURES)[number],
];

/** A session with the extraction API. Its socket stays silent until the test answers. */
type Session = ExtractionEvents & { sent: { type: string; text?: string }[] };

describe("captures are never lost", () => {
  let dir: string;
  let db: NodeDb;
  let model: AppModel;
  let server: ReturnType<typeof createSyncServer>;
  let sessions: Session[];
  let apiDown: boolean;
  let setNet: (up: boolean) => void;
  let stopSync: () => void;
  let ids: number;

  type Listener<E> = ((e: E) => void) | undefined;
  let speech: {
    result: Listener<{ isFinal: boolean; transcript: string }>;
    end: Listener<void>;
    error: Listener<{ error: string; message: string }>;
    stops: number;
  };

  const speechModule: SpeechModule = {
    start: () => {},
    stop: () => void speech.stops++,
    supportsOnDevice: () => true,
    requestPermissions: async () => true,
    onResult: (l) => {
      speech.result = l;
      return { remove: () => (speech.result = undefined) };
    },
    onEnd: (l) => {
      speech.end = l;
      return { remove: () => (speech.end = undefined) };
    },
    onError: (l) => {
      speech.error = l;
      return { remove: () => (speech.error = undefined) };
    },
  };

  function boot() {
    model = createAppModel({ db, clock: fixedClock(NOW), newId: () => `id-${++ids}` });
    const sync = startSync({
      store: model.syncStore,
      baseUrl: "http://sync",
      transport: server.transport,
      timers: { setTimeout: () => 0, clearTimeout: () => {} },
      onEvent: model.onSyncEvent,
      appState: { addEventListener: () => ({ remove: () => {} }) },
      netInfo: {
        addEventListener: (listener) => {
          setNet = (up) => {
            server.setDown(!up);
            listener({ isConnected: up });
          };
          return () => {};
        },
      },
    });
    model.bindEngine(sync.engine);
    stopSync = sync.stop;
    return sync.engine.requestSync();
  }

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "capture-"));
    db = openNodeDb(join(dir, "app.db"));
    server = createSyncServer(fixedClock(NOW), [order]);
    sessions = [];
    apiDown = false;
    ids = 0;
    speech = { result: undefined, end: undefined, error: undefined, stops: 0 };
    await boot();
  });
  afterEach(() => {
    stopSync();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const settle = () => act(async () => new Promise<void>((r) => setTimeout(r, 5)));
  const deps = (platform: string): CaptureDeps => ({
    connect: (_config, events) => {
      const session: Session = { ...events, sent: [] };
      sessions.push(session);
      if (apiDown) {
        setTimeout(() => {
          events.onError(new Error("extraction stream failed: 503"));
          events.onClose();
        }, 0);
      }
      return { send: (f) => session.sent.push(f), close: () => {} };
    },
    timers: { setTimeout: () => 0, clearTimeout: () => {} },
    env: { apiUrl: "https://api.test", platform, dev: false },
    loadSpeech: async () => speechModule,
  });
  const show = (platform = "web") =>
    render(
      <ThemeProvider storage={{ get: () => "light", set: () => {} }}>
        <AppContext.Provider value={model}>
          <CaptureScreen deps={deps(platform)} />
        </AppContext.Provider>
      </ThemeProvider>,
    );
  const press = async (name: string | RegExp) => {
    await act(async () => fireEvent.press(screen.getAllByRole("button", { name })[0]!));
    await settle();
  };
  const play = (f = first) => press(new RegExp(`Play ${f.title}`));
  const has = (name: string) => screen.queryByRole("button", { name }) !== null;
  const stored = () => {
    const row = db.all("SELECT value FROM meta WHERE key = 'capture_queue'")[0];
    const queue = JSON.parse((row as { value: string } | undefined)?.value ?? "[]");
    return (queue as { finals: string[] }[]).map((q) => q.finals.join(" "));
  };
  const textOf = (f: typeof first) => finalTexts(f).join(" ");
  const answer = (fields: Partial<Record<"title" | "status" | "notes", string>>) =>
    act(async () => {
      const session = sessions.at(-1)!;
      for (const [name, value] of Object.entries(fields)) {
        session.onFrame({ type: "field", name, value, confidence: 1, evidence: "e" } as never);
      }
      session.onFrame({ type: "done", latencyMs: 1, calls: 1, repairs: 0 });
    });
  const local = () => model.local.getState().orders[0]!;
  const say = (transcript: string, isFinal = true) =>
    act(async () => speech.result?.({ isFinal, transcript }));

  describe("the queue", () => {
    it("keeps every capture when the API is down on reconnect, and stops after one failure", async () => {
      model.setOffline(true);
      await show();
      await play(first);
      await play(second);
      await play(first);
      apiDown = true;
      await act(async () => model.setOffline(false));
      await settle();
      await settle();
      expect(sessions).toHaveLength(1);
      expect(stored()).toEqual([textOf(first), textOf(second), textOf(first)]);
      expect(screen.getByText("Failed: extraction stream failed: 503")).toBeTruthy();

      apiDown = false;
      await press("Retry");
      expect(sessions).toHaveLength(2);
      await answer({ title: "From the retry" });
      expect(stored()).toHaveLength(3);
      await press("Accept");
      expect(local().title).toBe("From the retry");
      expect(stored()).toEqual([textOf(second), textOf(first)]);
      expect(sessions).toHaveLength(3);
    });

    it("tries again by itself after the next reconnect", async () => {
      model.setOffline(true);
      await show();
      await play();
      apiDown = true;
      await act(async () => model.setOffline(false));
      await settle();
      expect(sessions).toHaveLength(1);
      apiDown = false;
      await act(async () => model.setOffline(true));
      await act(async () => model.setOffline(false));
      await settle();
      expect(sessions).toHaveLength(2);
    });

    it("lets the user throw away a capture that keeps failing, and moves on", async () => {
      model.setOffline(true);
      await show();
      await play(first);
      await play(second);
      apiDown = true;
      await act(async () => model.setOffline(false));
      await settle();
      apiDown = false;
      await press("Discard");
      expect(stored()).toEqual([textOf(second)]);
      expect(sessions).toHaveLength(2);
    });

    it("still holds a capture that was in review when the app closed", async () => {
      const { unmount } = await show();
      await play();
      await answer({ title: "Not accepted yet" });
      expect(has("Accept")).toBe(true);
      await unmount();
      stopSync();
      await boot();
      await show();
      await settle();
      expect(stored()).toEqual([textOf(first)]);
      await answer({ title: "Second look" });
      expect(has("Accept")).toBe(true);
    });

    it("keeps an online capture whose extraction fails", async () => {
      apiDown = true;
      await show();
      await play();
      expect(stored()).toEqual([textOf(first)]);
      expect(has("Retry")).toBe(true);
    });

    it("queues a capture played during a review instead of replacing the review", async () => {
      await show();
      await play(first);
      await answer({ title: "In review" });
      await act(async () => fireEvent.changeText(screen.getByTestId("field-title"), "My words"));
      await play(second);
      expect(sessions).toHaveLength(1);
      expect(screen.getByDisplayValue("My words")).toBeTruthy();
      await press("Accept");
      expect(local().title).toBe("My words");
      expect(stored()).toEqual([textOf(second)]);
      expect(sessions).toHaveLength(2);
    });
  });

  describe("offline paths", () => {
    it("a network drop alone puts the app offline, and a capture is queued", async () => {
      await act(async () => setNet(false));
      expect(model.view.getState().offline).toBe(true);
      await show();
      await play();
      expect(sessions).toHaveLength(0);
      expect(stored()).toEqual([textOf(first)]);
      expect(screen.getAllByText(QUEUED_LABEL).length).toBeGreaterThan(0);
      await act(async () => setNet(true));
      await settle();
      expect(model.view.getState().offline).toBe(false);
      expect(sessions).toHaveLength(1);
    });

    it("a pull that finishes after the switch went off line does not turn it back", async () => {
      model.setOffline(true);
      model.onSyncEvent({ type: "idle" });
      expect(model.view.getState().offline).toBe(true);
    });

    it("offline dictation is stored as it is spoken and extracted on reconnect", async () => {
      model.setOffline(true);
      await show("ios");
      await press("Dictate on this device");
      await say("Replaced the seal");
      expect(stored()).toEqual(["Replaced the seal"]);
      await say("on pump nine");
      await say("and", false);
      await act(async () => speech.end?.());
      expect(sessions).toHaveLength(0);
      expect(stored()).toEqual(["Replaced the seal on pump nine and"]);
      expect(screen.queryByText(/^Failed/)).toBeNull();
      expect(screen.getAllByText("On-device dictation").length).toBeGreaterThan(0);

      await act(async () => model.setOffline(false));
      await settle();
      expect(sessions).toHaveLength(1);
      expect(sessions[0]!.sent.filter((f) => f.type === "final").map((f) => f.text)).toEqual([
        "Replaced the seal",
        "on pump nine",
        "and",
      ]);
      await answer({ notes: "Replaced the seal on pump nine." });
      await press("Accept");
      expect(local().transcript).toBe("Replaced the seal on pump nine and");
    });

    it("keeps listening and storing when the connection fails in the middle of a dictation", async () => {
      await show("ios");
      await press("Dictate on this device");
      expect(sessions).toHaveLength(1);
      await say("Bearing two is");
      await act(async () => sessions[0]!.onError(new Error("extraction socket error")));
      await say("worn out");
      expect(has("Retry")).toBe(false);
      await act(async () => speech.end?.());
      expect(stored()).toEqual(["Bearing two is worn out"]);
      await press("Retry");
      expect(sessions[1]!.sent.map((f) => f.type)).toEqual(["start", "final", "final", "end"]);
    });

    it("streams an online dictation as it is spoken", async () => {
      await show("ios");
      await press("Dictate on this device");
      await say("All good", false);
      await say("All good here");
      await act(async () => speech.end?.());
      expect(sessions[0]!.sent.map((f) => f.type)).toEqual(["start", "partial", "final", "end"]);
      expect(speech.result).toBeUndefined();
    });

    it("a dictation started after a failed capture is extracted at once, and the failed one follows", async () => {
      apiDown = true;
      await show("ios");
      await play();
      apiDown = false;
      await press("Dictate on this device");
      await say("Second try");
      await act(async () => speech.end?.());
      expect(sessions).toHaveLength(2);
      expect(stored()).toEqual([textOf(first), "Second try"]);
      await answer({ title: "Second" });
      await press("Accept");
      expect(stored()).toEqual([textOf(first)]);
      expect(sessions).toHaveLength(3);
    });

    it("stores what was said when speech recognition fails", async () => {
      await show("ios");
      await press("Dictate on this device");
      await say("Belt is", false);
      await act(async () => speech.error?.({ error: "audio", message: "microphone lost" }));
      expect(stored()).toEqual(["Belt is"]);
      expect(screen.getByText("Failed: audio: microphone lost")).toBeTruthy();
    });
  });

  describe("review", () => {
    it("Discard clears the review, writes nothing and lets the next capture run", async () => {
      await show();
      await play(first);
      await answer({ title: "Unwanted" });
      await play(second);
      await press("Discard");
      expect(stored()).toEqual([textOf(second)]);
      expect(screen.queryByText("Unwanted")).toBeNull();
      expect(sessions).toHaveLength(2);
      await answer({ title: "Wanted" });
      await press("Discard");
      expect(has("Accept")).toBe(false);
      expect(screen.queryByTestId("field-title")).toBeNull();
      expect(screen.getByText("No fields yet")).toBeTruthy();
      expect(local().title).toBe(order.title);
      expect(stored()).toEqual([]);
    });

    it("shows the current values and keeps the current notes above the new ones", async () => {
      await show();
      await play();
      await answer({ title: "Fan motor", status: "done", notes: "Replaced the fan motor." });
      expect(screen.getByText(`Now: ${order.title}`)).toBeTruthy();
      expect(screen.getByText("Now: Open")).toBeTruthy();
      expect(screen.getByText(`Kept above the new notes: ${OLD_NOTES}`)).toBeTruthy();
      await press("Accept");
      expect(local().notes).toBe(`${OLD_NOTES}\nReplaced the fan motor.`);
      expect(local().transcript).toBe(textOf(first));
      expect(screen.getByText(`Saved 4 changes to ${order.title}`)).toBeTruthy();
    });

    it("replaces the notes only when asked, and says so", async () => {
      await show();
      await play();
      await answer({ notes: "Replaced the fan motor." });
      await press("Replace current notes");
      expect(screen.getByText(`Will be replaced: ${OLD_NOTES}`)).toBeTruthy();
      await press("Accept");
      expect(local().notes).toBe("Replaced the fan motor.");
    });

    it("adds a second transcript below the first and does not repeat notes already there", async () => {
      await show();
      await play(first);
      await answer({ notes: OLD_NOTES });
      expect(screen.getByText("Already in the notes")).toBeTruthy();
      await press("Accept");
      await play(second);
      await answer({});
      await press("Accept");
      expect(local().notes).toBe(OLD_NOTES);
      expect(local().transcript).toBe(`${textOf(first)}\n${textOf(second)}`);
    });
  });
});
