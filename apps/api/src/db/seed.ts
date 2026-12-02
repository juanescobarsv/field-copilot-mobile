import type { Clock, WorkOrder } from "@field/shared";
import type { Pool } from "pg";

type SeedOrder = Pick<WorkOrder, "id" | "title" | "status" | "site" | "asset" | "notes"> & {
  partsUsed: WorkOrder["partsUsed"];
  followUps: WorkOrder["followUps"];
  ageHours: number;
};

const SEED: SeedOrder[] = [
  {
    id: "wo-sample-01",
    title: "Replace conveyor belt",
    status: "done",
    site: "Plant A",
    asset: "Conveyor 3",
    notes: "Belt swapped, tension checked.",
    partsUsed: [{ id: "p1", name: "Belt 2m", qty: 1 }],
    followUps: [],
    ageHours: 96,
  },
  {
    id: "wo-sample-02",
    title: "Inspect boiler pressure valve",
    status: "open",
    site: "Plant A",
    asset: "Boiler 1",
    notes: "",
    partsUsed: [],
    followUps: [{ id: "f1", text: "Order spare valve" }],
    ageHours: 72,
  },
  {
    id: "wo-sample-03",
    title: "Lubricate press bearings",
    status: "in_progress",
    site: "Plant B",
    asset: "Press 2",
    notes: "Half the bearings done.",
    partsUsed: [{ id: "p1", name: "Grease tube", qty: 2 }],
    followUps: [],
    ageHours: 60,
  },
  {
    id: "wo-sample-04",
    title: "Fix flickering aisle lights",
    status: "blocked",
    site: "Warehouse",
    asset: "Lighting row 4",
    notes: "Waiting on lift access.",
    partsUsed: [],
    followUps: [{ id: "f1", text: "Book scissor lift" }],
    ageHours: 55,
  },
  {
    id: "wo-sample-05",
    title: "Replace HVAC filter",
    status: "done",
    site: "Office",
    asset: "HVAC 2",
    notes: "",
    partsUsed: [{ id: "p1", name: "Filter 20x25", qty: 4 }],
    followUps: [],
    ageHours: 48,
  },
  {
    id: "wo-sample-06",
    title: "Calibrate pressure gauge",
    status: "open",
    site: "Plant B",
    asset: "Gauge G-17",
    notes: "",
    partsUsed: [],
    followUps: [],
    ageHours: 40,
  },
  {
    id: "wo-sample-07",
    title: "Tighten pump coupling",
    status: "in_progress",
    site: "Plant A",
    asset: "Pump 5",
    notes: "Vibration still high.",
    partsUsed: [],
    followUps: [{ id: "f1", text: "Recheck after one shift" }],
    ageHours: 30,
  },
  {
    id: "wo-sample-08",
    title: "Clear drain blockage",
    status: "done",
    site: "Warehouse",
    asset: "Drain D2",
    notes: "Cleared with snake.",
    partsUsed: [],
    followUps: [],
    ageHours: 26,
  },
  {
    id: "wo-sample-09",
    title: "Replace forklift battery",
    status: "open",
    site: "Warehouse",
    asset: "Forklift 3",
    notes: "",
    partsUsed: [{ id: "p1", name: "Battery 48V", qty: 1 }],
    followUps: [],
    ageHours: 20,
  },
  {
    id: "wo-sample-10",
    title: "Reset tripped breaker",
    status: "done",
    site: "Plant B",
    asset: "Panel 7",
    notes: "Cause: overloaded circuit.",
    partsUsed: [],
    followUps: [{ id: "f1", text: "Audit panel 7 load" }],
    ageHours: 12,
  },
  {
    id: "wo-sample-11",
    title: "Paint safety lines",
    status: "blocked",
    site: "Plant A",
    asset: "Floor zone 2",
    notes: "Paint delivery late.",
    partsUsed: [],
    followUps: [],
    ageHours: 6,
  },
  {
    id: "wo-sample-12",
    title: "Check fire extinguisher tags",
    status: "open",
    site: "Office",
    asset: "Floor 2",
    notes: "",
    partsUsed: [],
    followUps: [],
    ageHours: 1,
  },
];

const HOUR_MS = 3_600_000;

export async function seed(pool: Pool, clock: Clock): Promise<void> {
  const now = clock.now();
  for (const o of SEED) {
    const at = now - o.ageHours * HOUR_MS;
    await pool.query(
      `INSERT INTO work_orders
         (id, title, status, site, asset, notes, parts_used, follow_ups, sample, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true, $9, $9)
       ON CONFLICT (id) DO NOTHING`,
      [
        o.id,
        o.title,
        o.status,
        o.site,
        o.asset,
        o.notes,
        JSON.stringify(o.partsUsed),
        JSON.stringify(o.followUps),
        at,
      ],
    );
  }
}
