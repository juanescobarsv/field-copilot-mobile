import { openDatabaseAsync } from "expo-sqlite";
import type { SqlDb } from "./sql-db";

export async function openExpoDb(name: string): Promise<SqlDb> {
  const db = await openDatabaseAsync(name);
  return {
    exec: (sql) => db.execSync(sql),
    run: (sql, params = []) => {
      db.runSync(sql, params);
    },
    all: (sql, params = []) => db.getAllSync(sql, params),
    transaction: <T>(fn: () => T): T => {
      const box: { value?: T } = {};
      db.withTransactionSync(() => {
        box.value = fn();
      });
      return box.value as T;
    },
  };
}
