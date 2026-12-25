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
    setAside(m, reason) {
      db.transaction(() => {
        db.run(
          `INSERT OR REPLACE INTO set_aside (mutation_id, work_order_id, field, mutation, reason, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [m.mutationId, m.workOrderId, m.field, JSON.stringify(m), reason, nowMs()],
        );
        db.run("DELETE FROM outbox WHERE mutation_id = ?", [m.mutationId]);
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
        for (const r of records) {
          insertWorkOrder(db, mergePulled(r, pending));
          for (const reg of Object.values(r.registers)) {
            for (const entry of Object.values(reg.byNode)) {
              const hlc = JSON.stringify(entry.hlc);
              const value = JSON.stringify(entry.value ?? null);
              db.run(
                "UPDATE conflict_log SET winner_hlc = ?, winner_value = COALESCE(winner_value, ?) WHERE winner_mutation_id = ?",
                [hlc, value, entry.mutationId],
              );
              db.run(
                "UPDATE conflict_log SET loser_hlc = COALESCE(loser_hlc, ?), loser_value = COALESCE(loser_value, ?) WHERE loser_mutation_id = ?",
                [hlc, value, entry.mutationId],
              );
            }
          }
        }
      });
    },
    addConflicts(conflicts, pushed) {
      const hlcOf = (id: string) => {
        const m = pushed.find((p) => p.mutationId === id);
        return m ? JSON.stringify(m.hlc) : null;
      };
      const valueOf = (id: string) => {
        const m = pushed.find((p) => p.mutationId === id);
        return m ? JSON.stringify(m.op === "removeItem" ? null : (m.value ?? null)) : null;
      };
      db.transaction(() => {
        for (const c of conflicts) {
          db.run(
            `INSERT INTO conflict_log (work_order_id, field, item_id, winner_mutation_id, loser_mutation_id, loser_node, winner_hlc, loser_hlc, winner_value, loser_value, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              c.workOrderId,
              c.field,
              c.itemId ?? null,
              c.winnerMutationId,
              c.loserMutationId,
              c.loserNode,
              hlcOf(c.winnerMutationId),
              hlcOf(c.loserMutationId),
              valueOf(c.winnerMutationId),
              valueOf(c.loserMutationId),
              nowMs(),
            ],
          );
        }
      });
    },
  };
}
