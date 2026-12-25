import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { fixedClock, type ServerFrame, type WorkOrder } from "@field/shared";
import { AppContext } from "../src/app-context";
import { createAppModel, type AppModel } from "../src/app-model";
import { CaptureScreen, RECORD_LIST_HEIGHT, type CaptureDeps } from "../src/capture/CaptureScreen";
import { ConfidenceMeter } from "../src/components";
import type { ExtractionConnection, ExtractionEvents } from "../src/extraction/connect";
import { ThemeProvider, type ThemeStorage } from "../src/theme";
import { openNodeDb, type NodeDb } from "./support/node-db";

jest.setTimeout(30_000);

const START = 5_000_000;
const storage: ThemeStorage = { get: () => "light", set: () => {} };

const order: WorkOrder = {
  id: "wo-1",
  title: "Old title",
  status: "open",
  site: "Plant A",
  asset: "RTU 4",
  notes: "old notes",
  transcript: "",
  partsUsed: [],
  followUps: [],
  sample: true,
  seq: 1,
  createdAt: START,
  updatedAt: START,
};

const FRAMES: ServerFrame[] = [
  { type: "field", name: "title", value: "Fan motor", confidence: 0.95, evidence: "fan motor" },
  { type: "field", name: "status", value: "done", confidence: 0.4, evidence: "done" },
  { type: "field", name: "notes", value: "old notes", confidence: 0.9, evidence: "x" },
  { type: "done", latencyMs: 12, calls: 1, repairs: 0 },
];

describe("ConfidenceMeter", () => {
  const meter = (value: number) =>
    render(
      <ThemeProvider storage={storage}>
        <ConfidenceMeter value={value} />
      </ThemeProvider>,
    );

  it("shows a Check label and icon below 0.5, not color alone", async () => {
    await meter(0.3);
    expect(screen.getByText("Check")).toBeTruthy();
    expect(screen.getByTestId("status-icon")).toBeTruthy();
    expect(screen.getByText("Confidence 30%")).toBeTruthy();
  });

  it("shows no Check label at 0.5 and above", async () => {
    await meter(0.5);
    expect(screen.queryByText("Check")).toBeNull();
    expect(screen.getByText("Confidence 50%")).toBeTruthy();
  });
});

