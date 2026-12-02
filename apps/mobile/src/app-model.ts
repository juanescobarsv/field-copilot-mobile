import { z } from "zod";
import { createStore, type StoreApi } from "zustand/vanilla";
import {
  HlcSchema,
  type Clock,
  type Hlc,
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
  rule: string;
};

export type SyncLogEntry = { at: number; kind: SyncEvent["type"]; text: string };

export type ViewState = {
  pending: Record<string, number>;
  conflicts: ConflictEntry[];
  events: SyncLogEntry[];
  failures: number;
  lastError: string | null;
  initialSync: "pending" | "done" | "failed";
};

export type AppModel = {
  local: LocalStore;
  syncStore: SyncStore;
  view: StoreApi<ViewState>;
  bindEngine(engine: SyncEngine): void;
  requestSync(): void;
  editField: LocalStore["editField"];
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
});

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
      rule: r.item_id === null ? RULE_SCALAR : RULE_ITEM,
    }));
}

function describeEvent(e: SyncEvent): string {
  switch (e.type) {
    case "offline":
      return "Offline: changes stay queued";
    case "push":
      return `Pushed ${e.sent}, acked ${e.acked}, conflicts ${e.conflicts}`;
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
  if (view.conflicts.some((c) => c.workOrderId === orderId)) {
    return { status: "serious", label: "Conflict" };
  }
  const pending = view.pending[orderId] ?? 0;
  return pending > 0
    ? { status: "warning", label: `Pending ${pending}` }
    : { status: "good", label: "Synced" };
}

export function pendingTotal(view: ViewState): number {
  return Object.values(view.pending).reduce((a, b) => a + b, 0);
}

export const isBlocked = (view: ViewState): boolean => view.failures >= BLOCKED_AFTER;

export type AppModelDeps = { db: SqlDb; clock: Clock; newId: () => string };

export function createAppModel({ db, clock, newId }: AppModelDeps): AppModel {
  const local = createLocalStore({ db, clock, newId });
  const syncStore = createSqliteSyncStore(db, () => clock.now());
  let engine: SyncEngine | undefined;

  const readView = (): Pick<ViewState, "pending" | "conflicts"> => {
    const pending: Record<string, number> = {};
    for (const m of readOutbox(db)) pending[m.workOrderId] = (pending[m.workOrderId] ?? 0) + 1;
    return { pending, conflicts: readConflicts(db) };
  };

  const view = createStore<ViewState>(() => ({
    ...readView(),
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
        ...(e.type === "idle" ? { failures: 0, lastError: null, initialSync: "done" } : {}),
      });
    },
    refresh,
  };
}
