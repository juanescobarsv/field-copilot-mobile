import { z } from "zod";
import { HlcSchema, Mutation, WorkOrder, type Hlc } from "@field/shared";
import type { SqlDb } from "./sql-db";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS work_orders (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  site TEXT NOT NULL,
  asset TEXT NOT NULL,
  notes TEXT NOT NULL,
  transcript TEXT NOT NULL,
  parts_used TEXT NOT NULL,
  follow_ups TEXT NOT NULL,
  sample INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS outbox (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  mutation_id TEXT NOT NULL UNIQUE,
  mutation TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS set_aside (
  mutation_id TEXT PRIMARY KEY NOT NULL,
  work_order_id TEXT NOT NULL,
  field TEXT NOT NULL,
  mutation TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS conflict_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_order_id TEXT NOT NULL,
  field TEXT NOT NULL,
  item_id TEXT,
  winner_mutation_id TEXT NOT NULL,
  loser_mutation_id TEXT NOT NULL,
  loser_node TEXT NOT NULL,
  winner_hlc TEXT,
  loser_hlc TEXT,
  winner_value TEXT,
  loser_value TEXT,
  seen INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS seen_registers (
  work_order_id TEXT PRIMARY KEY NOT NULL,
  hlcs TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
`;

export function migrate(db: SqlDb): void {
  db.exec(SCHEMA);
  const columns = db
    .all("PRAGMA table_info(conflict_log)")
    .map((r) => String((r as { name: string }).name));
  const added = [
    ["winner_hlc", "TEXT"],
    ["loser_hlc", "TEXT"],
    ["winner_value", "TEXT"],
    ["loser_value", "TEXT"],
    ["seen", "INTEGER NOT NULL DEFAULT 0"],
  ] as const;
  for (const [column, type] of added) {
    if (!columns.includes(column)) db.exec(`ALTER TABLE conflict_log ADD COLUMN ${column} ${type}`);
  }
  db.exec(`CREATE INDEX IF NOT EXISTS conflict_log_winner ON conflict_log (winner_mutation_id);
CREATE INDEX IF NOT EXISTS conflict_log_loser ON conflict_log (loser_mutation_id);
CREATE INDEX IF NOT EXISTS conflict_log_order ON conflict_log (work_order_id);`);
}

const MetaRow = z.object({ value: z.string() });

export function readMeta(db: SqlDb, key: string): string | undefined {
  const row = db.all("SELECT value FROM meta WHERE key = ?", [key])[0];
  return row === undefined ? undefined : MetaRow.parse(row).value;
}

export function writeMeta(db: SqlDb, key: string, value: string): void {
  db.run("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", [key, value]);
}

/** `hlc` is the clock of this device; `observed_hlc` is the newest write the server is known to hold. */
export function readHlc(db: SqlDb, key: "hlc" | "observed_hlc"): Hlc {
  const stored = readMeta(db, key);
  return stored === undefined
    ? { wall: 0, counter: 0, node: readMeta(db, "node_id") ?? "unknown" }
    : HlcSchema.parse(JSON.parse(stored));
}

export const writeHlc = (db: SqlDb, key: "hlc" | "observed_hlc", hlc: Hlc): void =>
  writeMeta(db, key, JSON.stringify(hlc));

const SeenHlcs = z.record(z.string(), HlcSchema);

/** The newest write per register in the last pulled version of a record. */
export function readSeen(db: SqlDb, workOrderId: string): Record<string, Hlc> {
  const row = db.all("SELECT hlcs FROM seen_registers WHERE work_order_id = ?", [workOrderId])[0];
  return row === undefined ? {} : SeenHlcs.parse(JSON.parse((row as { hlcs: string }).hlcs));
}

export function writeSeen(db: SqlDb, workOrderId: string, hlcs: Record<string, Hlc>): void {
  db.run("INSERT OR REPLACE INTO seen_registers (work_order_id, hlcs) VALUES (?, ?)", [
    workOrderId,
    JSON.stringify(hlcs),
  ]);
}

const WorkOrderRow = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  site: z.string(),
  asset: z.string(),
  notes: z.string(),
  transcript: z.string(),
  parts_used: z.string(),
  follow_ups: z.string(),
  sample: z.number(),
  seq: z.number(),
  created_at: z.number(),
  updated_at: z.number(),
});

const OutboxRow = z.object({ mutation: z.string() });

export function insertWorkOrder(db: SqlDb, wo: WorkOrder): void {
  db.run(
    `INSERT OR REPLACE INTO work_orders (id, title, status, site, asset, notes, transcript, parts_used, follow_ups, sample, seq, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      wo.id,
      wo.title,
      wo.status,
      wo.site,
      wo.asset,
      wo.notes,
      wo.transcript,
      JSON.stringify(wo.partsUsed),
      JSON.stringify(wo.followUps),
      wo.sample ? 1 : 0,
      wo.seq,
      wo.createdAt,
      wo.updatedAt,
    ],
  );
}

export function readWorkOrders(db: SqlDb): WorkOrder[] {
  return db.all("SELECT * FROM work_orders ORDER BY seq, id").map((raw) => {
    const row = WorkOrderRow.parse(raw);
    return WorkOrder.parse({
      id: row.id,
      title: row.title,
      status: row.status,
      site: row.site,
      asset: row.asset,
      notes: row.notes,
      transcript: row.transcript,
      partsUsed: JSON.parse(row.parts_used),
      followUps: JSON.parse(row.follow_ups),
      sample: row.sample === 1,
      seq: row.seq,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  });
}

export function readSetAside(db: SqlDb): Mutation[] {
  return db
    .all("SELECT mutation FROM set_aside ORDER BY created_at, mutation_id")
    .map((raw) => Mutation.parse(JSON.parse(OutboxRow.parse(raw).mutation)));
}

export function readOutbox(db: SqlDb): Mutation[] {
  return db
    .all("SELECT mutation FROM outbox ORDER BY seq")
    .map((raw) => Mutation.parse(JSON.parse(OutboxRow.parse(raw).mutation)));
}
