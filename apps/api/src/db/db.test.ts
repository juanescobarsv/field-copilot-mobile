import { fixedClock, WorkOrder } from "@field/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../test-db.js";
import { migrate } from "./migrate.js";
import { seed } from "./seed.js";

describe("migrate and seed", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDb();
  }, 15_000);
  afterAll(async () => {
    await db.drop();
  }, 15_000);

  it("running migrate then seed twice leaves exactly 12 work orders", async () => {
    const clock = fixedClock(5_000_000_000);
    const first = await migrate(db.pool);
    expect(first.length).toBeGreaterThan(0);
    await seed(db.pool, clock);
    expect(await migrate(db.pool)).toEqual([]);
    await seed(db.pool, clock);
    const count = await db.pool.query<{ n: string }>("SELECT count(*) AS n FROM work_orders");
    expect(count.rows[0]?.n).toBe("12");
  }, 15_000);

  it("creates the four tables and flags every seed row as sample, dated from the clock", async () => {
    const tables = await db.pool.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
    );
    const names = tables.rows.map((r) => r.table_name);
    for (const t of ["work_orders", "applied_mutations", "conflict_log", "daily_budget"]) {
      expect(names).toContain(t);
    }
    const rows = await db.pool.query<{ sample: boolean; created_at: string; seq: string }>(
      "SELECT sample, created_at, seq FROM work_orders",
    );
    expect(rows.rows).toHaveLength(12);
    expect(rows.rows.filter((r) => r.sample)).toHaveLength(12);
    expect(rows.rows.every((r) => Number(r.created_at) < 5_000_000_000)).toBe(true);
    expect(new Set(rows.rows.map((r) => r.seq)).size).toBe(12);
  }, 15_000);

  it("seed rows parse as the shared WorkOrder schema", async () => {
    const res = await db.pool.query(
      `SELECT id, title, status, site, asset, notes, transcript, parts_used AS "partsUsed",
              follow_ups AS "followUps", sample, seq::int AS seq,
              created_at::bigint::float8 AS "createdAt", updated_at::bigint::float8 AS "updatedAt"
       FROM work_orders`,
    );
    expect(res.rows).toHaveLength(12);
    for (const row of res.rows) expect(WorkOrder.safeParse(row).success).toBe(true);
  }, 15_000);
});
