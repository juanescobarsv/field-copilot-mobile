import {
  applyMutation,
  createHttpTransport,
  materialize,
  seedRegisters,
  type Clock,
  type Conflict,
  type MergeRecord,
  type Mutation,
  type SyncTransport,
  type WorkOrder,
} from "@field/shared";

const blank = (id: string, now: number): WorkOrder => ({
  id,
  title: "",
  status: "open",
  site: "",
  asset: "",
  notes: "",
  transcript: "",
  partsUsed: [],
  followUps: [],
  sample: false,
  seq: 0,
  createdAt: now,
  updatedAt: now,
});

const MAX_SKEW = 5 * 60_000;

/**
 * `/api/sync` in memory, with the same shared merge. The real handler is tested in apps/api, which
 * cannot import this app.
 */
export function createSyncServer(clock: Clock, seeds: WorkOrder[]) {
  const seedOf = new Map(seeds.map((o) => [o.id, o]));
  const rows = new Map(seeds.map((o, i) => [o.id, { order: { ...o, seq: i + 1 }, regs: {} }]));
  const state = rows as Map<string, { order: WorkOrder; regs: MergeRecord["registers"] }>;
  const applied = new Set<string>();
  const log: Conflict[] = [];
  let seq = seeds.length;
  let down = false;
  let losePushResponses = false;

  function push(mutations: Mutation[]) {
    const skewed = mutations.find((m) => m.hlc.wall > clock.now() + MAX_SKEW);
    if (skewed) {
      const error = { code: "clock_skew", message: "ahead", serverTime: clock.now() };
      return Response.json({ error }, { status: 409 });
    }
    const conflicts: Conflict[] = [];
    const acks = mutations.map((m) => {
      if (applied.has(m.mutationId)) return { mutationId: m.mutationId, status: "duplicate" };
      applied.add(m.mutationId);
      // Like the real handler: an edit of an unknown record creates an empty one.
      const row = state.get(m.workOrderId) ?? {
        order: blank(m.workOrderId, clock.now()),
        regs: {},
      };
      const registers = seedRegisters(row.order, row.regs);
      const { record, conflict } = applyMutation({ id: m.workOrderId, registers }, m);
      if (conflict && conflict.loserNode !== "seed") conflicts.push(conflict);
      const order = materialize(seedOf.get(m.workOrderId) ?? row.order, record);
      state.set(m.workOrderId, { order: { ...order, seq: ++seq }, regs: record.registers });
      return { mutationId: m.mutationId, status: "applied" };
    });
    log.push(...conflicts);
    return Response.json({ acks, conflicts });
  }

  function pull(params: URLSearchParams) {
    const cursor = Number(params.get("cursor"));
    const node = params.get("node");
    const page = [...state.values()]
      .filter((r) => r.order.seq > cursor)
      .sort((a, b) => a.order.seq - b.order.seq);
    const ids = new Set(page.map((r) => r.order.id));
    return Response.json({
      records: page.map((r) => ({ workOrder: r.order, registers: r.regs })),
      cursor: page.at(-1)?.order.seq ?? cursor,
      conflicts: log.filter(
        (c) => ids.has(c.workOrderId) && [c.loserNode, c.winnerNode].includes(node ?? "none"),
      ),
    });
  }

  const transport: SyncTransport = createHttpTransport("http://sync", async (url, init) => {
    if (down) throw new Error("connection refused");
    const res =
      init?.method === "POST"
        ? push((JSON.parse(String(init.body)) as { mutations: Mutation[] }).mutations)
        : pull(new URL(url).searchParams);
    if (init?.method === "POST" && losePushResponses) throw new Error("connection reset");
    return res;
  });
  return {
    transport,
    log,
    order: (id: string) => state.get(id)!.order,
    setDown: (v: boolean) => (down = v),
    losePushResponses: (v: boolean) => (losePushResponses = v),
  };
}
