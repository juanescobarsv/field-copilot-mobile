import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { compareHlc, receiveHlc, tickHlc, type Hlc } from "./hlc.js";
import {
  applyMutation,
  conflictsOf,
  emptyRecord,
  listItems,
  scalarValue,
  type MergeRecord,
} from "./merge.js";
import { Mutation, type Conflict } from "./mutation.js";

const RUNS = 1000;
const TIMEOUT = 30_000;
const WO = "wo-1";

type Impl<R> = {
  init: () => R;
  apply: (r: R, m: Mutation) => R;
  conflicts: (r: R) => Conflict[];
  tick: (prev: Hlc, nowMs: number) => Hlc;
  receive: (local: Hlc, remote: Hlc, nowMs: number) => Hlc;
};

const real: Impl<MergeRecord> = {
  init: () => emptyRecord(WO),
  apply: (r, m) => applyMutation(r, m).record,
  conflicts: conflictsOf,
  tick: tickHlc,
  receive: receiveHlc,
};

const hlcArb = fc.record({
  wall: fc.integer({ min: 0, max: 6 }),
  counter: fc.integer({ min: 0, max: 2 }),
  node: fc.constantFrom("n1", "n2", "n3", "n4"),
});

const targetArb = fc.constantFrom(
  { field: "title" },
  { field: "status" },
  { field: "partsUsed", itemId: "p1" },
  { field: "partsUsed", itemId: "p2" },
  { field: "followUps", itemId: "f1" },
);

const draftArb = fc.record({
  target: targetArb,
  remove: fc.boolean(),
  value: fc.string({ maxLength: 3 }),
  hlc: hlcArb,
});

type Draft = typeof draftArb extends fc.Arbitrary<infer T> ? T : never;

function build(drafts: Array<Draft>): Mutation[] {
  return drafts.map((d, i): Mutation => {
    const base = {
      mutationId: `m${String(i).padStart(3, "0")}`,
      workOrderId: WO,
      field: d.target.field,
      hlc: d.hlc,
    };
    const itemId = d.target.itemId;
    if (itemId === undefined) return { ...base, op: "set", value: d.value };
    return d.remove
      ? { ...base, op: "removeItem", itemId }
      : { ...base, op: "upsertItem", itemId, value: d.value };
  });
}

const forcedConflict = (): Mutation[] => [
  {
    mutationId: "x-a",
    workOrderId: WO,
    field: "title",
    op: "set",
    value: "a",
    hlc: { wall: 1, counter: 0, node: "n1" },
  },
  {
    mutationId: "x-b",
    workOrderId: WO,
    field: "title",
    op: "set",
    value: "b",
    hlc: { wall: 2, counter: 0, node: "n2" },
  },
];

const setArb = fc
  .array(draftArb, { minLength: 1, maxLength: 12 })
  .map((d) => [...build(d), ...forcedConflict()]);

const permutedArb = setArb.chain((ms) =>
  fc.tuple(
    fc.constant(ms),
    fc.shuffledSubarray(ms, { minLength: ms.length, maxLength: ms.length }),
  ),
);

function fold<R>(impl: Impl<R>, ms: Mutation[]): R {
  return ms.reduce((r, m) => impl.apply(r, m), impl.init());
}

const convergence = <R>(impl: Impl<R>) =>
  fc.property(permutedArb, ([ms, perm]) => {
    expect(fold(impl, perm)).toEqual(fold(impl, ms));
  });

const idempotence = <R>(impl: Impl<R>) =>
  fc.property(
    setArb.chain((ms) => fc.tuple(fc.constant(ms), fc.shuffledSubarray(ms))),
    ([ms, subset]) => {
      const once = fold(impl, ms);
      expect(fold(impl, [...ms, ...subset])).toEqual(once);
      expect(fold(impl, [...subset, ...ms, ...subset])).toEqual(once);
    },
  );

const conflictDeterminism = <R>(impl: Impl<R>) =>
  fc.property(permutedArb, ([ms, perm]) => {
    const expected = impl.conflicts(fold(impl, ms));
    expect(expected.length).toBeGreaterThan(0);
    expect(impl.conflicts(fold(impl, perm))).toEqual(expected);
  });

const stepArb = fc.record({
  kind: fc.constantFrom("tick", "receive"),
  nowMs: fc.integer({ min: 0, max: 10 }),
  remote: hlcArb,
});

const monotonicity = <R>(impl: Impl<R>) =>
  fc.property(fc.array(stepArb, { minLength: 1, maxLength: 20 }), (steps) => {
    let local: Hlc = { wall: 5, counter: 0, node: "me" };
    for (const s of steps) {
      const next =
        s.kind === "tick" ? impl.tick(local, s.nowMs) : impl.receive(local, s.remote, s.nowMs);
      expect(compareHlc(next, local)).toBe(1);
      local = next;
    }
  });

