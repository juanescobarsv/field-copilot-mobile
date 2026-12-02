import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReactElement } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { fixedClock, type SyncEngine, type WorkOrder } from "@field/shared";
import { AppContext } from "../src/app-context";
import {
  BLOCKED_AFTER,
  createAppModel,
  matchesQuery,
  pillFor,
  type AppModel,
} from "../src/app-model";
import RecordsScreen from "../src/app/(tabs)/records";
import SyncLogScreen from "../src/app/(tabs)/sync-log";
import RecordDetail from "../src/app/records/[id]";
import { ThemeProvider, type ThemeStorage } from "../src/theme";
import { openNodeDb, type NodeDb } from "./support/node-db";

const mockParam = { id: "wo-1" };
const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ id: mockParam.id }),
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
}));

jest.setTimeout(30_000);

const START = 5_000_000;
const storage: ThemeStorage = { get: () => "light", set: () => {} };

const order = (id: string, over: Partial<WorkOrder>): WorkOrder => ({
  id,
  title: "t",
  status: "open",
  site: "s",
  asset: "a",
  notes: "n",
  transcript: "",
  partsUsed: [],
  followUps: [],
  sample: true,
  seq: 1,
  createdAt: START,
  updatedAt: START,
  ...over,
});

const ORDERS = [
  order("wo-1", {
    title: "Replace conveyor belt",
    site: "Plant A",
    asset: "Conveyor 3",
    notes: "belt frayed",
    seq: 1,
  }),
  order("wo-2", {
    title: "Inspect valve",
    site: "Warehouse",
    asset: "Boiler 1",
    notes: "check gasket",
    seq: 2,
  }),
];

const hlc = (wall: number, node: string, counter = 0) => ({ wall, counter, node });

describe("matchesQuery", () => {
  const wo = ORDERS[0]!;
  it.each([
    ["title", "conveyor belt"],
    ["site", "plant a"],
    ["asset", "CONVEYOR 3"],
    ["notes", "frayed"],
  ])("matches on %s", (_field, query) => {
    expect(matchesQuery(wo, query)).toBe(true);
  });
  it("rejects a term that is in no field and accepts an empty query", () => {
    expect(matchesQuery(wo, "gasket")).toBe(false);
    expect(matchesQuery(wo, "  ")).toBe(true);
  });
  it("requires every term to match", () => {
    expect(matchesQuery(wo, "plant frayed")).toBe(true);
    expect(matchesQuery(wo, "plant gasket")).toBe(false);
  });
});

