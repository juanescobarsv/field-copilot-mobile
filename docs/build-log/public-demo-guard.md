# public-demo-guard (PR 1 of 3)

- Scope: API guard, read-only session, replay-only provider, body cap, per-IP limit, tests, ADR.
- Verified: `pnpm --filter @field/api test|lint|typecheck|build` green with the local Postgres on 5435.
- Not in this PR: client banner and sync handling (PR 2), e2e, README, `docs/publish-demo.md` (PR 3).
