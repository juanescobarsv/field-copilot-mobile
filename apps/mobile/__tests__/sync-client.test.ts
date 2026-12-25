import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  fixedClock,
  type Mutation,
  type PullResponse,
  type PushResponse,
  type SyncTransport,
  type WorkOrder,
} from "@field/shared";
import { createAppModel, pillFor } from "../src/app-model";
import { readOutbox, readWorkOrders } from "../src/db/schema";
import { createLocalStore } from "../src/store/local-store";
import { createSqliteSyncStore } from "../src/sync/sqlite-sync-store";
import { startSync, type AppStateLike, type NetInfoLike } from "../src/sync/start-sync";
import { openNodeDb, type NodeDb } from "./support/node-db";

const START = 1_000_000;

const seeded: WorkOrder = {
  id: "wo-1",
  title: "Seeded",
  status: "open",
  site: "Plant 4",
  asset: "Pump A",
  notes: "",
  transcript: "",
  partsUsed: [],
  followUps: [],
  sample: true,
  seq: 7,
  createdAt: START,
  updatedAt: START,
};

function fakeServer() {
  const pushed: Mutation[][] = [];
  let pullCalls = 0;
  const transport: SyncTransport = {
    async push(mutations): Promise<PushResponse> {
      pushed.push(mutations);
      return {
        acks: mutations.map((m) => ({ mutationId: m.mutationId, status: "applied" as const })),
        conflicts: [
          {
            workOrderId: "wo-1",
            field: "title",
            winnerMutationId: "w",
            loserMutationId: mutations[0]?.mutationId ?? "l",
            loserNode: "other",
          },
        ],
      };
    },
    async pull(cursor): Promise<PullResponse> {
      pullCalls++;
      return cursor === 0
        ? { records: [{ workOrder: seeded, registers: {} }], cursor: 7 }
        : { records: [], cursor };
    },
  };
  return { transport, pushed, pulls: () => pullCalls };
}

describe("sqlite sync store and triggers", () => {
  let dir: string;
  let db: NodeDb;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "t09-"));
    db = openNodeDb(join(dir, "app.db"));
  });
  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("first launch pulls the seed, then drains an edit and logs the conflict", async () => {
    const clock = fixedClock(START);
    let n = 0;
    const local = createLocalStore({ db, clock, newId: () => `id-${++n}` });
    const store = createSqliteSyncStore(db, () => clock.now());
    const server = fakeServer();
    const listeners: ((s: { isConnected: boolean | null }) => void)[] = [];
    const netInfo: NetInfoLike = {
      addEventListener: (l) => {
        listeners.push(l);
        return () => {};
      },
    };
    const appState: AppStateLike = { addEventListener: () => ({ remove: () => {} }) };
    const { engine } = startSync({
      store,
      baseUrl: "http://x",
      netInfo,
      appState,
      timers: { setTimeout: () => 0, clearTimeout: () => {} },
      transport: server.transport,
    });
    await engine.requestSync();
    local.reload();
    expect(local.getState().orders.map((o) => o.title)).toEqual(["Seeded"]);
    expect(store.getCursor()).toBe(7);

    local.editField("wo-1", "title", "Edited");
    expect(readOutbox(db)).toHaveLength(1);
    listeners[0]?.({ isConnected: false });
    await engine.requestSync();
    expect(server.pushed).toHaveLength(0);
    listeners[0]?.({ isConnected: true });
    await engine.requestSync();
    expect(server.pushed).toHaveLength(1);
    expect(readOutbox(db)).toHaveLength(0);
    expect(db.all("SELECT loser_node FROM conflict_log")).toEqual([{ loser_node: "other" }]);
  });

  it("keeps an unacked edit on top of a pulled row", async () => {
    const clock = fixedClock(START);
    let n = 0;
    const local = createLocalStore({ db, clock, newId: () => `id-${++n}` });
    const store = createSqliteSyncStore(db, () => clock.now());
    store.applyPulled([{ workOrder: seeded, registers: {} }]);
    local.reload();
    local.editField("wo-1", "title", "Mine");
    store.applyPulled([{ workOrder: { ...seeded, title: "Server", seq: 9 }, registers: {} }]);
    expect(readWorkOrders(db)[0]?.title).toBe("Mine");
    expect(readOutbox(db)).toHaveLength(1);
  });

  it("acks only the named mutations and leaves the rest queued", () => {
    const clock = fixedClock(START);
    let n = 0;
    const local = createLocalStore({ db, clock, newId: () => `id-${++n}` });
    const store = createSqliteSyncStore(db, () => clock.now());
    store.applyPulled([{ workOrder: seeded, registers: {} }]);
    local.reload();
    const first = local.editField("wo-1", "title", "A");
    const second = local.editField("wo-1", "notes", "B");
    const third = local.editField("wo-1", "site", "C");
    store.ack([first.mutationId, "unknown-id"]);
    expect(readOutbox(db).map((m) => m.mutationId)).toEqual([second.mutationId, third.mutationId]);
    store.ack([second.mutationId, third.mutationId]);
    expect(readOutbox(db)).toEqual([]);
  });

  it("sets a refused edit aside until the same field is edited again", () => {
    const clock = fixedClock(START);
    let n = 0;
    const model = createAppModel({ db, clock, newId: () => `id-${++n}` });
    model.syncStore.applyPulled([{ workOrder: seeded, registers: {} }]);
    model.refresh();
    const refused = model.editField("wo-1", "title", "Refused");
    model.editField("wo-1", "notes", "Fine");
    model.syncStore.setAside(refused, "400 validation_error");
    model.onSyncEvent({
      type: "rejected",
      workOrderId: "wo-1",
      field: "title",
      error: "400 validation_error",
    });
    expect(readOutbox(db).map((m) => "value" in m && m.value)).toEqual(["Fine"]);
    expect(db.all("SELECT reason FROM set_aside")).toEqual([{ reason: "400 validation_error" }]);
    model.syncStore.ack(readOutbox(db).map((m) => m.mutationId));
    model.refresh();
    expect(pillFor(model.view.getState(), "wo-1")).toEqual({
      status: "serious",
      label: "Not synced",
    });
    expect(model.view.getState().events[0]?.text).toContain("title");

    const again = model.editField("wo-1", "title", "Accepted");
    model.syncStore.ack([again.mutationId]);
    model.refresh();
    expect(pillFor(model.view.getState(), "wo-1").label).toBe("Synced");
  });

  it("replaces characters the server cannot store when an edit is saved", () => {
    const clock = fixedClock(START);
    let n = 0;
    const local = createLocalStore({ db, clock, newId: () => `id-${++n}` });
    createSqliteSyncStore(db, () => clock.now()).applyPulled([
      { workOrder: seeded, registers: {} },
    ]);
    local.editField("wo-1", "title", "Fan \ud83d");
    expect(readWorkOrders(db)[0]?.title).toBe("Fan \ufffd");
    expect(readOutbox(db)[0]).toMatchObject({ value: "Fan \ufffd" });
  });
});