describe("app model and screens", () => {
  let dir: string;
  let db: NodeDb;
  let model: AppModel;
  let requests: number;
  const engine = (): SyncEngine => ({
    requestSync: async () => {
      requests++;
    },
    setNetOnline: () => {},
    setManualOffline: () => {},
    isOnline: () => true,
    stop: () => {},
  });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "t11-"));
    db = openNodeDb(join(dir, "app.db"));
    let n = 0;
    model = createAppModel({ db, clock: fixedClock(START), newId: () => `id-${++n}` });
    model.syncStore.applyPulled(ORDERS.map((workOrder) => ({ workOrder, registers: {} })));
    model.refresh();
    requests = 0;
    model.bindEngine(engine());
  });
  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const show = (ui: ReactElement) =>
    render(
      <ThemeProvider storage={storage}>
        <AppContext.Provider value={model}>{ui}</AppContext.Provider>
      </ThemeProvider>,
    );

  it("pill text follows outbox and conflict state", () => {
    expect(pillFor(model.view.getState(), "wo-1")).toEqual({ status: "good", label: "Synced" });
    model.editField("wo-1", "title", "A");
    model.editField("wo-1", "notes", "B");
    expect(pillFor(model.view.getState(), "wo-1")).toEqual({
      status: "warning",
      label: "Pending 2",
    });
    expect(pillFor(model.view.getState(), "wo-2").label).toBe("Synced");
    model.syncStore.ack(["id-2", "id-3"]);
    model.refresh();
    expect(pillFor(model.view.getState(), "wo-1").label).toBe("Synced");
    model.syncStore.addConflicts(
      [
        {
          workOrderId: "wo-1",
          field: "title",
          winnerMutationId: "w",
          loserMutationId: "l",
          loserNode: model.local.getState().nodeId,
        },
      ],
      [],
    );
    model.refresh();
    expect(pillFor(model.view.getState(), "wo-1")).toEqual({
      status: "serious",
      label: "Conflict",
    });
  });

  it("every edit asks the engine to sync", () => {
    model.editField("wo-1", "title", "A");
    model.editField("wo-1", "notes", "B");
    expect(requests).toBe(2);
  });

  it("Records lists rows with the Sample badge and narrows by search", async () => {
    await show(<RecordsScreen />);
    expect(screen.getByText("Replace conveyor belt")).toBeTruthy();
    expect(screen.getByText("Inspect valve")).toBeTruthy();
    expect(screen.getAllByText("Sample")).toHaveLength(2);
    expect(screen.getAllByText("Synced")).toHaveLength(2);
    await fireEvent.changeText(screen.getByLabelText("Search records"), "gasket");
    expect(screen.queryByText("Replace conveyor belt")).toBeNull();
    expect(screen.getByText("Inspect valve")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Search records"), "zzz");
    expect(screen.getByText("No records match")).toBeTruthy();
  });

  it("shows a skeleton before the first sync and an empty state after it", async () => {
    db.run("DELETE FROM work_orders");
    model.refresh();
    model.view.setState({ initialSync: "pending" });
    await show(<RecordsScreen />);
    expect(screen.getByTestId("skeleton")).toBeTruthy();
    expect(screen.queryByText("No records yet")).toBeNull();
    await act(async () => model.view.setState({ initialSync: "done" }));
    expect(screen.getByText("No records yet")).toBeTruthy();
    expect(screen.queryByTestId("skeleton")).toBeNull();
  });

  it("shows an error state when the first sync failed with nothing local", async () => {
    db.run("DELETE FROM work_orders");
    model.refresh();
    model.view.setState({ initialSync: "failed", lastError: "boom" });
    await show(<RecordsScreen />);
    expect(screen.getByText("Cannot reach the server")).toBeTruthy();
  });

  it("detail shows the record with its pill, and a not-found state once synced", async () => {
    mockParam.id = "wo-1";
    const first = await show(<RecordDetail />);
    expect(screen.getByText("Replace conveyor belt")).toBeTruthy();
    expect(screen.getByText("Synced")).toBeTruthy();
    await first.unmount();
    mockParam.id = "missing";
    model.view.setState({ initialSync: "pending" });
    const second = await show(<RecordDetail />);
    expect(screen.queryByText("Record not found")).toBeNull();
    expect(screen.getByTestId("skeleton")).toBeTruthy();
    await second.unmount();
    model.view.setState({ initialSync: "done" });
    await show(<RecordDetail />);
    expect(screen.getByText("Record not found")).toBeTruthy();
  });

  it("Sync log surfaces a blocked queue after repeated failures and clears on idle", async () => {
    model.editField("wo-1", "title", "A");
    await show(<SyncLogScreen />);
    expect(screen.queryByText("Sync is blocked")).toBeNull();
    for (let attempt = 1; attempt <= BLOCKED_AFTER; attempt++) {
      await act(async () =>
        model.onSyncEvent({
          type: "retry",
          attempt,
          delayMs: 1000,
          error: "sync request failed: 400",
        }),
      );
    }
    expect(screen.getByText("Sync is blocked")).toBeTruthy();
    expect(screen.getByText(/1 change waiting/)).toBeTruthy();
    expect(screen.getAllByText(/sync request failed: 400/).length).toBeGreaterThan(0);
    await act(async () => model.onSyncEvent({ type: "idle" }));
    expect(screen.queryByText("Sync is blocked")).toBeNull();
  });

  it("Sync log lists a conflict with field, winner, loser, both HLCs and the rule", async () => {
    model.syncStore.addConflicts(
      [
        {
          workOrderId: "wo-1",
          field: "title",
          winnerMutationId: "m-win",
          loserMutationId: "m-lose",
          loserNode: "node-b",
        },
      ],
      [],
    );
    db.run("UPDATE conflict_log SET winner_hlc = ?, loser_hlc = ?", [
      JSON.stringify(hlc(200, "node-a", 1)),
      JSON.stringify(hlc(100, "node-b")),
    ]);
    model.refresh();
    await show(<SyncLogScreen />);
    expect(screen.getByText("wo-1 title")).toBeTruthy();
    expect(screen.getByText(/^winner .* m-win/)).toBeTruthy();
    expect(screen.getByText(/^loser .* m-lose/)).toBeTruthy();
    expect(screen.getByText(/200:1:node-a/)).toBeTruthy();
    expect(screen.getByText(/100:0:node-b/)).toBeTruthy();
    expect(screen.getByText(/Higher HLC wins/)).toBeTruthy();
  });

  it("Sync log lists events newest first", async () => {
    model.onSyncEvent({ type: "pull", records: 2, cursor: 9 });
    model.onSyncEvent({ type: "idle" });
    await show(<SyncLogScreen />);
    const texts = screen.getAllByTestId("sync-event").map((n) => String(n.props.children));
    expect(texts).toHaveLength(2);
    expect(texts[0]).toContain("Synced");
    expect(texts[1]).toContain("Pulled 2 records");
  });

  it("fills conflict HLCs from the pushed batch and from pulled registers", () => {
    const loser = {
      mutationId: "m-lose",
      workOrderId: "wo-1",
      field: "title" as const,
      hlc: hlc(100, "node-b"),
      op: "set" as const,
      value: "x",
    };
    model.syncStore.addConflicts(
      [
        {
          workOrderId: "wo-1",
          field: "title",
          winnerMutationId: "m-win",
          loserMutationId: "m-lose",
          loserNode: "node-b",
        },
      ],
      [loser],
    );
    model.refresh();
    expect(model.view.getState().conflicts[0]?.loserHlc).toEqual(hlc(100, "node-b"));
    expect(model.view.getState().conflicts[0]?.winnerHlc).toBeNull();
    model.syncStore.applyPulled([
      {
        workOrder: ORDERS[0]!,
        registers: {
          title: {
            field: "title",
            byNode: { "node-a": { hlc: hlc(200, "node-a"), mutationId: "m-win", value: "y" } },
          },
        },
      },
    ]);
    model.refresh();
    expect(model.view.getState().conflicts[0]?.winnerHlc).toEqual(hlc(200, "node-a"));
  });
});
