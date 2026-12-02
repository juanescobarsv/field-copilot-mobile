import { z } from "zod";
import { WorkOrderFields } from "./work-order.js";

export const FIELD_NAMES = ["title", "status", "notes"] as const;
export const FieldName = z.enum(FIELD_NAMES);
export type FieldName = z.infer<typeof FieldName>;

export const MAX_SEGMENT_CHARS = 4_000;
const segmentText = z.string().min(1).max(MAX_SEGMENT_CHARS);
export const MAX_EVIDENCE_CHARS = 1_000;
export const MAX_ERROR_MESSAGE_CHARS = 300;

export const ClientFrame = z.discriminatedUnion("type", [
  z.object({ type: z.literal("start") }),
  z.object({ type: z.literal("partial"), text: segmentText }),
  z.object({ type: z.literal("final"), text: segmentText }),
  z.object({ type: z.literal("end") }),
]);
export type ClientFrame = z.infer<typeof ClientFrame>;

const fieldMeta = {
  type: z.literal("field"),
  confidence: z.number().min(0).max(1),
  evidence: z.string().max(MAX_EVIDENCE_CHARS),
};

export const FieldFrame = z.discriminatedUnion("name", [
  z.object({ ...fieldMeta, name: z.literal("title"), value: WorkOrderFields.shape.title }),
  z.object({ ...fieldMeta, name: z.literal("status"), value: WorkOrderFields.shape.status }),
  z.object({ ...fieldMeta, name: z.literal("notes"), value: WorkOrderFields.shape.notes }),
]);
export type FieldFrame = z.infer<typeof FieldFrame>;

export const DoneFrame = z.object({
  type: z.literal("done"),
  latencyMs: z.number().int().nonnegative(),
  calls: z.number().int().nonnegative(),
  repairs: z.number().int().nonnegative(),
});
export type DoneFrame = z.infer<typeof DoneFrame>;

export const ERROR_FRAME_CODES = [
  "invalid_frame",
  "session_closed",
  "extraction_failed",
  "limit_exceeded",
  "budget_exhausted",
] as const;

export const ErrorFrame = z.object({
  type: z.literal("error"),
  code: z.enum(ERROR_FRAME_CODES),
  message: z.string().max(MAX_ERROR_MESSAGE_CHARS),
});
export type ErrorFrame = z.infer<typeof ErrorFrame>;

export const ServerFrame = z.union([FieldFrame, DoneFrame, ErrorFrame]);
export type ServerFrame = z.infer<typeof ServerFrame>;
