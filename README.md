# Field Copilot (mobile)

Scaffold stage. The full README follows templates/README.template.md at release.

## Run locally

```bash
pnpm install
pnpm build
```

## Quick start

```bash
cp .env.example .env
docker compose up -d db
pnpm install
pnpm --filter @field/api db:migrate && pnpm --filter @field/api db:seed
pnpm build
pnpm --filter @field/api dev          # API on :8787
pnpm --filter @field/mobile exec expo start --web
pnpm test:e2e --project demo          # flows 1 and 2 over NDJSON
```

## Web demo deployment

The web export is static; one Node function (`api/index.mjs`) wraps the Fastify HTTP routes. The web build always uses the `http-ndjson` transport, and `DEMO_MODE=true` forces the replay provider, so no model key or live call is involved.

1. Create a Neon database and set its connection string (with `sslmode=require`) as `DATABASE_URL` in Vercel.
2. Run `DATABASE_URL=<neon url> pnpm --filter @field/api db:migrate && pnpm --filter @field/api db:seed` once. Both are idempotent.
3. Set `DEMO_MODE=true` and `AI_PROVIDER=replay` in Vercel, then deploy.
4. Keep Deployment Protection ON. An anonymous `curl -I` must get 401 or a redirect to Vercel login; check `/health` (`db:"ok"`) from an authenticated session.

Screenshots of the deployed capture and records screens (light and dark) are in `docs/screenshots`. Authenticated smoke tests use `vercel curl <path> --deployment <url>`; do not create a protection bypass secret.

### Security note

`/api/sync` and `/api/extract/stream` have no authentication and no rate limit. The only protection on the demo is Vercel Deployment Protection, so keep it ON. The deployed function refuses to start on Vercel unless `DEMO_MODE=true`, and the budget guard (`DAILY_BUDGET_USD`) caps live-provider spend for local runs. Before any public deployment, add per-user auth and a rate limit. The web build sends `X-Content-Type-Options: nosniff` and `frame-ancestors 'none'`.

## 60-second demo script

All transcripts are labelled "Transcript fixture"; no speech-to-text API runs.

1. (0:00) Capture tab: play "Condenser fan motor". Fields stream in with confidence meters.
2. (0:15) Edit the title; "Edited by you" appears. Press Accept. The record shows Pending, then Synced.
3. (0:30) Records tab: open a record, switch Offline mode on, change its status.
4. (0:40) In a second browser profile, change the same record's status and let it sync.
5. (0:50) Switch Offline mode off in the first browser. The edits sync, the later hybrid clock wins, and the Sync log shows the conflict with both values.
