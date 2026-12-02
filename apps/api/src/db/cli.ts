import { systemClock } from "@field/shared";
import pg from "pg";
import { parseEnv } from "../env.js";
import { migrate } from "./migrate.js";
import { seed } from "./seed.js";

const command = process.argv[2];
const env = parseEnv(process.env);
const pool = new pg.Pool({ connectionString: env.DATABASE_URL });
try {
  if (command === "migrate") {
    const applied = await migrate(pool);
    console.log(`migrated: ${applied.length ? applied.join(", ") : "nothing to apply"}`);
  } else if (command === "seed") {
    await seed(pool, systemClock);
    console.log("seeded 12 sample work orders");
  } else {
    throw new Error(`unknown command: ${command ?? "(none)"}; use migrate or seed`);
  }
} finally {
  await pool.end();
}
