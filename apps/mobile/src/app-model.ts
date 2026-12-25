import { z } from "zod";
import { createStore, type StoreApi } from "zustand/vanilla";
import {
  HlcSchema,
  type Clock,
  type Hlc,
  type Mutation,
  type SyncEngine,
  type SyncEvent,
  type SyncStore,
  type WorkOrder,
} from "@field/shared";
import { readOutbox } from "./db/schema";
import type { SqlDb } from "./db/sql-db";
import { createSqliteSyncStore } from "./sync/sqlite-sync-store";
import { createLocalStore, type LocalStore } from "./store/local-store";
import type { Status } from "./tokens";

export const BLOCKED_AFTER = 3;
const MAX_EVENTS = 50;

export type ConflictEntry = {
  id: number;
  workOrderId: string;
  field: string;
  itemId: string | null;
  winnerMutationId: string;
  loserMutationId: string;
  loserNode: string;
  winnerHlc: Hlc | null;
  loserHlc: Hlc | null;
  winnerValue: unknown;
  loserValue: unknown;
  seen: boolean;
  rule: string;
};

/** A capture is kept here from the first word until the user accepts or discards it. */
export type QueuedCapture = {
  id: string;
  /** Empty when no record existed yet. */
  targetId: string;
  /** Empty for text dictated on the device. */
  fixtureId: string;
  finals: string[];
};

const QueuedCaptures = z.array(
  z.object({
    id: z.string(),
    targetId: z.string(),
    fixtureId: z.string(),
    finals: z.array(z.string()),
  }),
);

const QUEUE_KEY = "capture_queue";

export type SyncLogEntry = { at: number; kind: SyncEvent["type"]; text: string };

export type ViewState = {
  pending: Record<string, number>;
  /** Work orders with an edit the server refused; it exists only on this device. */
  setAside: string[];
  conflicts: ConflictEntry[];
  events: SyncLogEntry[];
  failures: number;
  lastError: string | null;
  initialSync: "pending" | "done" | "failed";
  offline: boolean;
  demo: boolean;
  nodeId: string;
  queued: QueuedCapture[];
};

export type AppModel = {
  local: LocalStore;
  syncStore: SyncStore;
  view: StoreApi<ViewState>;
  bindEngine(engine: SyncEngine): void;
  requestSync(): void;
  editField: LocalStore["editField"];
  setOffline(offline: boolean): void;
  queueCapture(capture: Omit<QueuedCapture, "id">): QueuedCapture;
  addToCapture(id: string, final: string): void;
  removeCapture(id: string): void;
  markSeen(workOrderId: string): void;
  simulateDeviceB(workOrderId: string, status: string): Promise<void>;
  onSyncEvent(e: SyncEvent): void;
  refresh(): void;
};

const ConflictRow = z.object({
  id: z.number(),
  work_order_id: z.string(),
  field: z.string(),
  item_id: z.string().nullable(),
  winner_mutation_id: z.string(),
  loser_mutation_id: z.string(),
  loser_node: z.string(),
  winner_hlc: z.string().nullable(),
  loser_hlc: z.string().nullable(),
  winner_value: z.string().nullable(),
  loser_value: z.string().nullable(),
  seen: z.number(),
});

const parseValue = (raw: string | null): unknown => (raw === null ? undefined : JSON.parse(raw));

const parseHlc = (raw: string | null): Hlc | null =>
  raw === null ? null : HlcSchema.parse(JSON.parse(raw));

export const RULE_SCALAR = "Higher HLC wins (last writer wins per field)";
export const RULE_ITEM = "Higher HLC wins per list element";

function readConflicts(db: SqlDb): ConflictEntry[] {
  return db
    .all("SELECT * FROM conflict_log ORDER BY id DESC")
    .map((raw) => ConflictRow.parse(raw))
    .map((r) => ({
      id: r.id,
      workOrderId: r.work_order_id,
      field: r.field,
      itemId: r.item_id,
      winnerMutationId: r.winner_mutation_id,
      loserMutationId: r.loser_mutation_id,
      loserNode: r.loser_node,
      winnerHlc: parseHlc(r.winner_hlc),
      loserHlc: parseHlc(r.loser_hlc),
      winnerValue: parseValue(r.winner_value),
      loserValue: parseValue(r.loser_value),
      seen: r.seen === 1,
      rule: r.item_id === null ? RULE_SCALAR : RULE_ITEM,
    }));
}

function describeEvent(e: SyncEvent): string {
  switch (e.type) {
    case "offline":
      return "Offline: changes stay queued";
    case "push":
      return `Pushed ${e.sent}, acked ${e.acked}, conflicts ${e.conflicts}`;
    case "restamped":
      return `Device clock was ahead: ${e.edits} ${e.edits === 1 ? "edit" : "edits"} now use server time`;
    case "rejected":
      return `Server refused ${e.field} on ${e.workOrderId}: ${e.error}`;
    case "pull":
      return `Pulled ${e.records} ${e.records === 1 ? "record" : "records"}, cursor ${e.cursor}`;
    case "retry":
      return `Retry ${e.attempt} in ${e.delayMs / 1000}s: ${e.error}`;
    case "idle":
      return "Synced";
  }
}

