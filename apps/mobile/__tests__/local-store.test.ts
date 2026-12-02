import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareHlc, fixedClock, type WorkOrder } from "@field/shared";
import { insertWorkOrder, readOutbox, readWorkOrders } from "../src/db/schema";
import type { SqlDb } from "../src/db/sql-db";
import { createLocalStore } from "../src/store/local-store";
import { openNodeDb, type NodeDb } from "./support/node-db";

const CLOCK_START = 1_000_000;

const order: WorkOrder = {
  id: "wo-1",
  title: "Replace filter",
  status: "open",
  site: "Plant 4",
  asset: "Pump A",
  notes: "",
  transcript: "",
  partsUsed: [],
  followUps: [],
  sample: true,
  seq: 1,
  createdAt: CLOCK_START,
  updatedAt: CLOCK_START,
};

function counterIds(): () => string {
  let n = 0;
  return () => `id-${String(++n).padStart(6, "0")}`;
}

let dir: string;
const open: NodeDb[] = [];

function openDb(file = "app.db"): NodeDb {
  const db = openNodeDb(join(dir, file));
  open.push(db);
  return db;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "field-t03-"));
});

afterEach(() => {
  for (const db of open.splice(0)) db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("local store", () => {
  it("50 random edits produce 50 outbox rows with unique ids and strictly increasing HLCs", () => {
    const db = openDb();
    const clock = fixedClock(CLOCK_START);
    const store = createLocalStore({ db, clock, newId: counterIds() });
    insertWorkOrder(db, order);
    store.getState();
    store.reload();

    let seed = 12345;
    const next = (max: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % max;
    };
    const fields = ["title", "notes", "site"] as const;
    for (let i = 0; i < 50; i++) {
      clock.advance(next(3));
      store.editField("wo-1", fields[next(fields.length)]!, `v${next(1000)}`);
    }

    const rows = readOutbox(db);
    expect(rows).toHaveLength(50);
    expect(new Set(rows.map((m) => m.mutationId)).size).toBe(50);
    for (let i = 1; i < rows.length; i++) {
      expect(compareHlc(rows[i - 1]!.hlc, rows[i]!.hlc)).toBeLessThan(0);
    }
    expect(rows.some((m) => m.hlc.counter > 0)).toBe(true);
    expect(rows.every((m) => m.hlc.node === store.getState().nodeId)).toBe(true);
  }, 15_000);

  it("rolls back the record change when the outbox insert fails", () => {
    const real = openDb();
    const failing: SqlDb = {
      ...real,
      run: (sql, params) => {
        if (sql.startsWith("INSERT INTO outbox")) throw new Error("outbox write failed");
        real.run(sql, params);
      },
      transaction: (fn) => real.transaction(fn),
    };
    const store = createLocalStore({
      db: failing,
      clock: fixedClock(CLOCK_START),
      newId: counterIds(),
    });
    insertWorkOrder(real, order);
    store.reload();

    expect(() => store.editField("wo-1", "title", "Changed")).toThrow("outbox write failed");

    expect(readWorkOrders(real)[0]!.title).toBe("Replace filter");
    expect(store.getState().orders[0]!.title).toBe("Replace filter");
    expect(readOutbox(real)).toHaveLength(0);

    const good = createLocalStore({
      db: real,
      clock: fixedClock(CLOCK_START),
      newId: counterIds(),
    });
    good.editField("wo-1", "title", "Changed");
    expect(readWorkOrders(real)[0]!.title).toBe("Changed");
    expect(readOutbox(real)).toHaveLength(1);
  });

  it("keeps state across a store reload from the same DB file", () => {
    const first = openDb();
    const clock = fixedClock(CLOCK_START);
    const store = createLocalStore({ db: first, clock, newId: counterIds() });
    insertWorkOrder(first, order);
    store.reload();
    clock.advance(5);
    const m1 = store.editField("wo-1", "notes", "Filter replaced");
    const nodeId = store.getState().nodeId;
    first.close();
    open.splice(open.indexOf(first), 1);

    const reopened = openDb();
    const store2 = createLocalStore({ db: reopened, clock, newId: counterIds() });
    expect(store2.getState().nodeId).toBe(nodeId);
    expect(store2.getState().orders[0]!.notes).toBe("Filter replaced");
    expect(readOutbox(reopened).map((m) => m.mutationId)).toEqual([m1.mutationId]);

    const m2 = store2.editField("wo-1", "notes", "Second");
    expect(compareHlc(m1.hlc, m2.hlc)).toBeLessThan(0);
  });

  it("rejects unknown work orders and invalid values without writing", () => {
    const db = openDb();
    const store = createLocalStore({ db, clock: fixedClock(CLOCK_START), newId: counterIds() });
    insertWorkOrder(db, order);
    store.reload();

    expect(() => store.editField("missing", "title", "x")).toThrow("unknown work order");
    expect(() => store.editField("wo-1", "status", "not-a-status")).toThrow();
    expect(readOutbox(db)).toHaveLength(0);
    store.editField("wo-1", "status", "done");
    expect(readOutbox(db)).toHaveLength(1);
  });
});
