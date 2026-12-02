import { z } from "zod";

export const WorkOrderStatus = z.enum(["open", "in_progress", "blocked", "done"]);

export const WorkOrderFields = z.object({
  title: z.string(),
  status: WorkOrderStatus,
  notes: z.string(),
});

export type WorkOrderFields = z.infer<typeof WorkOrderFields>;
