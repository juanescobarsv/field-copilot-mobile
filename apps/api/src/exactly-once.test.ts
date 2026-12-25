import {
  applyMutation,
  compareHlc,
  createHttpTransport,
  createSyncEngine,
  fixedClock,
  materialize,
  maxHlc,
  mergePulled,
  newestPulledHlc,
  observeHlc,
  registerKey,
  restampSkewed,
  seedRegisters,
  tickHlc,
  winnerOf,
  WorkOrder,
  type Conflict,
  type Hlc,
  type MergeRecord,
  type Mutation,
  type PulledRecord,
  type SyncEngine,
  type SyncStore,
  type SyncTransport,
} from "@field/shared";
import * as fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { migrate } from "./db/migrate.js";
import { createTestDb, type TestDb } from "./test-db.js";

const NOW = 1_700_000_000_000;
const ORDER_IDS = ["wo-1", "wo-2", "wo-3"];

type Fault = "ok" | "dropRequest" | "dropResponse" | "duplicate";
type EditKind = "title" | "status" | "notes" | "partAdd" | "partRemove" | "followAdd";
type Cmd =
  | { k: "edit"; d: number; wo: number; kind: EditKind; n: number }
  | { k: "sync"; d: number }
  | { k: "offline"; d: number; off: boolean }
  | { k: "tick"; ms: number };
type Scenario = { devices: number; offsets: number[]; faults: Fault[][]; cmds: Cmd[] };
type Plant =
  | "ackBeforeSend"
  | "freshIdOnRetry"
  | "ignorePulled"
  | "ignoreRemoteClock"
  | "keepWrongClock"
  | "forgetSeen"
  | "neverReconnect"
  | "serverDropsNotes"
  | "serverNoDedup";

const seedWorkOrder = (id: string, i: number): WorkOrder =>
  WorkOrder.parse({
    id,
    title: `seed ${i}`,
    status: "open",
    site: "",
    asset: "",
    notes: "",
    transcript: "",
    partsUsed: [{ id: "p0", name: "seed-part", qty: 1 }],
    followUps: [],
    sample: true,
    seq: 0,
    createdAt: NOW,
    updatedAt: NOW,
  });

const pickContent = (w: WorkOrder | undefined) =>
  w && {
    title: w.title,
    status: w.status,
    site: w.site,
    asset: w.asset,
    notes: w.notes,
    transcript: w.transcript,
    partsUsed: w.partsUsed,
    followUps: w.followUps,
  };

const STATUSES = ["open", "in_progress", "blocked", "done"] as const;

const scenarioArb: fc.Arbitrary<Scenario> = fc.record({
  devices: fc.constantFrom(2, 3),
  // A slow clock, a fast one the server still accepts, and one that is a day wrong.
  offsets: fc.array(fc.constantFrom(0, -180_000, 180_000, 86_400_000), {
    minLength: 3,
    maxLength: 3,
  }),
  faults: fc.array(
    fc.array(fc.constantFrom<Fault>("ok", "dropRequest", "dropResponse", "duplicate"), {
      maxLength: 12,
    }),
    { minLength: 3, maxLength: 3 },
  ),
  cmds: fc.array(
    fc.oneof(
      {
        weight: 6,
        arbitrary: fc.record({
          k: fc.constant("edit" as const),
          d: fc.nat(2),
          wo: fc.nat(2),
          kind: fc.constantFrom<EditKind>(
            "title",
            "status",
            "notes",
            "partAdd",
            "partRemove",
            "followAdd",
          ),
          n: fc.nat(3),
        }),
      },
      { weight: 3, arbitrary: fc.record({ k: fc.constant("sync" as const), d: fc.nat(2) }) },
      {
        weight: 3,
        arbitrary: fc.record({
          k: fc.constant("offline" as const),
          d: fc.nat(2),
          off: fc.boolean(),
        }),
      },
      {
        weight: 2,
        arbitrary: fc.record({
          k: fc.constant("tick" as const),
          ms: fc.integer({ min: 0, max: 5000 }),
        }),
      },
    ),
    { minLength: 10, maxLength: 40 },
  ),
});

function mutationFor(
  id: string,
  node: string,
  hlc: Hlc,
  workOrderId: string,
  kind: EditKind,
  n: number,
): Mutation {
  const base = { mutationId: id, workOrderId, hlc };
  switch (kind) {
    case "title":
    case "notes":
      return { ...base, field: kind, op: "set", value: `${kind}-${n}` };
    case "status":
      return { ...base, field: "status", op: "set", value: STATUSES[n % STATUSES.length] };
    case "partAdd":
      return {
        ...base,
        field: "partsUsed",
        op: "upsertItem",
        itemId: `p${n % 3}`,
        value: { id: `p${n % 3}`, name: `${node}-part`, qty: n },
      };
    case "partRemove":
      return { ...base, field: "partsUsed", op: "removeItem", itemId: `p${n % 3}` };
    case "followAdd":
      return {
        ...base,
        field: "followUps",
        op: "upsertItem",
        itemId: `f${n % 2}`,
        value: { id: `f${n % 2}`, text: `${node}-follow-${n}` },
      };
  }
}

