# Build log: ship (T20)

- Neon project `field-copilot-mobile` and Vercel project `field-copilot-mobile` already existed. Deployment Protection (`ssoProtection: all`) confirmed ON before the production deploy.
- Set `DATABASE_URL` (sensitive, `sslmode=require`), `DEMO_MODE=true`, `AI_PROVIDER=replay` for production through `vercel env add`; no value printed.
- Ran `db:migrate` and `db:seed` against Neon (12 sample work orders). A stale `@field/shared` build broke the first run; `pnpm turbo run build --filter=@field/api...` fixed it.
- `vercel deploy --prod`: Ready. `verify-private.sh` PASS (redirect to Vercel login) for the deployment URL, `field-copilot-mobile.vercel.app`, the team alias, and `/health` on the prod domain.
- Authenticated checks through `vercel curl`: `/health` returns `{"ok":true,"db":"ok"}`; `/` serves the SPA; `POST /api/extract/stream` streams NDJSON (3 field frames, then done); `GET /api/sync` and `/api/conflicts` return seeded data.
- Earlier unknowns resolved: function file tracing works (`apps/api/dist` and the extract fixture load in the function), and the rewrites preserve `req.url` (`/health`, `/api/sync` route correctly). No fix needed.
- Demo flow ran in a Playwright browser whose requests went through `vercel curl` (no bypass secret created): play fixture, edit title, accept, Records shows Synced, in light and dark. Screenshots in `docs/screenshots`. The run added two demo records to the production DB.
- A guard blocked a first attempt that put a generated protection-bypass secret in an environment variable. Not retried; the `vercel curl` proxy was used instead.
- Not run in the deployed browser: step 4 and 5 of the demo script (second profile, offline toggle). They are covered by e2e flow 2 in CI.
