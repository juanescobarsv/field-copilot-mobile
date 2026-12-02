# Build log: harden (T19)

- Branch feat/harden from origin/main. Postgres 18 container `field-harden-pg` on 5519 (removed at the end).
- Full suite on main: install, typecheck, lint, format check, build, unit tests with coverage (shared 34, ai 49, metrics 8, api 55, mobile 97), e2e 18 of 18 (chromium and demo projects), replay eval on heldout (precision 0.948, recall 0.982, exact 0.850, injection followed 0/4). All green.
- Regression found: `docker compose up -d db` fails with Postgres 18 because the volume is mounted at `/var/lib/postgresql/data`. Mounted at `/var/lib/postgresql`; verified with `up --wait` on a throwaway project.
- Committed failing tests first: Vercel guard (handler), vercel.json headers (mobile jest), not-found and OG meta (e2e).
- Added `+not-found.tsx`, OG and Twitter meta in the root layout, `public/og.png` (1200x630, rendered from HTML with Playwright Chromium), `main` landmark in `Screen`.
- States check: records and sync log have loading, empty and error states; capture has empty states. No change needed.
- Lighthouse: 5 runs, numbers in docs/metrics.md. First batch was invalid (no COOP/COEP on the scratch server) and was discarded.
- Not done: rate limit (see harden-1), Lighthouse on a deployed URL.
