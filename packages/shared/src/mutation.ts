import { z } from "zod";
import { isStorable } from "./text.js";

export const HlcSchema = z.object({
  wall: z.number().int().nonnegative(),
  counter: z.number().int().nonnegative(),
  node: z.string().min(1),
});

export const SEED_NODE = "seed";

const base = {
  mutationId: z.string().min(1),
  workOrderId: z.string().min(1),
  field: z.string().min(1),
  hlc: HlcSchema.refine((h) => h.node !== SEED_NODE, { message: "node id seed is reserved" }),
  /** The newest write to this field that the device had pulled when the user made the edit. */
  seen: HlcSchema.optional(),
};

export const Mutation = z.discriminatedUnion("op", [
  z.object({ ...base, op: z.literal("set"), value: z.unknown() }),
  z.object({ ...base, op: z.literal("upsertItem"), itemId: z.string().min(1), value: z.unknown() }),
  z.object({ ...base, op: z.literal("removeItem"), itemId: z.string().min(1) }),
]);

export type Mutation = z.infer<typeof Mutation>;

/**
 * What the server accepts. Stricter than `Mutation`, which also has to read back edits that an
 * earlier app version already queued on a device.
 */
export const StorableMutation = Mutation.refine(isStorable, {
  message: "text contains a character that cannot be stored",
}).refine((m) => m.hlc.node !== "__proto__" && !("itemId" in m && m.itemId === "__proto__"), {
  message: "id __proto__ is reserved",
});

const ConflictSide = z.object({ hlc: HlcSchema, value: z.unknown() });

export const Conflict = z.object({
  workOrderId: z.string().min(1),
  field: z.string().min(1),
  itemId: z.string().min(1).optional(),
  winnerMutationId: z.string().min(1),
  loserMutationId: z.string().min(1),
  loserNode: z.string().min(1),
  winnerNode: z.string().min(1).optional(),
  winner: ConflictSide.optional(),
  loser: ConflictSide.optional(),
});

export type Conflict = z.infer<typeof Conflict>;