describe("CaptureScreen", () => {
  let dir: string;
  let db: NodeDb;
  let model: AppModel;
  let events: ExtractionEvents;
  let sent: unknown[];
  let timers: { fn: () => void; ms: number }[];
  let syncRequests: number;
  const modelOf = () => model;

  let loadSpeech: CaptureDeps["loadSpeech"] = () => Promise.reject(new Error("not used"));
  const deps = (): CaptureDeps => ({
    connect: (_config, e): ExtractionConnection => {
      events = e;
      return { send: (f) => sent.push(f), close: () => undefined };
    },
    timers: { setTimeout: (fn, ms) => timers.push({ fn, ms }), clearTimeout: () => undefined },
    env: { apiUrl: undefined, platform: "web", dev: false },
    loadSpeech: () => loadSpeech(),
  });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "t14-"));
    db = openNodeDb(join(dir, "app.db"));
    let n = 0;
    model = createAppModel({ db, clock: fixedClock(START), newId: () => `id-${++n}` });
    model.syncStore.applyPulled([{ workOrder: order, registers: {} }]);
    model.refresh();
    syncRequests = 0;
    model.bindEngine({
      requestSync: async () => {
        syncRequests++;
      },
      setNetOnline: () => {},
      setManualOffline: () => {},
      isOnline: () => true,
      stop: () => {},
    });
    sent = [];
    timers = [];
    loadSpeech = () => Promise.reject(new Error("not used"));
  });
  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const show = () =>
    render(
      <ThemeProvider storage={storage}>
        <AppContext.Provider value={modelOf()}>
          <CaptureScreen deps={deps()} />
        </AppContext.Provider>
      </ThemeProvider>,
    );

  const emit = (frame: ServerFrame) => act(async () => events.onFrame(frame));
  const outbox = () => db.all("SELECT mutation FROM outbox") as { mutation: string }[];

  it("holds the record list height while the first sync is pending", async () => {
    db.run("DELETE FROM work_orders");
    model.refresh();
    expect(model.local.getState().orders).toHaveLength(0);
    await show();
    expect(screen.getByTestId("skeleton").parent).toHaveStyle({ height: RECORD_LIST_HEIGHT });
    expect(screen.queryByText("No records yet")).toBeNull();
    await act(async () => model.view.setState({ initialSync: "done" }));
    expect(screen.getByText("No records yet")).toBeTruthy();
    expect(screen.queryByTestId("skeleton")).toBeNull();
  });

  it("shows no loading rows while offline, because no sync is coming", async () => {
    db.run("DELETE FROM work_orders");
    model.refresh();
    model.view.setState({ offline: true });
    await show();
    expect(screen.getByText("No records yet")).toBeTruthy();
    expect(screen.queryByTestId("skeleton")).toBeNull();
  });

  it("labels the source as a transcript fixture and fills fields with confidence and evidence", async () => {
    await show();
    await act(async () => fireEvent.press(screen.getByRole("button", { name: /Play Condenser/ })));
    expect(screen.getAllByText("Transcript fixture").length).toBeGreaterThan(0);
    expect(timers.length).toBeGreaterThan(0);
    await emit(FRAMES[0]!);
    expect(screen.getByText("Fan motor")).toBeTruthy();
    expect(screen.getByText('Evidence: "fan motor"')).toBeTruthy();
    expect(screen.getByText("Confidence 95%")).toBeTruthy();
    await emit(FRAMES[1]!);
    expect(screen.getByText("Check")).toBeTruthy();
  });

  it("accept writes one mutation per changed field and none for unchanged ones", async () => {
    await show();
    await act(async () => fireEvent.press(screen.getByRole("button", { name: /Play Condenser/ })));
    for (const f of FRAMES) await emit(f);
    await act(async () => fireEvent.changeText(screen.getByLabelText("Title"), "My title"));
    expect(outbox()).toHaveLength(0);
    await act(async () => fireEvent.press(screen.getByRole("button", { name: "Accept" })));
    const fields = outbox().map((r) => JSON.parse(String(r.mutation)).field);
    expect(fields.sort()).toEqual(["status", "title", "transcript"]);
    const local = model.local.getState().orders[0]!;
    expect(local.title).toBe("My title");
    expect(local.status).toBe("done");
    expect(local.notes).toBe("old notes");
    expect(syncRequests).toBeGreaterThan(0);
    expect(screen.getByText("Saved 3 changes to Old title")).toBeTruthy();
  });

  it("does not offer accept before the stream is done", async () => {
    await show();
    await act(async () => fireEvent.press(screen.getByRole("button", { name: /Play Condenser/ })));
    await emit(FRAMES[0]!);
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    await emit(FRAMES[3]!);
    expect(screen.getByRole("button", { name: "Accept" })).toBeTruthy();
  });

  it("shows the error and no review when extraction fails", async () => {
    await show();
    await act(async () => fireEvent.press(screen.getByRole("button", { name: /Play Condenser/ })));
    await emit({ type: "error", code: "extraction_failed", message: "Extraction failed." });
    expect(screen.getByText("Failed: Extraction failed.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
  });

  it("pins the record when playback starts so a sync cannot move Accept", async () => {
    await show();
    await act(async () => fireEvent.press(screen.getByRole("button", { name: /Play Condenser/ })));
    model.syncStore.applyPulled([
      { workOrder: { ...order, id: "wo-0", title: "Pulled first", seq: 0 }, registers: {} },
    ]);
    await act(async () => model.refresh());
    expect(model.local.getState().orders[0]!.id).toBe("wo-0");
    for (const f of FRAMES) await emit(f);
    await act(async () => fireEvent.press(screen.getByRole("button", { name: "Accept" })));
    expect(screen.getByText(/^Saved \d+ changes? to Old title$/)).toBeTruthy();
    const edited = model.local.getState().orders.find((o) => o.id === "wo-1")!;
    expect(edited.title).toBe("Fan motor");
    expect(model.local.getState().orders.find((o) => o.id === "wo-0")!.title).toBe("Pulled first");
  });

  it("shows an error when loading speech fails", async () => {
    loadSpeech = () => Promise.reject(new Error("speech module missing"));
    await render(
      <ThemeProvider storage={storage}>
        <AppContext.Provider value={modelOf()}>
          <CaptureScreen
            deps={{ ...deps(), env: { apiUrl: undefined, platform: "ios", dev: false } }}
          />
        </AppContext.Provider>
      </ThemeProvider>,
    );
    await act(async () =>
      fireEvent.press(screen.getByRole("button", { name: "Dictate on this device" })),
    );
    expect(screen.getByText("Failed: speech module missing")).toBeTruthy();
  });
});
