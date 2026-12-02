import { z } from "zod";

export const WorkOrderStatus = z.enum(["open", "in_progress", "blocked", "done"]);

export const WorkOrderFields = z.object({
  title: z.string(),
  status: WorkOrderStatus,
  notes: z.string(),
});

export type WorkOrderFields = z.infer<typeof WorkOrderFields>;

export const PartUsed = z.object({
  id: z.string(),
  name: z.string(),
  qty: z.number().int().min(0),
});
export const FollowUp = z.object({ id: z.string(), text: z.string() });

export const WorkOrder = z.object({
  id: z.string().min(1),
  title: z.string(),
  status: WorkOrderStatus,
  site: z.string(),
  asset: z.string(),
  notes: z.string(),
  transcript: z.string(),
  partsUsed: z.array(PartUsed),
  followUps: z.array(FollowUp),
  sample: z.boolean(),
  seq: z.number().int().nonnegative(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});

export type WorkOrder = z.infer<typeof WorkOrder>;
