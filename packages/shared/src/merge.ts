import { compareHlc, type Hlc } from "./hlc.js";
import type { Conflict, Mutation } from "./mutation.js";

export type Entry = { hlc: Hlc; mutationId: string; value: unknown };

export type Register = { field: string; itemId?: string; byNode: Record<string, Entry> };

export type MergeRecord = { id: string; registers: Record<string, Register> };

export function emptyRecord(id: string): MergeRecord {
  return { id, registers: {} };
}

function beats(a: Entry, b: Entry): boolean {
  const c = compareHlc(a.hlc, b.hlc);
  return c !== 0 ? c > 0 : a.mutationId > b.mutationId;
}

/** Keys come from devices, so a name like "constructor" must not find an inherited property. */
function own<T>(map: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(map, key) ? map[key] : undefined;
}

export function registerKey(m: Mutation): string {
  return "itemId" in m ? `${m.field}/${m.itemId}` : m.field;
}

export function winnerOf(reg: Register): Entry {
  let best: Entry | undefined;
  for (const e of Object.values(reg.byNode)) if (!best || beats(e, best)) best = e;
  if (!best) throw new Error("empty register");
  return best;
}

function conflictsOfRegister(workOrderId: string, reg: Register): Conflict[] {
  const winner = winnerOf(reg);
  return Object.entries(reg.byNode)
    .filter(([, e]) => e.mutationId !== winner.mutationId)
    .map(([node, e]) => ({
      workOrderId,
      field: reg.field,
      ...(reg.itemId === undefined ? {} : { itemId: reg.itemId }),
      winnerMutationId: winner.mutationId,
      loserMutationId: e.mutationId,
      loserNode: node,
      winnerNode: winner.hlc.node,
      winner: { hlc: winner.hlc, value: winner.value ?? null },
      loser: { hlc: e.hlc, value: e.value ?? null },
    }));
}

export function conflictsOf(record: MergeRecord): Conflict[] {
  return Object.values(record.registers)
    .flatMap((reg) => conflictsOfRegister(record.id, reg))
    .sort((a, b) =>
      a.loserMutationId < b.loserMutationId ? -1 : a.loserMutationId > b.loserMutationId ? 1 : 0,
    );
}

/**
 * Applies one write. It reports a conflict when the write loses, or when it replaces a write from
 * another node that its author had not seen. Replacing a value the author had seen is a plain edit.
 */
export function applyMutation(
  record: MergeRecord,
  mutation: Mutation,
): { record: MergeRecord; conflict?: Conflict } {
  const key = registerKey(mutation);
  const prev = own(record.registers, key);
  const entry: Entry = {
    hlc: mutation.hlc,
    mutationId: mutation.mutationId,
    value: mutation.op === "removeItem" ? null : mutation.value,
  };
  const current = prev && own(prev.byNode, mutation.hlc.node);
  if (current && !beats(entry, current)) return { record };

  const register: Register = {
    field: mutation.field,
    ...("itemId" in mutation ? { itemId: mutation.itemId } : {}),
    byNode: { ...prev?.byNode, [mutation.hlc.node]: entry },
  };
  const next: MergeRecord = { ...record, registers: { ...record.registers, [key]: register } };
  const known = new Set(
    prev ? conflictsOfRegister(record.id, prev).map((c) => c.loserMutationId) : [],
  );
  const conflict = conflictsOfRegister(record.id, register).find(
    (c) => !known.has(c.loserMutationId),
  );
  const replacedOnPurpose =
    conflict?.loser !== undefined &&
    conflict.winnerMutationId === mutation.mutationId &&
    mutation.seen !== undefined &&
    compareHlc(conflict.loser.hlc, mutation.seen) <= 0;
  return conflict && !replacedOnPurpose ? { record: next, conflict } : { record: next };
}

export function scalarValue(record: MergeRecord, field: string): unknown {
  const reg = record.registers[field];
  return reg ? winnerOf(reg).value : undefined;
}

export function listItems(record: MergeRecord, field: string): Record<string, unknown> {
  const items: Record<string, unknown> = {};
  for (const reg of Object.values(record.registers)) {
    if (reg.field !== field || reg.itemId === undefined) continue;
    const value = winnerOf(reg).value;
    if (value !== null) items[reg.itemId] = value;
  }
  return items;
}
