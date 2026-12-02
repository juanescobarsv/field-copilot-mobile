export type SqlValue = string | number | null;

export interface SqlDb {
  exec(sql: string): void;
  run(sql: string, params?: SqlValue[]): void;
  all(sql: string, params?: SqlValue[]): unknown[];
  transaction<T>(fn: () => T): T;
}
