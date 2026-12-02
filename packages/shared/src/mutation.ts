import { z } from "zod";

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
};

export const Mutation = z.discriminatedUnion("op", [
  z.object({ ...base, op: z.literal("set"), value: z.unknown() }),
  z.object({ ...base, op: z.literal("upsertItem"), itemId: z.string().min(1), value: z.unknown() }),
  z.object({ ...base, op: z.literal("removeItem"), itemId: z.string().min(1) }),
]);

export type Mutation = z.infer<typeof Mutation>;

export const Conflict = z.object({
  workOrderId: z.string().min(1),
  field: z.string().min(1),
  itemId: z.string().min(1).optional(),
  winnerMutationId: z.string().min(1),
  loserMutationId: z.string().min(1),
  loserNode: z.string().min(1),
});

export type Conflict = z.infer<typeof Conflict>;
