import { createStore, type StoreApi } from "zustand/vanilla";
import { z } from "zod";
import {
  HlcSchema,
  WorkOrder,
  tickHlc,
  toStorableText,
  type Clock,
  type Hlc,
  type Mutation,
} from "@field/shared";
import { migrate, readWorkOrders } from "../db/schema";
import type { SqlDb } from "../db/sql-db";

export const EDITABLE_FIELDS = ["title", "status", "notes", "site", "asset", "transcript"] as const;
export type EditableField = (typeof EDITABLE_FIELDS)[number];

export type LocalState = { orders: WorkOrder[]; nodeId: string };

export type LocalStore = StoreApi<LocalState> & {
  editField(workOrderId: string, field: EditableField, value: string): Mutation;
  reload(): void;
};

export type LocalStoreDeps = { db: SqlDb; clock: Clock; newId: () => string };

const MetaRow = z.object({ value: z.string() });

function readMeta(db: SqlDb, key: string): string | undefined {
  const row = db.all("SELECT value FROM meta WHERE key = ?", [key])[0];
  return row === undefined ? undefined : MetaRow.parse(row).value;
}

function writeMeta(db: SqlDb, key: string, value: string): void {
  db.run("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", [key, value]);
}

export function createLocalStore({ db, clock, newId }: LocalStoreDeps): LocalStore {
  migrate(db);
  const nodeId =
    readMeta(db, "node_id") ??
    (() => {
      const id = newId();
      writeMeta(db, "node_id", id);
      return id;
    })();

  const store = createStore<LocalState>(() => ({ orders: readWorkOrders(db), nodeId }));

  function readHlc(): Hlc {
    const stored = readMeta(db, "hlc");
    return stored === undefined
      ? { wall: 0, counter: 0, node: nodeId }
      : HlcSchema.parse(JSON.parse(stored));
  }

  function editField(workOrderId: string, field: EditableField, value: string): Mutation {
    if (!EDITABLE_FIELDS.includes(field)) throw new Error(`field not editable: ${field}`);
    const checked = WorkOrder.shape[field].parse(toStorableText(value));
    const mutation = db.transaction((): Mutation => {
      if (db.all("SELECT 1 FROM work_orders WHERE id = ?", [workOrderId]).length !== 1) {
        throw new Error(`unknown work order: ${workOrderId}`);
      }
      const hlc = tickHlc(readHlc(), clock.now());
      const m: Mutation = {
        mutationId: newId(),
        workOrderId,
        field,
        hlc,
        op: "set",
        value: checked,
      };
      db.run(`UPDATE work_orders SET ${field} = ?, updated_at = ? WHERE id = ?`, [
        checked,
        hlc.wall,
        workOrderId,
      ]);
      db.run("INSERT INTO outbox (mutation_id, mutation) VALUES (?, ?)", [
        m.mutationId,
        JSON.stringify(m),
      ]);
      // A new value replaces an earlier one the server refused.
      db.run("DELETE FROM set_aside WHERE work_order_id = ? AND field = ?", [workOrderId, field]);
      writeMeta(db, "hlc", JSON.stringify(hlc));
      return m;
    });
    store.setState({ orders: readWorkOrders(db) });
    return mutation;
  }

  return Object.assign(store, {
    editField,
    reload: () => store.setState({ orders: readWorkOrders(db) }),
  });
}
