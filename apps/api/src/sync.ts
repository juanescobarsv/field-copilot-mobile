import {
  applyMutation,
  Conflict,
  FollowUp,
  isStorable,
  listItems,
  MAX_CLOCK_SKEW_MS,
  PartUsed,
  scalarValue,
  SEED_NODE,
  seedRegisters,
  StorableMutation,
  WorkOrderStatus,
  type Clock,
  type MergeRecord,
  type WorkOrder,
} from "@field/shared";
import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { AppError } from "./errors.js";

const MAX_BATCH = 500;
const PULL_LIMIT = 200;
/** Advisory lock key, held while a push takes sequence values and until it commits. */
const SEQ_LOCK = 7_316_001;

const SCALAR_FIELDS = {
  title: z.string(),
  status: WorkOrderStatus,
  site: z.string(),
  asset: z.string(),
  notes: z.string(),
  transcript: z.string(),
} as const;
const LIST_FIELDS = {
  partsUsed: { column: "parts_used", item: PartUsed },
  followUps: { column: "follow_ups", item: FollowUp },
} as const;

type ScalarField = keyof typeof SCALAR_FIELDS;
type ListField = keyof typeof LIST_FIELDS;

const isScalar = (f: string): f is ScalarField => Object.hasOwn(SCALAR_FIELDS, f);
const isList = (f: string): f is ListField => Object.hasOwn(LIST_FIELDS, f);

const SyncBody = z
  .object({ mutations: z.array(StorableMutation).min(1).max(MAX_BATCH) })
  .superRefine((body, ctx) => {
    body.mutations.forEach((m, i) => {
      const bad = (path: string, message: string) =>
        ctx.addIssue({ code: "custom", path: ["mutations", i, path], message });
      if (isScalar(m.field)) {
        if (m.op !== "set") return bad("op", `${m.field} accepts only set`);
        if (!SCALAR_FIELDS[m.field].safeParse(m.value).success) bad("value", "invalid value");
      } else if (isList(m.field)) {
        if (m.op === "set") return bad("op", `${m.field} accepts only upsertItem and removeItem`);
        if (m.op === "upsertItem" && !LIST_FIELDS[m.field].item.safeParse(m.value).success)
          bad("value", "invalid value");
      } else bad("field", "unknown field");
    });
  });

const PullQuery = z.object({
  cursor: z.coerce.number().int().nonnegative().default(0),
  node: z.string().min(1).refine(isStorable).optional(),
});
const ConflictsQuery = z.object({ workOrderId: z.string().min(1).refine(isStorable).optional() });

type Row = {
  id: string;
  seq: string;
  title: string;
  status: WorkOrder["status"];
  site: string;
  asset: string;
  notes: string;
  transcript: string;
  parts_used: WorkOrder["partsUsed"];
  follow_ups: WorkOrder["followUps"];
  field_hlc: MergeRecord["registers"];
  sample: boolean;
  created_at: string;
  updated_at: string;
};

