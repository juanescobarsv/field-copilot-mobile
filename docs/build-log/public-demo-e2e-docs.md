# public-demo-e2e-docs (PR 3 of 3)

- E2E: `pnpm --filter @field/e2e test:e2e:public-demo` starts the stack with `PUBLIC_DEMO=1`. It checks the banner, the recorded records and replay flow, zero `POST /api/sync` from the page, a 403 `demo_read_only` write and the friendly unknown-input message. The default run is unchanged and passes (21 tests).
- Harness: the static server now proxies `/health` like `vercel.json` does.
- Docs: README section and at-a-glance line, `docs/publish-demo.md` (owner commands, not run).
- Not verified: a real Neon role, Vercel env or deploy; the pg deprecation warning from the per-connection `SET` (works on pg 8, to revisit at pg 9).