export function matchesQuery(order: WorkOrder, query: string): boolean {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const haystack = [order.title, order.site, order.asset, order.notes].join("\n").toLowerCase();
  return terms.every((t) => haystack.includes(t));
}

export function pillFor(view: ViewState, orderId: string): { status: Status; label: string } {
  const pending = view.pending[orderId] ?? 0;
  if (pending > 0) return { status: "warning", label: `Pending ${pending}` };
  if (view.setAside.includes(orderId)) return { status: "serious", label: "Not synced" };
  const lost = view.conflicts.some(
    (c) => c.workOrderId === orderId && !c.seen && c.loserNode === view.nodeId,
  );
  return lost ? { status: "serious", label: "Conflict" } : { status: "good", label: "Synced" };
}

export function pendingTotal(view: ViewState): number {
  return Object.values(view.pending).reduce((a, b) => a + b, 0);
}

export const isBlocked = (view: ViewState): boolean => view.failures >= BLOCKED_AFTER;

export type AppModelDeps = {
  db: SqlDb;
  clock: Clock;
  newId: () => string;
  remotePush?: (mutations: Mutation[]) => Promise<unknown>;
};

export const DEVICE_B_NODE = "device-b-demo";

export function createAppModel({ db, clock, newId, remotePush }: AppModelDeps): AppModel {
  const local = createLocalStore({ db, clock, newId });
  const syncStore = createSqliteSyncStore(db, () => clock.now());
  let engine: SyncEngine | undefined;

  const readView = (): Pick<ViewState, "pending" | "setAside" | "conflicts"> => {
    const pending: Record<string, number> = {};
    for (const m of readOutbox(db)) pending[m.workOrderId] = (pending[m.workOrderId] ?? 0) + 1;
    const setAside = db
      .all("SELECT DISTINCT work_order_id FROM set_aside")
      .map((r) => (r as { work_order_id: string }).work_order_id);
    return { pending, setAside, conflicts: readConflicts(db) };
  };

  const readQueue = (): QueuedCapture[] => {
    const row = db.all("SELECT value FROM meta WHERE key = ?", [QUEUE_KEY])[0] as
      { value: string } | undefined;
    return row === undefined ? [] : QueuedCaptures.parse(JSON.parse(row.value));
  };
  const writeQueue = (queued: QueuedCapture[]) => {
    db.run("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", [
      QUEUE_KEY,
      JSON.stringify(queued),
    ]);
    view.setState({ queued });
  };

  const view = createStore<ViewState>(() => ({
    ...readView(),
    offline: false,
    demo: false,
    nodeId: local.getState().nodeId,
    queued: readQueue(),
    events: [],
    failures: 0,
    lastError: null,
    initialSync: "pending",
  }));

  const refresh = () => {
    local.reload();
    view.setState(readView());
  };

  return {
    local,
    syncStore,
    view,
    bindEngine: (e) => {
      engine = e;
    },
    requestSync: () => void engine?.requestSync(),
    editField(workOrderId, field, value) {
      const mutation = local.editField(workOrderId, field, value);
      refresh();
      void engine?.requestSync();
      return mutation;
    },
    setOffline(offline) {
      engine?.setManualOffline(offline);
      view.setState({ offline: engine ? !engine.isOnline() : offline });
      if (offline) void engine?.requestSync();
    },
    queueCapture(capture) {
      const item = { id: newId(), ...capture };
      writeQueue([...view.getState().queued, item]);
      return item;
    },
    addToCapture(id, final) {
      const add = (q: QueuedCapture) => (q.id === id ? { ...q, finals: [...q.finals, final] } : q);
      writeQueue(view.getState().queued.map(add));
    },
    removeCapture(id) {
      writeQueue(view.getState().queued.filter((q) => q.id !== id));
    },
    markSeen(workOrderId) {
      db.run("UPDATE conflict_log SET seen = 1 WHERE work_order_id = ?", [workOrderId]);
      view.setState(readView());
    },
    async simulateDeviceB(workOrderId, status) {
      if (!remotePush) throw new Error("device B simulation needs a server");
      const wall = clock.now();
      await remotePush([
        {
          mutationId: newId(),
          workOrderId,
          field: "status",
          hlc: { wall, counter: 0, node: DEVICE_B_NODE },
          op: "set",
          value: status,
        },
      ]);
      void engine?.requestSync();
    },
    onSyncEvent(e) {
      refresh();
      const entry: SyncLogEntry = { at: clock.now(), kind: e.type, text: describeEvent(e) };
      const { events, initialSync } = view.getState();
      view.setState({
        events: [entry, ...events].slice(0, MAX_EVENTS),
        ...(e.type === "retry"
          ? {
              failures: e.attempt,
              lastError: e.error,
              initialSync: initialSync === "done" ? "done" : "failed",
            }
          : {}),
        ...(e.type === "idle"
          ? {
              failures: 0,
              lastError: null,
              initialSync: "done",
              // The cycle may have ended after the network or the switch went off.
              offline: engine ? !engine.isOnline() : false,
            }
          : {}),
        ...(e.type === "offline" ? { offline: true } : {}),
      });
    },
    refresh,
  };
}
