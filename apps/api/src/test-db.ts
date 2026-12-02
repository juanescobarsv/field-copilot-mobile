import { randomBytes } from "node:crypto";
import pg from "pg";

export type TestDb = { url: string; pool: pg.Pool; drop(): Promise<void> };

export function adminUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must point at a Postgres server for api tests");
  return url;
}

export async function createTestDb(): Promise<TestDb> {
  const name = `field_t01a_${randomBytes(4).toString("hex")}`;
  const admin = new pg.Pool({ connectionString: adminUrl(), max: 1 });
  await admin.query(`CREATE DATABASE ${name}`);
  const target = new URL(adminUrl());
  target.pathname = `/${name}`;
  const url = target.toString();
  const pool = new pg.Pool({ connectionString: url });
  let dropping = false;
  pool.on("error", (err) => {
    if (!dropping) throw err;
  });
  return {
    url,
    pool,
    async drop() {
      dropping = true;
      await pool.end();
      await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
      await admin.end();
    },
  };
}
