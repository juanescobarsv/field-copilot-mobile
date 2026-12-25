import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSyncEngine, fixedClock, type WorkOrder } from "@field/shared";
import { createAppModel, pillFor } from "../src/app-model";
import { readOutbox } from "../src/db/schema";
import { openNodeDb, type NodeDb } from "./support/node-db";
import { createSyncServer } from "./support/sync-server";

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const seed = (id: string): WorkOrder => ({
  id,
  title: "Pump",
  status: "open",
  site: "",
  asset: "",
  notes: "",
  transcript: "",
  partsUsed: [],
  followUps: [],
  sample: true,
  seq: 1,
  createdAt: NOW,
  updatedAt: NOW,
});

describe("two devices and one server", () => {
  let dir: string;
  let dbs: NodeDb[];
  let serverClock: ReturnType<typeof fixedClock>;
  let server: ReturnType<typeof createSyncServer>;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "two-"));
    dbs = [];
    serverClock = fixedClock(NOW);
    server = createSyncServer(serverClock, [seed("wo-1"), seed("wo-2"), seed("wo-3")]);
  });
  afterEach(() => {
    for (const db of dbs) db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  function device(name: string, offset = 0, file = `${name}.db`) {
    const clock = fixedClock(serverClock.now() + offset);
    const db = openNodeDb(join(dir, file));
    dbs.push(db);
    let n = 0;
    const model = createAppModel({ db, clock, newId: () => `${name}-${++n}` });
    const engine = createSyncEngine({
      store: model.syncStore,
      transport: server.transport,
      timers: { setTimeout: () => 0, clearTimeout: () => {} },
      onEvent: model.onSyncEvent,
    });
    model.bindEngine(engine);
    const order = (id: string) => model.local.getState().orders.find((o) => o.id === id)!;
    return {
      db,
      model,
      engine,
      clock,
      order,
      sync: () => engine.requestSync(),
      pill: (id: string) => pillFor(model.view.getState(), id).label,
      conflicts: () =>
        model.view.getState().conflicts.map((c) => ({ won: c.winnerValue, lost: c.loserValue })),
    };
  }
  type Device = ReturnType<typeof device>;
  const wait = (ms: number, ...devices: Device[]) => {
    serverClock.advance(ms);
    for (const d of devices) d.clock.advance(ms);
  };

  it("an edit made after seeing another device's edit wins, even with a slower clock", async () => {
    const a = device("a", 3 * MINUTE);
    const b = device("b");
    await a.sync();
    a.model.editField("wo-1", "status", "in_progress");
    await a.sync();
    wait(MINUTE, a, b);
    await b.sync();
    expect(b.order("wo-1").status).toBe("in_progress");
    b.model.editField("wo-1", "status", "done");
    await b.sync();
    expect(b.order("wo-1").status).toBe("done");
    expect(server.order("wo-1").status).toBe("done");
  });

  // The device may hold the last copy of an edit that the old database had accepted.
  it.each([
    ["the same seeds", () => [seed("wo-1"), seed("wo-2"), seed("wo-3")]],
    ["no records", () => []],
  ])(
    "keeps accepted edits when the server database is replaced by one with %s",
    async (_, rows) => {
      const before = device("a");
      await before.sync();
      before.model.editField("wo-1", "notes", "Seal is cracked");
      before.model.editField("wo-3", "notes", "Checked twice");
      await before.sync();
      for (let i = 0; i < 130; i++) before.model.editField("wo-2", "asset", `Boiler ${i}`);
      await before.sync();
      expect(before.model.syncStore.getCursor()).toBeGreaterThan(130);
      expect(readOutbox(before.db)).toEqual([]);

      server = createSyncServer(serverClock, rows());
      const after = device("a-again", 0, "a.db");
      await after.sync();
      after.model.editField("wo-3", "status", "done");
      await after.sync();
      await after.sync();
      expect(server.order("wo-3").status).toBe("done");
      expect(after.order("wo-1")).toMatchObject({ title: "Pump", notes: "Seal is cracked" });
      expect(after.order("wo-2").asset).toBe("Boiler 129");
      expect(after.order("wo-3")).toMatchObject({
        title: "Pump",
        notes: "Checked twice",
        status: "done",
      });
    },
  );

  it("re-reads the records once after an upgrade, so older remote edits count as seen", async () => {
    const a = device("a", 3 * MINUTE);
    const old = device("b");
    await a.sync();
    a.model.editField("wo-1", "status", "in_progress");
    await a.sync();
    await old.sync();
    // What a version without the clock fix left behind.
    old.db.run("DELETE FROM meta WHERE key IN ('hlc', 'observed_hlc')");
    old.db.exec("DROP TABLE IF EXISTS seen_registers");
    old.db.run("UPDATE meta SET value = '900' WHERE key = 'sync_cursor'");
    const b = device("b", 0, "b.db");
    await b.sync();
    b.model.editField("wo-1", "status", "done");
    await b.sync();
    expect(server.order("wo-1").status).toBe("done");
    expect(b.conflicts()).toEqual([]);
  });

  describe("a device whose clock was wrong", () => {
    it("delivers its edits and keeps pulling after the clock is corrected", async () => {
      const a = device("a", DAY);
      const other = device("o");
      await a.sync();
      await other.sync();
      a.model.editField("wo-1", "notes", "wrong clock");
      a.clock.advance(-DAY);
      a.model.editField("wo-2", "notes", "clock fixed");
      other.model.editField("wo-3", "title", "From the office");
      await other.sync();
      await a.sync();
      expect(readOutbox(a.db)).toEqual([]);
      expect(a.model.view.getState().failures).toBe(0);
      expect(server.order("wo-1").notes).toBe("wrong clock");
      expect(server.order("wo-2").notes).toBe("clock fixed");
      expect(a.order("wo-3").title).toBe("From the office");

      wait(MINUTE, a, other);
      await other.sync();
      other.model.editField("wo-1", "notes", "seen, then changed");
      await other.sync();
      await a.sync();
      expect(a.order("wo-1").notes).toBe("seen, then changed");
      const next = a.model.editField("wo-1", "notes", "last word");
      expect(next.hlc.wall).toBeLessThan(serverClock.now() + 5 * MINUTE);
      await a.sync();
      expect(server.order("wo-1").notes).toBe("last word");
    });

    it("keeps syncing while the clock is still wrong", async () => {
      const a = device("a", DAY);
      await a.sync();
      for (const text of ["one", "two", "three"]) {
        a.model.editField("wo-1", "notes", text);
        await a.sync();
        expect(server.order("wo-1").notes).toBe(text);
      }
    });

    it("keeps a corrected edit above one the server accepted from a fast clock", async () => {
      const a = device("a", 4 * MINUTE);
      await a.sync();
      a.model.editField("wo-1", "notes", "accepted");
      await a.sync();
      expect(readOutbox(a.db)).toEqual([]);
      expect(server.order("wo-1").notes).toBe("accepted");
      a.clock.advance(DAY);
      a.model.editField("wo-1", "notes", "a day ahead");
      await a.sync();
      expect(readOutbox(a.db)).toEqual([]);
      expect(server.order("wo-1").notes).toBe("a day ahead");
      expect(a.order("wo-1").notes).toBe("a day ahead");
    });

    it("does not order a corrected edit below its own accepted one", async () => {
      const a = device("a", 4 * MINUTE);
      await a.sync();
      server.losePushResponses(true);
      a.model.editField("wo-1", "notes", "first");
      await a.sync();
      expect(server.order("wo-1").notes).toBe("first");
      expect(readOutbox(a.db)).toHaveLength(1);
      server.losePushResponses(false);
      a.clock.advance(DAY);
      a.model.editField("wo-1", "notes", "second");
      await a.sync();
      expect(server.order("wo-1").notes).toBe("second");
      expect(a.order("wo-1").notes).toBe("second");

      a.clock.advance(-DAY);
      a.model.editField("wo-1", "notes", "third");
      await a.sync();
      expect(server.order("wo-1").notes).toBe("third");
    });
  });

  it("still pulls when the push fails", async () => {
    const a = device("a");
    const other = device("o");
    await a.sync();
    await other.sync();
    other.model.editField("wo-3", "title", "From the office");
    await other.sync();
    server.transport.push = () => Promise.reject(new Error("sync request failed: 500"));
    a.model.editField("wo-1", "notes", "stuck");
    await a.sync();
    expect(a.order("wo-3").title).toBe("From the office");
    expect(a.order("wo-1").notes).toBe("stuck");
    expect(readOutbox(a.db)).toHaveLength(1);
    expect(a.model.view.getState().lastError).toContain("500");
  });

  describe("conflict log", () => {
    it("tells the loser when the push response was lost", async () => {
      const a = device("a");
      const b = device("b");
      await a.sync();
      await b.sync();
      a.engine.setManualOffline(true);
      a.model.editField("wo-1", "status", "blocked");
      wait(MINUTE, a, b);
      b.model.editField("wo-1", "status", "done");
      await b.sync();
      server.losePushResponses(true);
      a.engine.setManualOffline(false);
      await a.sync();
      server.losePushResponses(false);
      await a.sync();
      expect(a.order("wo-1").status).toBe("done");
      expect(a.pill("wo-1")).toBe("Conflict");
      expect(a.conflicts()).toEqual([{ won: "done", lost: "blocked" }]);
    });

    it("tells a device whose synced edit was overwritten later by one that had not seen it", async () => {
      const a = device("a");
      const b = device("b");
      await a.sync();
      await b.sync();
      b.engine.setManualOffline(true);
      a.model.editField("wo-1", "notes", "valve is cracked");
      await a.sync();
      wait(MINUTE, a, b);
      b.model.editField("wo-1", "notes", "looks fine");
      b.engine.setManualOffline(false);
      await b.sync();
      await a.sync();
      await a.sync();
      const row = [{ won: "looks fine", lost: "valve is cracked" }];
      expect(a.order("wo-1").notes).toBe("looks fine");
      expect(a.pill("wo-1")).toBe("Conflict");
      expect(a.conflicts()).toEqual(row);
      expect(b.pill("wo-1")).toBe("Synced");
      expect(b.conflicts()).toEqual(row);
      a.model.markSeen("wo-1");
      await a.sync();
      expect(a.pill("wo-1")).toBe("Synced");
    });

    it("logs nothing when the editor had seen the older value", async () => {
      const a = device("a");
      const b = device("b");
      await a.sync();
      a.model.editField("wo-1", "status", "in_progress");
      await a.sync();
      wait(30 * MINUTE, a, b);
      await b.sync();
      b.model.editField("wo-1", "status", "done");
      await b.sync();
      await a.sync();
      expect(server.log).toEqual([]);
      expect(b.conflicts()).toEqual([]);
      expect(a.conflicts()).toEqual([]);
      expect(a.pill("wo-1")).toBe("Synced");
    });
  });
});
