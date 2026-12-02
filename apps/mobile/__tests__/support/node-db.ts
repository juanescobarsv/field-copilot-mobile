import { DatabaseSync } from "node:sqlite";
import type { SqlDb, SqlValue } from "../../src/db/sql-db";

export type NodeDb = SqlDb & { close(): void };

export function openNodeDb(path: string): NodeDb {
  const db = new DatabaseSync(path);
  return {
    exec: (sql) => db.exec(sql),
    run: (sql, params: SqlValue[] = []) => {
      db.prepare(sql).run(...params);
    },
    all: (sql, params: SqlValue[] = []) => db.prepare(sql).all(...params),
    transaction: (fn) => {
      db.exec("BEGIN");
      try {
        const result = fn();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    close: () => db.close(),
  };
}
