import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReactElement } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import {
  TRANSCRIPT_FIXTURES,
  finalTexts,
  fixedClock,
  type Mutation,
  type SyncEngine,
  type WorkOrder,
} from "@field/shared";
import { AppContext } from "../src/app-context";
import { DEVICE_B_NODE, createAppModel, pillFor, type AppModel } from "../src/app-model";
import RecordsScreen from "../src/app/(tabs)/records";
import SyncLogScreen from "../src/app/(tabs)/sync-log";
import RecordDetail from "../src/app/records/[id]";
import { CaptureScreen, QUEUED_LABEL, type CaptureDeps } from "../src/capture/CaptureScreen";
import { OfflineSwitch } from "../src/components";
import { DEMO_PUSH_REFUSED } from "../src/demo";
import type { ExtractionConnection, ExtractionEvents } from "../src/extraction/connect";
import { ThemeProvider, type ThemeStorage } from "../src/theme";
import { openNodeDb, type NodeDb } from "./support/node-db";

jest.mock("expo-router", () => ({
  Link: jest.requireActual<typeof import("react-native")>("react-native").Text,
  useLocalSearchParams: () => ({ id: "wo-1" }),
  useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
}));

jest.setTimeout(30_000);

const START = 5_000_000;
const storage: ThemeStorage = { get: () => "light", set: () => {} };
const order: WorkOrder = {
  id: "wo-1",
  title: "Old title",
  status: "open",
  site: "Plant A",
  asset: "RTU 4",
  notes: "n",
  transcript: "",
  partsUsed: [],
  followUps: [],
  sample: true,
  seq: 1,
  createdAt: START,
  updatedAt: START,
};
const hlc = (wall: number, node: string) => ({ wall, counter: 0, node });

