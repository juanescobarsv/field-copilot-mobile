import { z } from "zod";
import { Conflict, HlcSchema } from "./mutation.js";
import { WorkOrder } from "./work-order.js";

export const RegisterSchema = z.object({
  field: z.string(),
  itemId: z.string().optional(),
  byNode: z.record(
    z.string(),
    z.object({ hlc: HlcSchema, mutationId: z.string(), value: z.unknown() }),
  ),
});

export const PushResponse = z.object({
  acks: z.array(z.object({ mutationId: z.string(), status: z.enum(["applied", "duplicate"]) })),
  conflicts: z.array(Conflict),
});
export type PushResponse = z.infer<typeof PushResponse>;

export const PullResponse = z.object({
  records: z.array(
    z.object({ workOrder: WorkOrder, registers: z.record(z.string(), RegisterSchema) }),
  ),
  cursor: z.number().int().nonnegative(),
});
export type PullResponse = z.infer<typeof PullResponse>;
export type PulledRecord = PullResponse["records"][number];
