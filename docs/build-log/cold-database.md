# cold-database

- Production logs (2026-12-25 04:40 UTC) show three `/health` 503s in two regions, all "Connection terminated due to connection timeout" at the 1.5 s limit. The likely cause is Neon waking a suspended database.
- `DB_CONNECT_TIMEOUT_MS` is now 10 s. That stays below the client's 15 s request timeout, so a database that is really down still answers with an error.
- Test: `cold-db.test.ts` puts a proxy that stays silent for 3 s in front of Postgres. It failed with 1.5 s and passes with 10 s.
- Not verified: the deployed behaviour on a suspended Neon database.
