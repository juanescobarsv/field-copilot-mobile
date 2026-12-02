import { describe, expect, it } from "vitest";
import { WorkOrder, WorkOrderFields } from "./work-order.js";

describe("WorkOrderFields", () => {
  it("accepts a valid record and rejects an unknown status", () => {
    expect(WorkOrderFields.safeParse({ title: "t", status: "open", notes: "" }).success).toBe(true);
    expect(WorkOrderFields.safeParse({ title: "t", status: "nope", notes: "" }).success).toBe(
      false,
    );
  });
});

describe("WorkOrder", () => {
  const base = {
    id: "wo-1",
    title: "t",
    status: "open",
    site: "s",
    asset: "a",
    notes: "",
    transcript: "",
    partsUsed: [{ id: "p1", name: "belt", qty: 2 }],
    followUps: [],
    sample: true,
    seq: 1,
    createdAt: 10,
    updatedAt: 10,
  };

  it("accepts a full record and rejects a negative part quantity", () => {
    expect(WorkOrder.safeParse(base).success).toBe(true);
    const bad = { ...base, partsUsed: [{ id: "p1", name: "belt", qty: -1 }] };
    expect(WorkOrder.safeParse(bad).success).toBe(false);
  });
});
