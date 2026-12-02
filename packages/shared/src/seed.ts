import { listItems, scalarValue, type MergeRecord } from "./merge.js";
import { SEED_NODE } from "./mutation.js";
import { WorkOrder } from "./work-order.js";

export const SCALAR_FIELDS = ["title", "status", "site", "asset", "notes", "transcript"] as const;
export const LIST_FIELDS = ["partsUsed", "followUps"] as const;

const SEED_HLC = { wall: 0, counter: 0, node: SEED_NODE };

export function seedRegisters(
  wo: WorkOrder,
  existing: MergeRecord["registers"],
): MergeRecord["registers"] {
  const registers = { ...existing };
  const seed = (key: string, field: string, value: unknown, itemId?: string) => {
    if (registers[key]) return;
    registers[key] = {
      field,
      ...(itemId === undefined ? {} : { itemId }),
      byNode: { [SEED_NODE]: { hlc: SEED_HLC, mutationId: `seed:${key}`, value } },
    };
  };
  for (const field of SCALAR_FIELDS) seed(field, field, wo[field]);
  for (const field of LIST_FIELDS) {
    for (const item of wo[field]) seed(`${field}/${item.id}`, field, item, item.id);
  }
  return registers;
}

export function materialize(base: WorkOrder, record: MergeRecord): WorkOrder {
  const next: Record<string, unknown> = { ...base };
  for (const field of SCALAR_FIELDS) next[field] = scalarValue(record, field) ?? base[field];
  for (const field of LIST_FIELDS) {
    next[field] = Object.entries(listItems(record, field))
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([, v]) => v);
  }
  return WorkOrder.parse(next);
}
