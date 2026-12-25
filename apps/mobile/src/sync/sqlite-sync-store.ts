import {
  maxHlc,
  mergePulled,
  newestPulledHlc,
  observeHlc,
  restampSkewed,
  winnerOf,
  type Hlc,
  type Conflict,
  type Mutation,
  type PulledRecord,
  type SyncStore,
  type WorkOrder,
} from "@field/shared";
import {
  insertWorkOrder,
  migrate,
  readHlc,
  readMeta,
  readOutbox,
  readSetAside,
  writeHlc,
  writeMeta,
  writeSeen,
} from "../db/schema";
import type { SqlDb } from "../db/sql-db";

const targetOf = (m: Mutation) =>
  JSON.stringify([m.workOrderId, m.field, "itemId" in m ? m.itemId : null]);

/** Refused edits stay visible like queued ones, unless one is too broken to merge. */
function mergeLocal(pulled: PulledRecord, refused: Mutation[], queued: Mutation[]): WorkOrder {
  try {
    return mergePulled(pulled, [...refused, ...queued]);
  } catch {
    return mergePulled(pulled, queued);
  }
}

export function createSqliteSyncStore(db: SqlDb, nowMs: () => number): SyncStore {
  migrate(db);
  // An earlier version did not keep what it had observed. Reading every record once restores it.
  if (readMeta(db, "observed_hlc") === undefined) {
    db.run("DELETE FROM meta WHERE key = 'sync_cursor'");
  }

  function observe(hlc: Hlc): void {
    writeHlc(db, "observed_hlc", maxHlc(readHlc(db, "observed_hlc"), hlc));
    writeHlc(db, "hlc", observeHlc(readHlc(db, "hlc"), hlc));
  }

  return {
    nodeId: () => readMeta(db, "node_id"),
    readOutbox: (limit) => readOutbox(db).slice(0, limit),
    ack(ids) {
      db.transaction(() => {
        for (const m of readOutbox(db)) if (ids.includes(m.mutationId)) observe(m.hlc);
        for (const id of ids) db.run("DELETE FROM outbox WHERE mutation_id = ?", [id]);
      });
    },
    setAside(m, reason) {
      db.transaction(() => {
        db.run("DELETE FROM outbox WHERE mutation_id = ?", [m.mutationId]);
        // The field was edited again while the push was in flight: that edit replaces this one.
        // The outbox is in edit order and this edit left from its front, so any match is newer.
        if (readOutbox(db).some((queued) => targetOf(queued) === targetOf(m))) return;
        db.run(
          `INSERT OR REPLACE INTO set_aside (mutation_id, work_order_id, field, mutation, reason, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [m.mutationId, m.workOrderId, m.field, JSON.stringify(m), reason, nowMs()],
        );
      });
    },
    getCursor() {
      return Number(readMeta(db, "sync_cursor") ?? 0);
    },
    setCursor(cursor) {
      db.transaction(() => {
        writeMeta(db, "sync_cursor", String(cursor));
        // Marks the first full read as done, also when the server holds no writes yet.
        writeHlc(db, "observed_hlc", readHlc(db, "observed_hlc"));
      });
    },
    applyPulled(records) {
      db.transaction(() => {
        const refused = readSetAside(db);
        const queued = readOutbox(db);
        const newest = newestPulledHlc(records);
        if (newest) observe(newest);
        for (const r of records) {
          insertWorkOrder(db, mergeLocal(r, refused, queued));
          const seen = Object.entries(r.registers).map(([key, reg]) => [key, winnerOf(reg).hlc]);
          writeSeen(db, r.workOrder.id, Object.fromEntries(seen));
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
    restampSkewed(serverNow) {
      return db.transaction(() => {
        const { restamped, clock } = restampSkewed(
          readOutbox(db),
          readHlc(db, "observed_hlc"),
          serverNow,
        );
        for (const m of restamped) {
          db.run("UPDATE outbox SET mutation = ? WHERE mutation_id = ?", [
            JSON.stringify(m),
            m.mutationId,
          ]);
        }
        if (restamped.length > 0) writeHlc(db, "hlc", clock);
        return restamped.length;
      });
    },
    addConflicts(conflicts, pushed) {
      const side = (id: string, known: Conflict["winner"]) => {
        const m = pushed.find((p) => p.mutationId === id);
        const value = known ? known.value : m && m.op !== "removeItem" ? m.value : null;
        const hlc = known?.hlc ?? m?.hlc;
        return hlc ? [JSON.stringify(hlc), JSON.stringify(value ?? null)] : [null, null];
      };
      db.transaction(() => {
        for (const c of conflicts) {
          // A push reports a conflict once, and every pull of the record reports it again.
          const logged = db.all(
            "SELECT 1 FROM conflict_log WHERE loser_mutation_id = ? AND winner_mutation_id = ?",
            [c.loserMutationId, c.winnerMutationId],
          );
          if (logged.length > 0) continue;
          const [winnerHlc, winnerValue] = side(c.winnerMutationId, c.winner);
          const [loserHlc, loserValue] = side(c.loserMutationId, c.loser);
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
              winnerHlc ?? null,
              loserHlc ?? null,
              winnerValue ?? null,
              loserValue ?? null,
              nowMs(),
            ],
          );
        }
      });
    },
  };
}
