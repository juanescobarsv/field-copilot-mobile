# ADR: public demo mode (PUBLIC_DEMO=1)

Status: accepted. Context: the deployment sat behind Vercel Deployment Protection with no app auth; the owner intends to make it public.

Decision: one env switch, `PUBLIC_DEMO=1` (default `0`), enforced centrally in `apps/api/src/demo-guard.ts`. An `onRequest` hook serves a route only if `METHOD pattern` is in `DEMO_READ_ROUTES`; anything else, including unmatched paths, gets 403 `{"error":"demo_read_only"}` before the body is read. The same hook applies a per-IP, per-route fixed-window limit (429 `{"error":"rate_limited"}`), counting an IPv6 /64 as one client. The two data reads may be answered by the CDN for 60 seconds. The only route that reads a body caps it at 1 KB.

Mutating entry points found (all HTTP; the web export has no server actions):

| Entry point                             | Writes                                             | Demo mode                                                                                                                               |
| --------------------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/sync`                        | `work_orders`, `applied_mutations`, `conflict_log` | denied 403                                                                                                                              |
| `GET /ws/extract` (WebSocket)           | `daily_budget` and a provider call in live modes   | denied 403                                                                                                                              |
| `POST /api/extract/stream`              | `daily_budget` and a provider call in live modes   | allowed, replay only: fixture id must match a bundled transcript, provider is forced to `replay`, unknown id returns `demo_replay_only` |
| `pnpm db:migrate`, `pnpm db:seed` (CLI) | schema, sample rows                                | not reachable over HTTP; run by the owner with an admin role                                                                            |

Allowed reads: `GET /health` (returns `ok`, `db`, `publicDemo` only), `GET /api/sync` (pull), `GET /api/conflicts`.

Rejected alternatives:

- Per-handler checks: a new route would default to open. The test enumerates the registered route table (`app.routes`) so a route not on the allowlist fails the "denied" assertion.
- Postgres counter table for rate limits: the demo role is read-only, so it cannot write a counter. The limiter is in memory per instance (approximate on serverless); `docs/publish-demo.md` adds a Vercel firewall rule as the shared backstop.
- Connection `options=-c default_transaction_read_only` startup parameter: Neon's pooler rejects startup options. The pool instead runs `SET default_transaction_read_only = on` on connect; the authoritative control is a SELECT-only database role (`docs/publish-demo.md`).

Consequences: `buildApp({publicDemo:true})` throws unless the provider is `replay`; `createHandler` and `server.ts` force `replay` when `PUBLIC_DEMO=1` whatever `AI_PROVIDER` says, and the Vercel start guard requires `PUBLIC_DEMO=1` (since 2026-12-24; `DEMO_MODE=true` alone used to pass). `trustProxy` is on only when running on Vercel (`createHandler`), which overwrites `X-Forwarded-For`; `server.ts` keys on the socket address.

Deployment Protection: CLAUDE.md says it stays ON. This repo changes no Vercel setting; turning protection off is the owner's own decision, to be made together with updating that rule.

Updated 2026-12-24: the owner turned protection off and the demo is public. CLAUDE.md now requires the deployment to stay read-only instead.
