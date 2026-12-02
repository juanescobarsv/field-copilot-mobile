import { z } from "zod";
import { mergePulled, type SyncStore } from "@field/shared";
import { insertWorkOrder, migrate, readOutbox } from "../db/schema";
import type { SqlDb } from "../db/sql-db";

const CursorRow = z.object({ value: z.string() });

export function createSqliteSyncStore(db: SqlDb, nowMs: () => number): SyncStore {
  migrate(db);
  return {
    readOutbox: (limit) => readOutbox(db).slice(0, limit),
    ack(ids) {
      db.transaction(() => {
        for (const id of ids) db.run("DELETE FROM outbox WHERE mutation_id = ?", [id]);
      });
    },
    getCursor() {
      const row = db.all("SELECT value FROM meta WHERE key = 'sync_cursor'")[0];
      return row === undefined ? 0 : Number(CursorRow.parse(row).value);
    },
    setCursor(cursor) {
      db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('sync_cursor', ?)", [
        String(cursor),
      ]);
    },
    applyPulled(records) {
      db.transaction(() => {
        const pending = readOutbox(db);
        for (const r of records) insertWorkOrder(db, mergePulled(r, pending));
      });
    },
    addConflicts(conflicts) {
      db.transaction(() => {
        for (const c of conflicts) {
          db.run(
            `INSERT INTO conflict_log (work_order_id, field, item_id, winner_mutation_id, loser_mutation_id, loser_node, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              c.workOrderId,
              c.field,
              c.itemId ?? null,
              c.winnerMutationId,
              c.loserMutationId,
              c.loserNode,
              nowMs(),
            ],
          );
        }
      });
    },
  };
}
