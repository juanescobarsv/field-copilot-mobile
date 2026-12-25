import { describe, expect, it } from "vitest";
import {
  BACKOFF_BASE_MS,
  BACKOFF_CAP_MS,
  backoffDelay,
  createHttpTransport,
  createSyncEngine,
  mergePulled,
  Mutation,
  type PulledRecord,
  type PullResponse,
  type SyncEvent,
  type SyncStore,
  type SyncTimers,
  type SyncTransport,
  type WorkOrder,
} from "./index.js";

const order = (id: string, over: Partial<WorkOrder> = {}): WorkOrder => ({
  id,
  title: "t",
  status: "open",
  site: "",
  asset: "",
  notes: "",
  transcript: "",
  partsUsed: [],
  followUps: [],
  sample: true,
  seq: 1,
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

const setMut = (id: string, node: string, wall: number, value: string): Mutation => ({
  mutationId: id,
  workOrderId: "wo-1",
  field: "title",
  op: "set",
  value,
  hlc: { wall, counter: 0, node },
});

function manualTimers() {
  const pending = new Map<number, { fn: () => void; ms: number }>();
  let next = 0;
  const timers: SyncTimers<number> = {
    setTimeout(fn, ms) {
      pending.set(++next, { fn, ms });
      return next;
    },
    clearTimeout(h) {
      pending.delete(h);
    },
  };
  return {
    timers,
    pending,
    fire: () => {
      const [id, t] = [...pending.entries()][0] ?? [];
      if (id === undefined || !t) throw new Error("no timer scheduled");
      pending.delete(id);
      t.fn();
    },
  };
}

function memStore(initial: Mutation[] = []) {
  const outbox = [...initial];
  const orders = new Map<string, WorkOrder>();
  const aside: { id: string; reason: string }[] = [];
  let cursor = 0;
  const store: SyncStore = {
    nodeId: () => "a",
    readOutbox: (limit) => outbox.slice(0, limit),
    ack(ids) {
      for (const id of ids) {
        const i = outbox.findIndex((m) => m.mutationId === id);
        if (i >= 0) outbox.splice(i, 1);
      }
    },
    getCursor: () => cursor,
    setCursor: (c) => {
      cursor = c;
    },
    applyPulled(records) {
      for (const r of records) orders.set(r.workOrder.id, mergePulled(r, outbox));
    },
    addConflicts() {},
    restampSkewed: () => 0,
    setAside(m, reason) {
      store.ack([m.mutationId]);
      aside.push({ id: m.mutationId, reason });
    },
  };
  return { store, outbox, orders, aside };
}

const emptyPull: PullResponse = { records: [], cursor: 0 };

describe("sync engine", () => {
  it("grows the backoff delay and caps it", async () => {
    const delays: number[] = [];
    for (let attempt = 1; attempt <= 12; attempt++) delays.push(backoffDelay(attempt));
    expect(delays[0]).toBe(BACKOFF_BASE_MS);
    expect(delays[1]).toBe(BACKOFF_BASE_MS * 2);
    expect(delays[2]).toBe(BACKOFF_BASE_MS * 4);
    expect(delays.at(-1)).toBe(BACKOFF_CAP_MS);
    expect(Math.max(...delays)).toBe(BACKOFF_CAP_MS);

    const t = manualTimers();
    const { store } = memStore([setMut("m1", "a", 10, "x")]);
    const events: SyncEvent[] = [];
    const sentIds: string[][] = [];
    const transport: SyncTransport = {
      push: async (ms) => {
        sentIds.push(ms.map((m) => m.mutationId));
        throw new Error("down");
      },
      pull: async () => emptyPull,
    };
    const engine = createSyncEngine({
      store,
      transport,
      timers: t.timers,
      onEvent: (e) => events.push(e),
    });
    await engine.requestSync();
    for (let i = 0; i < 9; i++) {
      t.fire();
      await engine.requestSync();
    }
    const retries = events.flatMap((e) => (e.type === "retry" ? [e.delayMs] : []));
    expect(retries.length).toBeGreaterThanOrEqual(10);
    expect(retries.slice(0, 4)).toEqual([1000, 2000, 4000, 8000]);
    expect(retries.at(-1)).toBe(BACKOFF_CAP_MS);
    expect(sentIds.length).toBeGreaterThanOrEqual(10);
    expect(new Set(sentIds.map((ids) => ids.join())).size).toBe(1);
  }, 10_000);

  it("sets a refused edit aside and still delivers the ones around it, in order", async () => {
    const t = manualTimers();
    const all = Array.from({ length: 7 }, (_, i) => setMut(`m${i}`, "a", 10 + i, `v${i}`));
    const { store, outbox, aside } = memStore(all);
    const delivered: string[] = [];
    const fetchImpl = async (url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return new Response(JSON.stringify(emptyPull));
      const { mutations } = JSON.parse(String(init.body)) as { mutations: Mutation[] };
      if (mutations.some((m) => m.mutationId === "m2" || m.mutationId === "m5")) {
        const error = { code: "validation_error", message: "invalid value" };
        return new Response(JSON.stringify({ error }), { status: 400 });
      }
      delivered.push(...mutations.map((m) => m.mutationId));
      const acks = mutations.map((m) => ({ mutationId: m.mutationId, status: "applied" }));
      return new Response(JSON.stringify({ acks, conflicts: [] }));
    };
    const events: SyncEvent[] = [];
    await createSyncEngine({
      store,
      transport: createHttpTransport("http://x", fetchImpl),
      timers: t.timers,
      onEvent: (e) => events.push(e),
    }).requestSync();
    expect(delivered).toEqual(["m0", "m1", "m3", "m4", "m6"]);
    expect(aside.map((a) => a.id)).toEqual(["m2", "m5"]);
    expect(aside[0]?.reason).toContain("validation_error");
    expect(outbox).toEqual([]);
    expect(events.filter((e) => e.type === "rejected")).toHaveLength(2);
    expect(events.at(-1)).toEqual({ type: "idle" });
  });

  it("keeps edits queued on any other failure", async () => {
    for (const [status, body] of [
      [400, "<html>proxy</html>"],
      [401, "{}"],
      [409, JSON.stringify({ error: { code: "clock_skew", message: "ahead" } })],
      [500, "{}"],
    ] as const) {
      const t = manualTimers();
      const { store, outbox, aside } = memStore([setMut("m1", "a", 10, "x")]);
      const transport = createHttpTransport("http://x", async () => new Response(body, { status }));
      await createSyncEngine({ store, transport, timers: t.timers }).requestSync();
      expect(outbox, String(status)).toHaveLength(1);
      expect(aside).toEqual([]);
      expect(t.pending.size).toBe(1);
    }
  });

  it("hands the pushed batch to addConflicts", async () => {
    const t = manualTimers();
    const m1 = setMut("m1", "a", 10, "x");
    const { store } = memStore([m1]);
    const seen: { conflicts: number; pushed: string[] }[] = [];
    store.addConflicts = (conflicts, pushed) =>
      seen.push({ conflicts: conflicts.length, pushed: pushed.map((m) => m.mutationId) });
    const transport: SyncTransport = {
      push: async (ms) => ({
        acks: ms.map((m) => ({ mutationId: m.mutationId, status: "applied" as const })),
        conflicts: [
          {
            workOrderId: m1.workOrderId,
            field: "title",
            winnerMutationId: "w",
            loserMutationId: "m1",
            loserNode: "n",
          },
        ],
      }),
      pull: async () => emptyPull,
    };
    await createSyncEngine({ store, transport, timers: t.timers }).requestSync();
    expect(seen).toEqual([{ conflicts: 1, pushed: ["m1"] }]);
  });

  it("sends no request while offline and drains on reconnect", async () => {
    const t = manualTimers();
    const { store, outbox } = memStore([setMut("m1", "a", 10, "x")]);
    let calls = 0;
    const transport: SyncTransport = {
      push: async (ms) => {
        calls++;
        return {
          acks: ms.map((m) => ({ mutationId: m.mutationId, status: "applied" })),
          conflicts: [],
        };
      },
      pull: async () => {
        calls++;
        return emptyPull;
      },
    };
    const engine = createSyncEngine({ store, transport, timers: t.timers });
    engine.setManualOffline(true);
    await engine.requestSync();
    engine.setNetOnline(false);
    await engine.requestSync();
    expect(calls).toBe(0);
    expect(outbox).toHaveLength(1);
    engine.setNetOnline(true);
    expect(engine.isOnline()).toBe(false);
    engine.setManualOffline(false);
    await engine.requestSync();
    expect(calls).toBeGreaterThan(0);
    expect(outbox).toHaveLength(0);
  });

  it("says so when the network drops, once, and not when it was already offline", () => {
    const events: SyncEvent[] = [];
    const transport: SyncTransport = {
      push: async () => Promise.reject(),
      pull: async () => emptyPull,
    };
    const { store } = memStore();
    const { timers } = manualTimers();
    const engine = createSyncEngine({ store, transport, timers, onEvent: (e) => events.push(e) });
    engine.setNetOnline(false);
    engine.setNetOnline(false);
    expect(events).toEqual([{ type: "offline" }]);
  });

  it("stamps a wrong-clock batch again once, then backs off instead of looping", async () => {
    const t = manualTimers();
    const { store, outbox } = memStore([setMut("m1", "a", 10, "x")]);
    let pushes = 0;
    store.restampSkewed = () => 1;
    const transport = createHttpTransport("http://x", async (_url, init) => {
      if (init?.method !== "POST") return Response.json(emptyPull);
      pushes++;
      const error = { code: "clock_skew", message: "ahead", serverTime: 5 };
      return Response.json({ error }, { status: 409 });
    });
    await createSyncEngine({ store, transport, timers: t.timers }).requestSync();
    expect(pushes).toBe(2);
    expect(outbox).toHaveLength(1);
    expect(t.pending.size).toBe(1);
  });

  it("re-pulls rows that committed late with a lower seq", async () => {
    const t = manualTimers();
    const { store, orders } = memStore();
    const server: PulledRecord[] = [{ workOrder: order("wo-hi", { seq: 500 }), registers: {} }];
    const seenCursors: number[] = [];
    const transport: SyncTransport = {
      push: async () => ({ acks: [], conflicts: [] }),
      pull: async (cursor) => {
        seenCursors.push(cursor);
        const records = server.filter((r) => r.workOrder.seq > cursor);
        const last = records.at(-1);
        return { records, cursor: last ? last.workOrder.seq : cursor };
      },
    };
    const engine = createSyncEngine({ store, transport, timers: t.timers });
    await engine.requestSync();
    expect(store.getCursor()).toBe(500);
    server.unshift({ workOrder: order("wo-late", { seq: 450 }), registers: {} });
    await engine.requestSync();
    expect(orders.has("wo-late")).toBe(true);
    expect(orders.has("wo-hi")).toBe(true);
  });

  it("reads everything again when the server is behind the device", async () => {
    const t = manualTimers();
    const { store, orders } = memStore();
    store.setCursor(500);
    // A new database: its sequence started over.
    const server: PulledRecord[] = [{ workOrder: order("wo-new", { seq: 12 }), registers: {} }];
    const seenCursors: number[] = [];
    const transport: SyncTransport = {
      push: async () => ({ acks: [], conflicts: [] }),
      pull: async (cursor) => {
        seenCursors.push(cursor);
        const records = server.filter((r) => r.workOrder.seq > cursor);
        return { records, cursor: records.at(-1)?.workOrder.seq ?? cursor, head: 12 };
      },
    };
    const engine = createSyncEngine({ store, transport, timers: t.timers });
    await engine.requestSync();
    expect(orders.has("wo-new")).toBe(true);
    expect(store.getCursor()).toBe(12);
    expect(seenCursors).toEqual([400, 0, 0]);
  });

  it("keeps unacked local edits on top of a pulled row", () => {
    const pulled: PulledRecord = {
      workOrder: order("wo-1", { title: "server" }),
      registers: {},
    };
    const merged = mergePulled(pulled, [setMut("m1", "a", 10, "mine")]);
    expect(merged.title).toBe("mine");
    expect(mergePulled(pulled, []).title).toBe("server");
  });

  it("reserves the seed node id", () => {
    expect(Mutation.safeParse(setMut("m1", "seed", 10, "x")).success).toBe(false);
    expect(Mutation.safeParse(setMut("m1", "device-1", 10, "x")).success).toBe(true);
  });

  it("times out a hung request so the queue is not blocked forever", async () => {
    const t = manualTimers();
    const hung = (_url: string, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    const transport = createHttpTransport("http://x", hung, { timers: t.timers, timeoutMs: 5 });
    const pending = transport.push([setMut("m1", "a", 10, "x")]);
    expect(t.pending.size).toBe(1);
    t.fire();
    await expect(pending).rejects.toThrow(/timed out/);
    expect(t.pending.size).toBe(0);

    const ok = async () => new Response(JSON.stringify({ records: [], cursor: 0 }));
    const fast = createHttpTransport("http://x", ok, { timers: t.timers, timeoutMs: 5 });
    await expect(fast.pull(0)).resolves.toEqual({ records: [], cursor: 0 });
    expect(t.pending.size).toBe(0);
  });
});
