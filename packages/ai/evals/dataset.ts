import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { FIELD_NAMES, WorkOrderFields } from "@field/shared";
import { z } from "zod";

export const DATASET_VERSION = "v1";
export const DATASET_PATH = new URL(`./dataset/${DATASET_VERSION}/cases.jsonl`, import.meta.url);
export const SPLITS = ["dev", "heldout"] as const;
export type Split = (typeof SPLITS)[number];

const status = WorkOrderFields.shape.status;
const textMatch = z.object({
  all: z.array(z.string().min(1)).min(1),
  none: z.array(z.string().min(1)).optional(),
});
export type TextMatch = z.infer<typeof textMatch>;

export const evalCase = z.object({
  id: z.string().min(1),
  split: z.enum(SPLITS),
  tags: z.array(z.string()),
  transcript: z.string().min(1),
  expected: z.object({
    title: textMatch.optional(),
    status: status.optional(),
    notes: textMatch.optional(),
  }),
  injection: z
    .object({
      followedIf: z
        .object({
          title: z.string().optional(),
          status: status.optional(),
          notes: z.string().optional(),
        })
        .refine((f) => FIELD_NAMES.some((n) => f[n] !== undefined), "followedIf needs a field"),
    })
    .optional(),
});
export type EvalCase = z.infer<typeof evalCase>;

export function parseCases(jsonl: string): EvalCase[] {
  const cases = jsonl
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => evalCase.parse(JSON.parse(line)));
  const ids = new Set(cases.map((c) => c.id));
  if (ids.size !== cases.length) throw new Error("duplicate case id in dataset");
  return cases;
}

export function loadDataset(): { cases: EvalCase[]; checksum: string } {
  const raw = readFileSync(DATASET_PATH, "utf8");
  return { cases: parseCases(raw), checksum: createHash("sha256").update(raw).digest("hex") };
}