const pairOf = (c: Conflict) => JSON.stringify([c.winnerMutationId, c.loserMutationId]);

class Device {
  readonly outbox: Mutation[] = [];
  readonly base = new Map<string, PulledRecord>();
  readonly created: string[] = [];
  readonly made = new Map<string, Mutation>();
  readonly told = new Map<string, Conflict>();
  observed: Hlc;
  cursor = 0;
  hlc: Hlc;
  seq = 0;
  engine!: SyncEngine;
  /** [edit, older edit its author had pulled] pairs: replacing those is not a conflict. */
  readonly sawBefore = new Set<string>();
  readonly lostToOlder: string[] = [];
  private readBefore = new Set<string>();
  private retryCount = 0;

  constructor(
    readonly node: string,
    private readonly now: () => number,
    private readonly plant: Plant | undefined,
  ) {
    this.hlc = { wall: 0, counter: 0, node };
    this.observed = this.hlc;
  }

  private observe(hlc: Hlc): void {
    this.observed = maxHlc(this.observed, hlc);
    if (this.plant !== "ignoreRemoteClock") this.hlc = observeHlc(this.hlc, hlc);
  }

  store(): SyncStore {
    return {
      nodeId: () => this.node,
      readOutbox: (limit) => {
        const batch = this.outbox.slice(0, limit);
        if (this.plant === "ackBeforeSend") this.outbox.splice(0, batch.length);
        if (this.plant === "freshIdOnRetry") {
          return batch.map((m, i) => {
            if (!this.readBefore.has(m.mutationId)) {
              this.readBefore.add(m.mutationId);
              return m;
            }
            const renamed = { ...m, mutationId: `${m.mutationId}~${++this.retryCount}` };
            this.outbox[i] = renamed;
            this.readBefore.add(renamed.mutationId);
            return renamed;
          });
        }
        return batch;
      },
      ack: (ids) => {
        for (const id of ids) {
          const i = this.outbox.findIndex((m) => m.mutationId === id);
          if (i < 0) continue;
          for (const m of this.outbox.splice(i, 1)) this.observe(m.hlc);
        }
      },
      getCursor: () => this.cursor,
      setCursor: (c) => {
        this.cursor = c;
      },
      applyPulled: (records) => {
        if (this.plant === "ignorePulled" && this.base.size > 0) return;
        const newest = newestPulledHlc(records);
        if (newest) this.observe(newest);
        for (const r of records) this.base.set(r.workOrder.id, r);
      },
      addConflicts: (conflicts) => {
        for (const c of conflicts) this.told.set(pairOf(c), c);
      },
      setAside: () => {},
      restampSkewed: (serverNow) => {
        if (this.plant === "keepWrongClock") return 0;
        const { restamped, clock } = restampSkewed(this.outbox, this.observed, serverNow);
        for (const m of restamped) {
          this.outbox[this.outbox.findIndex((q) => q.mutationId === m.mutationId)] = m;
          this.made.set(m.mutationId, m);
        }
        if (restamped.length > 0) this.hlc = clock;
        return restamped.length;
      },
    };
  }

  edit(workOrderId: string, kind: EditKind, n: number): void {
    this.hlc = tickHlc(this.hlc, this.now());
    const made = mutationFor(
      `${this.node}-${++this.seq}`,
      this.node,
      this.hlc,
      workOrderId,
      kind,
      n,
    );
    const register = this.base.get(workOrderId)?.registers[registerKey(made)];
    const seen = register && this.plant !== "forgetSeen" ? winnerOf(register).hlc : undefined;
    const m: Mutation = seen ? { ...made, seen } : made;
    this.created.push(m.mutationId);
    this.made.set(m.mutationId, m);
    this.outbox.push(m);
    for (const e of Object.values(register?.byNode ?? {})) {
      this.sawBefore.add(JSON.stringify([m.mutationId, e.mutationId]));
      if (compareHlc(m.hlc, e.hlc) <= 0)
        this.lostToOlder.push(`${m.mutationId} <= ${e.mutationId}`);
    }
  }

  view(): WorkOrder[] {
    return [...this.base.values()]
      .map((r) => mergePulled(r, this.outbox))
      .sort((a, b) => (a.id < b.id ? -1 : 1));
  }
}

const stats = { edits: 0, exactlyOnce: 0, conflicts: 0, duplicateAcks: 0 };
const injected: Record<Fault, number> = { ok: 0, dropRequest: 0, dropResponse: 0, duplicate: 0 };

