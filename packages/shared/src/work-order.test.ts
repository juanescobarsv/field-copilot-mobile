import { describe, expect, it } from "vitest";
import { WorkOrderFields } from "./work-order.js";

describe("WorkOrderFields", () => {
  it("accepts a valid record and rejects an unknown status", () => {
    expect(WorkOrderFields.safeParse({ title: "t", status: "open", notes: "" }).success).toBe(true);
    expect(WorkOrderFields.safeParse({ title: "t", status: "nope", notes: "" }).success).toBe(
      false,
    );
  });
});