type Broken = MergeRecord & { applied?: number };
const lastArrival: Impl<MergeRecord> = {
  ...real,
  apply: (r, m) => {
    const key = "itemId" in m ? `${m.field}/${m.itemId}` : m.field;
    const value = m.op === "removeItem" ? null : m.value;
    const reg = r.registers[key] ?? {
      field: m.field,
      ...("itemId" in m ? { itemId: m.itemId } : {}),
      byNode: {},
    };
    const entry = { hlc: m.hlc, mutationId: m.mutationId, value };
    return {
      ...r,
      registers: { ...r.registers, [key]: { ...reg, byNode: { [m.hlc.node]: entry } } },
    };
  },
};
const counting: Impl<Broken> = {
  ...real,
  apply: (r, m) => ({ ...applyMutation(r, m).record, applied: (r.applied ?? 0) + 1 }),
};
const incrementalLog: Impl<{ log: Conflict[]; rec: MergeRecord }> = {
  ...real,
  init: () => ({ log: [], rec: emptyRecord(WO) }),
  apply: (s, m) => {
    const out = applyMutation(s.rec, m);
    return { rec: out.record, log: out.conflict ? [...s.log, out.conflict] : s.log };
  },
  conflicts: (s) => [...s.log].sort((a, b) => (a.loserMutationId < b.loserMutationId ? -1 : 1)),
};
const backwardsTick: Impl<MergeRecord> = {
  ...real,
  tick: (prev, nowMs) => ({ wall: nowMs, counter: 0, node: prev.node }),
};

const run = <T>(p: fc.IPropertyWithHooks<T>) => fc.check(p, { numRuns: RUNS });

describe("merge properties (fast-check, 1000 runs)", () => {
  it(
    "converges under any permutation",
    () => fc.assert(convergence(real), { numRuns: RUNS }),
    TIMEOUT,
  );
  it(
    "is idempotent under duplicate delivery",
    () => fc.assert(idempotence(real), { numRuns: RUNS }),
    TIMEOUT,
  );
  it(
    "records the same conflict set under any permutation",
    () => fc.assert(conflictDeterminism(real), { numRuns: RUNS }),
    TIMEOUT,
  );
  it(
    "keeps HLCs strictly increasing, including when nowMs goes backwards",
    () => fc.assert(monotonicity(real), { numRuns: RUNS }),
    TIMEOUT,
  );
});

describe("each property fails against a broken merge", () => {
  it(
    "convergence fails for last-arrival-wins",
    () => expect(run(convergence(lastArrival)).failed).toBe(true),
    TIMEOUT,
  );
  it(
    "idempotence fails for a merge that counts deliveries",
    () => expect(run(idempotence(counting)).failed).toBe(true),
    TIMEOUT,
  );
  it(
    "conflict determinism fails for an incremental conflict log",
    () => expect(run(conflictDeterminism(incrementalLog)).failed).toBe(true),
    TIMEOUT,
  );
  it(
    "monotonicity fails for a tick that follows nowMs",
    () => expect(run(monotonicity(backwardsTick)).failed).toBe(true),
    TIMEOUT,
  );
});

describe("merge semantics", () => {
  const at = (
    id: string,
    wall: number,
    node: string,
  ): Pick<Mutation, "mutationId" | "workOrderId" | "hlc"> => ({
    mutationId: id,
    workOrderId: WO,
    hlc: { wall, counter: 0, node },
  });

  it("scalar: higher HLC wins and the loser is reported", () => {
    const a = Mutation.parse({ ...at("a", 1, "n1"), field: "title", op: "set", value: "old" });
    const b = Mutation.parse({ ...at("b", 2, "n2"), field: "title", op: "set", value: "new" });
    const first = applyMutation(emptyRecord(WO), b);
    expect(first.conflict).toBeUndefined();
    const second = applyMutation(first.record, a);
    expect(scalarValue(second.record, "title")).toBe("new");
    expect(second.conflict).toMatchObject({
      winnerMutationId: "b",
      loserMutationId: "a",
      loserNode: "n1",
    });
  });

  it("scalar: same-node overwrite is not a conflict", () => {
    const a = Mutation.parse({ ...at("a", 1, "n1"), field: "title", op: "set", value: "x" });
    const b = Mutation.parse({ ...at("b", 2, "n1"), field: "title", op: "set", value: "y" });
    const out = applyMutation(applyMutation(emptyRecord(WO), a).record, b);
    expect(scalarValue(out.record, "title")).toBe("y");
    expect(out.conflict).toBeUndefined();
  });

  it("list: concurrent edits to different elements both survive; a newer remove beats an older upsert", () => {
    const ms = [
      Mutation.parse({
        ...at("a", 1, "n1"),
        field: "partsUsed",
        op: "upsertItem",
        itemId: "p1",
        value: 1,
      }),
      Mutation.parse({
        ...at("b", 1, "n2"),
        field: "partsUsed",
        op: "upsertItem",
        itemId: "p2",
        value: 2,
      }),
      Mutation.parse({ ...at("c", 3, "n2"), field: "partsUsed", op: "removeItem", itemId: "p1" }),
    ];
    const rec = ms.reduce((r, m) => applyMutation(r, m).record, emptyRecord(WO));
    expect(listItems(rec, "partsUsed")).toEqual({ p2: 2 });
  });

  it("rejects a malformed mutation", () => {
    expect(Mutation.safeParse({ op: "set" }).success).toBe(false);
  });
});

describe("hlc receive", () => {
  it("merges a remote clock ahead of local", () => {
    const out = receiveHlc(
      { wall: 5, counter: 3, node: "a" },
      { wall: 9, counter: 2, node: "b" },
      7,
    );
    expect(out).toEqual({ wall: 9, counter: 3, node: "a" });
  });
});
