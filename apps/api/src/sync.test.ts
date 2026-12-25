import { applyMutation, emptyRecord, fixedClock, scalarValue, type Mutation } from "@field/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { migrate } from "./db/migrate.js";
import { createTestDb, type TestDb } from "./test-db.js";

const NOW = 1_700_000_000_000;
const MINUTE = 60_000;

type Pulled = {
  records: { workOrder: { id: string; title: string } }[];
  cursor: number;
  head: number;
};

function setMutation(
  id: string,
  node: string,
  wall: number,
  field: string,
  value: unknown,
  workOrderId = "wo-1",
): Mutation {
  return { mutationId: id, workOrderId, field, op: "set", value, hlc: { wall, counter: 0, node } };
}

describe("sync endpoints", () => {
  let db: TestDb;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const clock = fixedClock(NOW);

  beforeAll(async () => {
    db = await createTestDb();
    await migrate(db.pool);
    app = await buildApp({ env: { DATABASE_URL: db.url, LOG_LEVEL: "silent" }, clock });
  }, 15_000);
  afterAll(async () => {
    await app.close();
    await db.drop();
  }, 15_000);

  const push = (mutations: unknown[]) =>
    app.inject({ method: "POST", url: "/api/sync", payload: { mutations } });
  const pull = async (cursor: number) =>
    (await app.inject({ url: `/api/sync?cursor=${cursor}` })).json<Pulled>();
  const ids = (p: Pulled) => p.records.map((r) => r.workOrder.id);
  const row = async (id: string) =>
    (await db.pool.query("SELECT * FROM work_orders WHERE id = $1", [id])).rows[0] as
      Record<string, unknown> | undefined;

  it("applies a batch once however often it is pushed", async () => {
    const batch = [
      setMutation("a-1", "dev-a", NOW - 1000, "title", "Replace belt", "wo-idem"),
      setMutation("a-2", "dev-a", NOW - 900, "status", "blocked", "wo-idem"),
      {
        mutationId: "a-3",
        workOrderId: "wo-idem",
        field: "partsUsed",
        op: "upsertItem",
        itemId: "p1",
        value: { id: "p1", name: "Belt", qty: 2 },
        hlc: { wall: NOW - 800, counter: 0, node: "dev-a" },
      },
    ];
    const first = await push(batch);
    expect(first.statusCode).toBe(200);
    expect(first.json().acks).toEqual(
      batch.map((m) => ({ mutationId: m.mutationId, status: "applied" })),
    );
    const afterFirst = await row("wo-idem");
    expect(afterFirst).toMatchObject({ title: "Replace belt", status: "blocked" });
    expect(afterFirst?.parts_used).toEqual([{ id: "p1", name: "Belt", qty: 2 }]);

    for (let i = 0; i < 2; i++) {
      const again = await push(batch);
      expect(again.json().acks.map((a: { status: string }) => a.status)).toEqual([
        "duplicate",
        "duplicate",
        "duplicate",
      ]);
    }
    const count = await db.pool.query(
      "SELECT count(*)::int AS n FROM applied_mutations WHERE work_order_id = 'wo-idem'",
    );
    expect(count.rows[0].n).toBe(3);
    expect(await row("wo-idem")).toEqual(afterFirst);
  });

  it("answers 400, not 500, to text and ids the database cannot store", async () => {
    const at = (over: object) => ({
      ...setMutation("u-1", "dev-a", NOW - 100, "title", "ok", "wo-text"),
      ...over,
    });
    const hlc = { wall: NOW - 100, counter: 0, node: "__proto__" };
    for (const bad of [
      at({ value: "half \ud83d" }),
      at({ value: "nul \0" }),
      at({ workOrderId: "wo\0" }),
      at({ mutationId: "\udc00" }),
      at({ hlc }),
      at({ field: "followUps", op: "upsertItem", itemId: "f", value: { id: "f", text: "\0" } }),
    ]) {
      const res = await push([bad]);
      expect(res.statusCode, JSON.stringify(bad)).toBe(400);
      expect(res.json().error.code).toBe("validation_error");
    }
    expect(await row("wo-text")).toBeUndefined();
    expect((await push([at({ value: "whole \u{1f600}" })])).statusCode).toBe(200);
  });

  it("accepts a device id that is also an object property name", async () => {
    const res = await push([
      setMutation("n-1", "constructor", NOW - 100, "title", "Named", "wo-node"),
    ]);
    expect(res.statusCode).toBe(200);
    expect(await row("wo-node")).toMatchObject({ title: "Named" });
  });

  it("concurrent conflicting pushes wait on the row lock, equal the shared merge and log one conflict", async () => {
    const a = setMutation("c-a", "dev-a", NOW - 500, "notes", "from a", "wo-race");
    const b = setMutation("c-b", "dev-b", NOW - 400, "notes", "from b", "wo-race");
    await push([setMutation("c-0", "dev-a", NOW - 600, "title", "Race", "wo-race")]);

    const holder = await db.pool.connect();
    let waiting = 0;
    let pending: Promise<unknown>;
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT id FROM work_orders WHERE id = 'wo-race' FOR UPDATE");
      pending = Promise.all([push([a]), push([b])]);
      for (let i = 0; i < 200 && waiting < 2; i++) {
        const res = await db.pool.query(
          `SELECT count(*)::int AS n FROM pg_stat_activity
           WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        );
        waiting = res.rows[0].n;
        if (waiting < 2) await new Promise((r) => setTimeout(r, 25));
      }
    } finally {
      await holder.query("COMMIT");
      holder.release();
    }
    const [ra, rb] = (await pending) as Awaited<ReturnType<typeof push>>[];
    expect(waiting).toBe(2);
    expect([ra?.statusCode, rb?.statusCode]).toEqual([200, 200]);

    const expected = [a, b].reduce(
      (rec, m) => applyMutation(rec, m).record,
      emptyRecord("wo-race"),
    );
    expect(scalarValue(expected, "notes")).toBe("from b");
    expect((await row("wo-race"))?.notes).toBe("from b");
    const conflicts = await db.pool.query(
      "SELECT * FROM conflict_log WHERE work_order_id = 'wo-race'",
    );
    expect(conflicts.rows).toHaveLength(1);
    expect(conflicts.rows[0]).toMatchObject({
      field: "notes",
      winner_mutation_id: "c-b",
      loser_mutation_id: "c-a",
    });

    const listed = await app.inject({ url: "/api/conflicts?workOrderId=wo-race" });
    expect(listed.json().conflicts).toHaveLength(1);
    expect(listed.json().conflicts[0]).toMatchObject({ loserMutationId: "c-a", field: "notes" });
  }, 15_000);

  it("keeps seeded lists and logs no conflict when a seeded order is edited", async () => {
    await db.pool.query(
      `INSERT INTO work_orders (id, title, status, parts_used, follow_ups, sample, created_at, updated_at)
       VALUES ('wo-seeded', 'Seeded', 'open', $1, $2, true, 1, 1)`,
      [
        JSON.stringify([{ id: "p1", name: "Belt", qty: 1 }]),
        JSON.stringify([{ id: "f1", text: "Order valve" }]),
      ],
    );
    const res = await push([
      setMutation("sd-1", "dev-a", NOW - 50, "title", "Edited", "wo-seeded"),
    ]);
    expect(res.json().conflicts).toEqual([]);
    const edited = await row("wo-seeded");
    expect(edited).toMatchObject({ title: "Edited", site: "" });
    expect(edited?.parts_used).toEqual([{ id: "p1", name: "Belt", qty: 1 }]);
    expect(edited?.follow_ups).toEqual([{ id: "f1", text: "Order valve" }]);

    await push([
      {
        mutationId: "sd-2",
        workOrderId: "wo-seeded",
        field: "partsUsed",
        op: "removeItem",
        itemId: "p1",
        hlc: { wall: NOW - 40, counter: 0, node: "dev-a" },
      },
    ]);
    const removed = await row("wo-seeded");
    expect(removed?.parts_used).toEqual([]);
    expect(removed?.follow_ups).toEqual([{ id: "f1", text: "Order valve" }]);
    const log = await db.pool.query("SELECT 1 FROM conflict_log WHERE work_order_id = 'wo-seeded'");
    expect(log.rowCount).toBe(0);
  });

  it("hands a conflict to both devices on pull, with both values, and to no one else", async () => {
    await push([setMutation("cf-a", "dev-a", NOW - 500, "notes", "cracked", "wo-told")]);
    // Pushed twice: the device never got the first response.
    for (let i = 0; i < 2; i++) {
      await push([setMutation("cf-b", "dev-b", NOW - 400, "notes", "fine", "wo-told")]);
    }
    const conflictsFor = async (query: string) =>
      (await app.inject({ url: `/api/sync?cursor=0${query}` }))
        .json<{ conflicts: { workOrderId: string }[] }>()
        .conflicts.filter((c) => c.workOrderId === "wo-told");
    const told = {
      field: "notes",
      winnerMutationId: "cf-b",
      loserMutationId: "cf-a",
      winnerNode: "dev-b",
      loserNode: "dev-a",
      winner: { value: "fine" },
      loser: { value: "cracked" },
    };
    for (const node of ["dev-a", "dev-b"]) {
      const got = await conflictsFor(`&node=${node}`);
      expect(got).toHaveLength(1);
      expect(got[0]).toMatchObject(told);
    }
    expect(await conflictsFor("&node=dev-c")).toEqual([]);
    expect(await conflictsFor("")).toEqual([]);
  });

  it("does not log an edit whose author had seen the value it replaces", async () => {
    const first = setMutation("sn-a", "dev-a", NOW - 500, "notes", "one", "wo-seen");
    await push([first]);
    const later = setMutation("sn-b", "dev-b", NOW - 400, "notes", "two", "wo-seen");
    const res = await push([{ ...later, seen: first.hlc }]);
    expect(res.json().conflicts).toEqual([]);
    const blind = setMutation("sn-c", "dev-c", NOW - 300, "notes", "three", "wo-seen");
    const second = await push([{ ...blind, seen: first.hlc }]);
    expect(second.json().conflicts).toHaveLength(1);
    expect(second.json().conflicts[0]).toMatchObject({ loserMutationId: "sn-b" });
  });

  it("pull with a cursor returns only records changed after it", async () => {
    await push([setMutation("p-1", "dev-a", NOW - 300, "title", "One", "wo-pull-1")]);
    const first = await pull(0);
    expect(ids(first)).toContain("wo-pull-1");

    await push([setMutation("p-2", "dev-a", NOW - 200, "title", "Two", "wo-pull-2")]);
    const second = await pull(first.cursor);
    expect(ids(second)).toEqual(["wo-pull-2"]);
    expect(second.records[0]?.workOrder.title).toBe("Two");
    expect(second.cursor).toBeGreaterThan(first.cursor);

    const empty = await pull(second.cursor);
    expect(empty.records).toEqual([]);
    expect(empty.cursor).toBe(second.cursor);

    await push([setMutation("p-3", "dev-a", NOW - 100, "title", "One again", "wo-pull-1")]);
    expect(ids(await pull(second.cursor))).toEqual(["wo-pull-1"]);
  });

  it("never hands out a cursor past a write that is not committed yet", async () => {
    const waitingFor = async (n: number, orDone: () => boolean) => {
      for (let i = 0; i < 200 && !orDone(); i++) {
        const res = await db.pool.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM pg_stat_activity
           WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        );
        if ((res.rows[0]?.n ?? 0) >= n) return;
        await new Promise((r) => setTimeout(r, 25));
      }
    };
    await push([setMutation("lc-0", "dev-a", NOW - 300, "title", "Old", "wo-slow")]);
    // Stops a push after it took its sequence value and before it commits.
    await db.pool.query(
      `CREATE FUNCTION stall() RETURNS trigger LANGUAGE plpgsql AS
         'BEGIN PERFORM pg_advisory_xact_lock(4242, 1); RETURN NULL; END';
       CREATE TRIGGER stall AFTER UPDATE ON work_orders
         FOR EACH ROW WHEN (NEW.id = 'wo-slow') EXECUTE FUNCTION stall()`,
    );
    const holder = await db.pool.connect();
    let slow: ReturnType<typeof push> | undefined;
    let quick: ReturnType<typeof push> | undefined;
    let between: Pulled;
    try {
      await holder.query("SELECT pg_advisory_lock(4242, 1)");
      slow = push([setMutation("lc-1", "dev-a", NOW - 200, "title", "New", "wo-slow")]);
      void slow.then(() => undefined);
      await waitingFor(1, () => false);
      let quickDone = false;
      quick = push([setMutation("lc-2", "dev-b", NOW - 200, "title", "Quick", "wo-quick")]);
      void quick.then(() => (quickDone = true));
      await waitingFor(2, () => quickDone);
      between = await pull(0);
      expect(between.records.find((r) => r.workOrder.id === "wo-slow")?.workOrder.title).toBe(
        "Old",
      );
    } finally {
      await holder.query("SELECT pg_advisory_unlock(4242, 1)");
      holder.release();
      await Promise.all([slow, quick]);
      await db.pool.query("DROP TRIGGER stall ON work_orders; DROP FUNCTION stall()");
    }
    const after = await pull(between.cursor);
    expect(ids(after).sort()).toEqual(["wo-quick", "wo-slow"]);
  }, 15_000);

  it("reports the newest sequence value, so a device can tell that the server started over", async () => {
    const all = await pull(0);
    expect(all.head).toBe(all.cursor);
    expect(await pull(all.cursor + 500)).toMatchObject({
      records: [],
      cursor: all.cursor + 500,
      head: all.head,
    });
  });

  it("rejects a malformed mutation with 400 and the issue path", async () => {
    const bad = { ...setMutation("m-1", "dev-a", NOW, "title", "x"), op: "rename" };
    const res = await push([bad]);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("validation_error");
    expect(res.json().error.message).toContain("mutations.0");
    const missing = await push([{ ...setMutation("m-2", "dev-a", NOW, "title", "x"), hlc: {} }]);
    expect(missing.statusCode).toBe(400);
    expect(missing.json().error.message).toContain("mutations.0.hlc.wall");
  });

  it("rejects an unknown field or wrong value type with the value path", async () => {
    const unknown = await push([setMutation("m-3", "dev-a", NOW, "colour", "red")]);
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json().error.message).toContain("mutations.0.field");
    const wrong = await push([setMutation("m-4", "dev-a", NOW, "status", "finished")]);
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error.message).toContain("mutations.0.value");
    expect(await row("wo-1")).toBeUndefined();
  });

  it("returns 409 clock_skew for an HLC more than five minutes ahead and writes nothing", async () => {
    const skewed = setMutation("s-1", "dev-a", NOW + 5 * MINUTE + 1, "title", "x", "wo-skew");
    const res = await push([setMutation("s-0", "dev-a", NOW, "title", "ok", "wo-skew"), skewed]);
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatchObject({ code: "clock_skew", serverTime: NOW });
    expect(await row("wo-skew")).toBeUndefined();

    const edge = await push([
      setMutation("s-2", "dev-a", NOW + 5 * MINUTE, "title", "ok", "wo-skew"),
    ]);
    expect(edge.statusCode).toBe(200);
    expect(await row("wo-skew")).toBeDefined();
  });
});