describe("offline capture and conflicts", () => {
  let dir: string;
  let db: NodeDb;
  let model: AppModel;
  let pushed: Mutation[];
  let manualOffline: boolean[];
  let connects: number;
  let events: ExtractionEvents;
  let sent: unknown[];
  let netUp: boolean;

  const engine = (): SyncEngine => ({
    requestSync: async () => {},
    setNetOnline: () => {},
    setManualOffline: (v) => manualOffline.push(v),
    isOnline: () => netUp && manualOffline.at(-1) !== true,
    stop: () => {},
  });
  const deps = (): CaptureDeps => ({
    connect: (_c, e): ExtractionConnection => {
      connects++;
      events = e;
      return { send: (f) => sent.push(f), close: () => {} };
    },
    timers: { setTimeout: () => 0, clearTimeout: () => {} },
    env: { apiUrl: undefined, platform: "web", dev: false },
    loadSpeech: () => Promise.reject(new Error("unused")),
  });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "t15-"));
    db = openNodeDb(join(dir, "app.db"));
    let n = 0;
    pushed = [];
    manualOffline = [];
    sent = [];
    connects = 0;
    netUp = true;
    model = createAppModel({
      db,
      clock: fixedClock(START),
      newId: () => `id-${++n}`,
      remotePush: async (m) => void pushed.push(...m),
    });
    model.syncStore.applyPulled([{ workOrder: order, registers: {} }]);
    model.refresh();
    model.bindEngine(engine());
  });
  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const show = (ui: ReactElement, m: AppModel = model) =>
    render(
      <ThemeProvider storage={storage}>
        <AppContext.Provider value={m}>{ui}</AppContext.Provider>
      </ThemeProvider>,
    );
  const press = (name: string | RegExp) =>
    act(async () => fireEvent.press(screen.getByRole("button", { name })));
  const fixture = TRANSCRIPT_FIXTURES[0]!;
  const play = () => press(new RegExp(`Play ${fixture.title}`));

  it("the switch drives the engine and the view", async () => {
    await show(<OfflineSwitch />);
    expect(screen.getByRole("switch", { name: "Offline mode" })).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByRole("switch")));
    expect(model.view.getState().offline).toBe(true);
    await act(async () => fireEvent.press(screen.getByRole("switch")));
    expect(manualOffline).toEqual([true, false]);
    expect(model.view.getState().offline).toBe(false);
  });

  it("offline play queues the transcript and opens no connection", async () => {
    model.setOffline(true);
    await show(<CaptureScreen deps={deps()} />);
    await play();
    expect(connects).toBe(0);
    expect(screen.getAllByText(QUEUED_LABEL).length).toBeGreaterThan(0);
    expect(model.view.getState().queued).toHaveLength(1);
    expect(model.view.getState().queued[0]?.finals).toEqual(finalTexts(fixture));
  });

  it("the queue survives a restart", () => {
    model.queueCapture({ targetId: "wo-1", fixtureId: fixture.id, finals: ["a"] });
    const again = createAppModel({ db, clock: fixedClock(START), newId: () => "x" });
    expect(again.view.getState().queued).toEqual([
      { id: "id-2", targetId: "wo-1", fixtureId: fixture.id, finals: ["a"] },
    ]);
  });

  it("reconnect extracts the queued transcript and opens review", async () => {
    model.setOffline(true);
    await show(<CaptureScreen deps={deps()} />);
    await play();
    expect(connects).toBe(0);
    await act(async () => model.setOffline(false));
    expect(connects).toBe(1);
    expect(sent).toEqual(
      expect.arrayContaining([
        { type: "start" },
        { type: "final", text: finalTexts(fixture)[0] },
        { type: "end" },
      ]),
    );
    expect(model.view.getState().queued).toHaveLength(1);
    await act(async () =>
      events.onFrame({
        type: "field",
        name: "title",
        value: "New",
        confidence: 0.9,
        evidence: "e",
      }),
    );
    await act(async () => events.onFrame({ type: "done", latencyMs: 1, calls: 1, repairs: 0 }));
    await press("Accept");
    expect(model.view.getState().queued).toHaveLength(0);
  });

  it("turning the switch off while the network is down keeps the queue", async () => {
    model.setOffline(true);
    await show(<CaptureScreen deps={deps()} />);
    await play();
    netUp = false;
    await act(async () => model.setOffline(false));
    expect([model.view.getState().offline, connects, model.view.getState().queued.length]).toEqual([
      true,
      0,
      1,
    ]);
  });

  it("two queued captures run one at a time", async () => {
    model.setOffline(true);
    await show(<CaptureScreen deps={deps()} />);
    await play();
    await press(new RegExp(`Play ${TRANSCRIPT_FIXTURES[1]!.title}`));
    expect(model.view.getState().queued).toHaveLength(2);
    await act(async () => model.setOffline(false));
    expect(connects).toBe(1);
    expect(screen.getAllByText(QUEUED_LABEL)).toHaveLength(2);
    expect(model.view.getState().queued).toHaveLength(2);
  });

  it("an online play connects at once, shows no queue and is stored until accepted", async () => {
    await show(<CaptureScreen deps={deps()} />);
    await play();
    expect(connects).toBe(1);
    expect(screen.queryByText(QUEUED_LABEL)).toBeNull();
    expect(model.view.getState().queued.map((q) => q.finals)).toEqual([finalTexts(fixture)]);
  });

  it("Records says offline instead of loading when no records exist yet", async () => {
    const empty = createAppModel({
      db: openNodeDb(join(dir, "b.db")),
      clock: fixedClock(START),
      newId: () => "e",
    });
    await show(<RecordsScreen />, empty);
    expect(screen.queryByText("Offline, no records yet")).toBeNull();
    await act(async () => empty.setOffline(true));
    expect(screen.getByText("Offline, no records yet")).toBeTruthy();
  });

  describe("conflict pill rule", () => {
    const lose = (node: string) =>
      model.syncStore.addConflicts(
        [
          {
            workOrderId: "wo-1",
            field: "status",
            winnerMutationId: "w",
            loserMutationId: `l-${node}`,
            loserNode: node,
          },
        ],
        [],
      );

    it("shows Conflict only when this device lost, and Pending outranks it", () => {
      const mine = model.local.getState().nodeId;
      lose("other");
      model.refresh();
      expect(pillFor(model.view.getState(), "wo-1").label).toBe("Synced");
      lose(mine);
      model.refresh();
      expect(pillFor(model.view.getState(), "wo-1").label).toBe("Conflict");
      model.editField("wo-1", "notes", "x");
      expect(pillFor(model.view.getState(), "wo-1").label).toBe("Pending 1");
    });

    it("opening the record clears it", async () => {
      lose(model.local.getState().nodeId);
      model.refresh();
      expect(pillFor(model.view.getState(), "wo-1").label).toBe("Conflict");
      await show(<RecordDetail />);
      expect(pillFor(model.view.getState(), "wo-1").label).toBe("Synced");
    });
  });

  it("the Sync log names both values of a conflict from a push and a pull", async () => {
    const mine = model.local.getState().nodeId;
    const lost: Mutation = {
      mutationId: "m-lose",
      workOrderId: "wo-1",
      field: "status",
      hlc: hlc(100, mine),
      op: "set",
      value: "blocked",
    };
    model.syncStore.addConflicts(
      [
        {
          workOrderId: "wo-1",
          field: "status",
          winnerMutationId: "m-win",
          loserMutationId: "m-lose",
          loserNode: mine,
        },
      ],
      [lost],
    );
    model.syncStore.applyPulled([
      {
        workOrder: order,
        registers: {
          status: {
            field: "status",
            byNode: {
              [DEVICE_B_NODE]: { hlc: hlc(200, DEVICE_B_NODE), mutationId: "m-win", value: "done" },
            },
          },
        },
      },
    ]);
    model.refresh();
    await show(<SyncLogScreen />);
    expect(screen.getByText(/^winner "done" m-win/)).toBeTruthy();
    expect(screen.getByText(/^loser "blocked" m-lose/)).toBeTruthy();
  });

  it("conflict_log lookups by mutation id use indexes", () => {
    const plan = (col: string) =>
      JSON.stringify(
        db.all(`EXPLAIN QUERY PLAN UPDATE conflict_log SET seen = 1 WHERE ${col} = 'x'`),
      );
    expect(plan("winner_mutation_id")).toContain("conflict_log_winner");
    expect(plan("loser_mutation_id")).toContain("conflict_log_loser");
    expect(plan("work_order_id")).toContain("conflict_log_order");
  });

  it("Simulate edit from device B pushes a status mutation from a second node", async () => {
    await show(<RecordDetail />);
    expect(screen.getByText("Demo control, not a real second device")).toBeTruthy();
    await press("Simulate edit from device B");
    expect(pushed).toHaveLength(1);
    expect(pushed[0]).toMatchObject({
      workOrderId: "wo-1",
      field: "status",
      op: "set",
      value: "in_progress",
      hlc: { node: DEVICE_B_NODE },
    });
    expect(pushed[0]?.hlc.node).not.toBe(model.local.getState().nodeId);
  });

  it("says so when the device B edit is refused, as in the public demo", async () => {
    const refusing = createAppModel({
      db,
      clock: fixedClock(START),
      newId: () => "x",
      remotePush: () => Promise.reject(new Error(DEMO_PUSH_REFUSED)),
    });
    await show(<RecordDetail />, refusing);
    await press("Simulate edit from device B");
    expect(screen.getByText(`Device B edit not sent. ${DEMO_PUSH_REFUSED}`)).toBeTruthy();
  });

  it("the status picker edits status through the outbox", async () => {
    await show(<RecordDetail />);
    await press("Done");
    expect(model.local.getState().orders[0]?.status).toBe("done");
    expect(model.view.getState().pending["wo-1"]).toBe(1);
  });
});