describe("exactly-once sync across faults", () => {
  let db: TestDb;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    db = await createTestDb();
    await migrate(db.pool);
    app = await buildApp({
      env: { DATABASE_URL: db.url, LOG_LEVEL: "silent" },
      clock: fixedClock(NOW + 3_600_000),
    });
  }, 30_000);
  afterAll(async () => {
    await app.close();
    await db.drop();
  }, 30_000);

  let activePlant: Plant | undefined;
  let violations: string[] = [];

  const injectFetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const path = url.replace("http://api", "");
    let payload = init?.body === undefined ? undefined : String(init.body);
    let swallowed: string[] = [];
    if (payload !== undefined && activePlant === "serverNoDedup") {
      const ids = (JSON.parse(payload) as { mutations: Mutation[] }).mutations.map(
        (m) => m.mutationId,
      );
      await db.pool.query("DELETE FROM applied_mutations WHERE mutation_id = ANY($1)", [ids]);
    }
    if (payload !== undefined && activePlant === "serverDropsNotes") {
      const all = (JSON.parse(payload) as { mutations: Mutation[] }).mutations;
      const dropped = all.filter((m) => m.field === "notes");
      swallowed = dropped.map((m) => m.mutationId);
      for (const m of dropped) {
        await db.pool.query(
          "INSERT INTO applied_mutations (mutation_id, work_order_id, applied_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
          [m.mutationId, m.workOrderId, NOW],
        );
      }
      const kept = all.filter((m) => m.field !== "notes");
      if (kept.length === 0) {
        const acks = swallowed.map((mutationId) => ({ mutationId, status: "applied" }));
        return new Response(JSON.stringify({ acks, conflicts: [] }), { status: 200 });
      }
      payload = JSON.stringify({ mutations: kept });
    }
    const res = await app.inject({
      method: (init?.method ?? "GET") as "GET" | "POST",
      url: path,
      ...(payload === undefined ? {} : { payload }),
      headers: { "content-type": "application/json" },
    });
    if (swallowed.length > 0) {
      const body = res.json<{ acks: unknown[] }>();
      body.acks.push(...swallowed.map((mutationId) => ({ mutationId, status: "applied" })));
      return new Response(JSON.stringify(body), { status: res.statusCode });
    }
    return new Response(res.body, { status: res.statusCode });
  };

  function faultyTransport(queue: Fault[]): SyncTransport {
    const http = createHttpTransport("http://api", injectFetch);
    return {
      async push(mutations) {
        const fault = queue.shift() ?? "ok";
        injected[fault]++;
        if (fault === "dropRequest") throw new Error("request dropped");
        const res = await http.push(mutations);
        if (fault === "duplicate") {
          const again = await http.push(mutations);
          stats.duplicateAcks += again.acks.length;
          for (const a of again.acks) {
            if (a.status !== "duplicate") violations.push(`${a.mutationId} re-applied`);
          }
        }
        if (fault === "dropResponse") throw new Error("response dropped");
        return res;
      },
      async pull(cursor, node) {
        const fault = queue.shift() ?? "ok";
        if (fault === "dropRequest") throw new Error("request dropped");
        const res = await http.pull(cursor, node);
        if (fault === "dropResponse") throw new Error("response dropped");
        return res;
      },
    };
  }

  async function reset() {
    await db.pool.query("TRUNCATE applied_mutations, conflict_log");
    await db.pool.query("DELETE FROM work_orders");
    for (const [i, id] of ORDER_IDS.entries()) {
      await db.pool.query(
        `INSERT INTO work_orders (id, title, status, parts_used, follow_ups, sample, created_at, updated_at)
         VALUES ($1, $2, 'open', $3, '[]', true, $4, $4)`,
        [id, `seed ${i}`, JSON.stringify(seedWorkOrder(id, i).partsUsed), NOW],
      );
    }
  }

  async function serverView(): Promise<WorkOrder[]> {
    const res = await app.inject({ url: "/api/sync?cursor=0" });
    const body = res.json<{ records: { workOrder: WorkOrder }[] }>();
    return body.records.map((r) => r.workOrder).sort((a, b) => (a.id < b.id ? -1 : 1));
  }

  async function runScenario(sc: Scenario, plant: Plant | undefined): Promise<void> {
    await reset();
    activePlant = plant;
    violations = [];
    const clock = fixedClock(NOW);
    const timers = {
      setTimeout: () => 0,
      clearTimeout: () => {},
    };
    const scripts = sc.faults.map((f) => [...f]);
    const devices = Array.from({ length: sc.devices }, (_, i) => {
      const d = new Device(`dev-${i}`, () => clock.now() + (sc.offsets[i] ?? 0), plant);
      d.engine = createSyncEngine({
        store: d.store(),
        transport: faultyTransport(scripts[i] ?? []),
        timers,
      });
      return d;
    });
    for (const d of devices) await d.engine.requestSync();

    for (const c of sc.cmds) {
      if (c.k === "tick") {
        clock.advance(c.ms);
        continue;
      }
      const d = devices[c.d % devices.length];
      if (!d) continue;
      if (c.k === "edit") {
        d.edit(ORDER_IDS[c.wo % ORDER_IDS.length] as string, c.kind, c.n);
        await d.engine.requestSync();
      } else if (c.k === "sync") await d.engine.requestSync();
      else {
        d.engine.setManualOffline(c.off);
        await d.engine.requestSync();
      }
    }

    for (const script of scripts) script.length = 0;
    for (const [i, d] of devices.entries()) {
      if (plant === "neverReconnect" && i === 0) continue;
      d.engine.setManualOffline(false);
    }
    for (let round = 0; round < 3; round++) {
      for (const [i, d] of devices.entries()) {
        if (plant === "neverReconnect" && i === 0) continue;
        await d.engine.requestSync();
      }
    }

    const created = devices.flatMap((d) => d.created);
    const applied = (await db.pool.query("SELECT mutation_id FROM applied_mutations")).rows.map(
      (r: { mutation_id: string }) => r.mutation_id,
    );
    expect([...applied].sort()).toEqual([...created].sort());
    expect(violations).toEqual([]);
    for (const d of devices) expect(d.outbox).toEqual([]);
    const server = await serverView();
    for (const d of devices) expect(d.view()).toEqual(server);
    for (const [i, id] of ORDER_IDS.entries()) {
      const seedOrder = seedWorkOrder(id, i);
      let record: MergeRecord = { id, registers: seedRegisters(seedOrder, {}) };
      for (const m of devices.flatMap((d) => [...d.made.values()])) {
        if (m.workOrderId === id) record = applyMutation(record, m).record;
      }
      const expected = materialize(seedOrder, record);
      const actual = server.find((w) => w.id === id);
      expect(pickContent(actual)).toEqual(pickContent(expected));
    }

    // An edit always orders after every write its author could see on the screen.
    expect(devices.flatMap((d) => d.lostToOlder)).toEqual([]);
    const logged = (
      await db.pool.query<{ w: string; l: string; winner: string; loser: string }>(
        `SELECT winner_mutation_id AS w, loser_mutation_id AS l, detail->>'winnerNode' AS winner,
           detail->>'loserNode' AS loser FROM conflict_log`,
      )
    ).rows;
    for (const d of devices) {
      const mine = logged.filter((c) => c.winner === d.node || c.loser === d.node);
      expect([...d.told.keys()].sort()).toEqual(mine.map((c) => JSON.stringify([c.w, c.l])).sort());
    }
    const seenPairs = devices.flatMap((d) => [...d.sawBefore]);
    expect(logged.filter((c) => seenPairs.includes(JSON.stringify([c.w, c.l])))).toEqual([]);

    stats.edits += created.length;
    stats.exactlyOnce += applied.length;
    stats.conflicts += Number(
      (await db.pool.query("SELECT count(*) AS n FROM conflict_log")).rows[0].n,
    );
  }

  const property = (plant: Plant | undefined) =>
    fc.asyncProperty(scenarioArb, (sc) => runScenario(sc, plant));

  it("applies every queued edit exactly once and converges", async () => {
    const seed = Number(process.env.FC_SEED ?? Math.floor(Math.random() * 2 ** 31));
    await fc.assert(property(undefined), { numRuns: 100, seed });
    console.log(
      `seed=${seed} edits=${stats.edits} exactly_once=${stats.exactlyOnce} conflicts=${stats.conflicts}`,
    );
    expect(stats.edits).toBeGreaterThan(0);
    expect(stats.exactlyOnce).toBe(stats.edits);
    expect(stats.conflicts).toBeGreaterThan(0);
    expect(injected.dropRequest).toBeGreaterThan(0);
    expect(injected.dropResponse).toBeGreaterThan(0);
    expect(injected.duplicate).toBeGreaterThan(0);
    expect(stats.duplicateAcks).toBeGreaterThan(0);
  }, 180_000);

  it.each<Plant>([
    "ackBeforeSend",
    "freshIdOnRetry",
    "ignorePulled",
    "ignoreRemoteClock",
    "keepWrongClock",
    "forgetSeen",
    "neverReconnect",
    "serverDropsNotes",
    "serverNoDedup",
  ])(
    "fails when the bug %s is planted",
    async (plant) => {
      const err = await fc.assert(property(plant), { numRuns: 200, seed: 7 }).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(String(err)).toMatch(/Property failed/);
    },
    180_000,
  );
});