function toWorkOrder(r: Row): WorkOrder {
  return {
    id: r.id,
    title: r.title,
    status: r.status,
    site: r.site,
    asset: r.asset,
    notes: r.notes,
    transcript: r.transcript,
    partsUsed: r.parts_used,
    followUps: r.follow_ups,
    sample: r.sample,
    seq: Number(r.seq),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

async function lockRows(client: PoolClient, ids: string[], now: number): Promise<Map<string, Row>> {
  const rows = new Map<string, Row>();
  for (const id of ids) {
    await client.query(
      `INSERT INTO work_orders (id, title, status, created_at, updated_at)
       VALUES ($1, '', 'open', $2, $2) ON CONFLICT (id) DO NOTHING`,
      [id, now],
    );
    const res = await client.query<Row>("SELECT * FROM work_orders WHERE id = $1 FOR UPDATE", [id]);
    const row = res.rows[0];
    if (row) rows.set(id, row);
  }
  return rows;
}

async function persist(client: PoolClient, row: Row, record: MergeRecord, now: number) {
  const next: Record<string, unknown> = {};
  for (const field of Object.keys(SCALAR_FIELDS) as ScalarField[]) {
    next[field] = scalarValue(record, field) ?? row[field];
  }
  const lists = (Object.keys(LIST_FIELDS) as ListField[]).map((field) => {
    const items = Object.entries(listItems(record, field))
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([, v]) => v);
    return JSON.stringify(items);
  });
  await client.query(
    `UPDATE work_orders SET title = $2, status = $3, site = $4, asset = $5, notes = $6,
       transcript = $7, parts_used = $8, follow_ups = $9, field_hlc = $10,
       seq = nextval('work_orders_seq'), updated_at = $11 WHERE id = $1`,
    [
      row.id,
      next.title,
      next.status,
      next.site,
      next.asset,
      next.notes,
      next.transcript,
      lists[0],
      lists[1],
      JSON.stringify(record.registers),
      now,
    ],
  );
}

async function logConflict(client: PoolClient, c: Conflict, now: number) {
  await client.query(
    `INSERT INTO conflict_log (work_order_id, field, winner_mutation_id, loser_mutation_id, detail, created_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      c.workOrderId,
      c.field,
      c.winnerMutationId,
      c.loserMutationId,
      JSON.stringify({
        loserNode: c.loserNode,
        winnerNode: c.winnerNode,
        winner: c.winner,
        loser: c.loser,
        ...(c.itemId === undefined ? {} : { itemId: c.itemId }),
      }),
      now,
    ],
  );
}

/**
 * The conflicts on these records that involve one device. The winner may arrive long after the
 * loser was accepted, so a push response alone cannot tell the loser. Rows from before
 * `winnerNode` was stored are left out: they also counted edits that replaced a value on purpose.
 */
async function conflictsFor(db: Pool, node: string, ids: string[]): Promise<Conflict[]> {
  const res = await db.query<{ conflict: unknown }>(
    `SELECT detail || jsonb_build_object('workOrderId', work_order_id, 'field', field,
       'winnerMutationId', winner_mutation_id, 'loserMutationId', loser_mutation_id) AS conflict
     FROM conflict_log
     WHERE work_order_id = ANY($1) AND detail ? 'winnerNode'
       AND (detail->>'loserNode' = $2 OR detail->>'winnerNode' = $2)
     ORDER BY id`,
    [ids, node],
  );
  return res.rows.map((r) => Conflict.parse(r.conflict));
}

export async function syncRoutes(app: FastifyInstance, opts: { clock: Clock }) {
  const { clock } = opts;

  app.post("/api/sync", async (req) => {
    const { mutations } = SyncBody.parse(req.body);
    const now = clock.now();
    const skewed = mutations.find((m) => m.hlc.wall > now + MAX_CLOCK_SKEW_MS);
    if (skewed) {
      throw new AppError(
        409,
        "clock_skew",
        `mutation ${skewed.mutationId} is more than ${MAX_CLOCK_SKEW_MS / 60_000} minutes ahead of the server clock`,
        { serverTime: now },
      );
    }

    const client = await app.db.connect();
    try {
      await client.query("BEGIN");
      const ids = [...new Set(mutations.map((m) => m.workOrderId))].sort();
      const rows = await lockRows(client, ids, now);
      const records = new Map<string, MergeRecord>();
      for (const [id, row] of rows)
        records.set(id, { id, registers: seedRegisters(toWorkOrder(row), row.field_hlc) });
      const touched = new Set<string>();
      const acks: { mutationId: string; status: "applied" | "duplicate" }[] = [];
      const conflicts: Conflict[] = [];

      for (const m of mutations) {
        const inserted = await client.query(
          `INSERT INTO applied_mutations (mutation_id, work_order_id, applied_at)
           VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
          [m.mutationId, m.workOrderId, now],
        );
        if (inserted.rowCount === 0) {
          acks.push({ mutationId: m.mutationId, status: "duplicate" });
          continue;
        }
        const current = records.get(m.workOrderId);
        if (!current) throw new Error(`work order ${m.workOrderId} missing after lock`);
        const result = applyMutation(current, m);
        records.set(m.workOrderId, result.record);
        touched.add(m.workOrderId);
        if (result.conflict && result.conflict.loserNode !== SEED_NODE) {
          conflicts.push(result.conflict);
          await logConflict(client, result.conflict, now);
        }
        acks.push({ mutationId: m.mutationId, status: "applied" });
      }

      // Sequence order must equal commit order, or a pull could store a cursor past a row that is not
      // visible yet. Rows are locked before this, so a holder never waits for another push.
      if (touched.size > 0) await client.query("SELECT pg_advisory_xact_lock($1)", [SEQ_LOCK]);
      for (const id of touched) {
        const row = rows.get(id);
        const record = records.get(id);
        if (row && record) await persist(client, row, record, now);
      }
      await client.query("COMMIT");
      return { acks, conflicts };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.get("/api/sync", async (req) => {
    const { cursor, node } = PullQuery.parse(req.query);
    const res = await app.db.query<Row>(
      "SELECT * FROM work_orders WHERE seq > $1 ORDER BY seq LIMIT $2",
      [cursor, PULL_LIMIT],
    );
    const last = res.rows.at(-1);
    const newest = await app.db.query<{ head: string }>(
      "SELECT COALESCE(max(seq), 0) AS head FROM work_orders",
    );
    // Read after the records: a conflict that lands in between moves its record past this cursor.
    const conflicts =
      node === undefined || !last
        ? []
        : await conflictsFor(
            app.db,
            node,
            res.rows.map((r) => r.id),
          );
    return {
      records: res.rows.map((r) => ({ workOrder: toWorkOrder(r), registers: r.field_hlc })),
      cursor: last ? Number(last.seq) : cursor,
      head: Number(newest.rows[0]?.head ?? 0),
      conflicts,
    };
  });

  app.get("/api/conflicts", async (req) => {
    const { workOrderId } = ConflictsQuery.parse(req.query);
    const res = await app.db.query(
      `SELECT id, work_order_id, field, winner_mutation_id, loser_mutation_id, detail, created_at
       FROM conflict_log WHERE ($1::text IS NULL OR work_order_id = $1) ORDER BY id`,
      [workOrderId ?? null],
    );
    return {
      conflicts: res.rows.map((c) => ({
        id: Number(c.id),
        workOrderId: c.work_order_id,
        field: c.field,
        winnerMutationId: c.winner_mutation_id,
        loserMutationId: c.loser_mutation_id,
        detail: c.detail,
        createdAt: Number(c.created_at),
      })),
    };
  });
}
