# Agent brief: field-copilot-mobile

Offline-first Expo app. Dictated field updates become structured work orders over a streaming extraction backend, and edits sync with deterministic conflict resolution. Read your task in `docs/plan.md`. Read `docs/architecture.md` only for the sections your task touches.

## Stack

- `apps/mobile`: Expo SDK 58, Expo Router, React Native 0.88, Zustand, expo-sqlite, jest-expo. Web export goes to `apps/mobile/dist`.
- `apps/api`: Fastify 5 with @fastify/websocket, `pg` with SQL migrations, pino. Postgres 18 (compose port 5435).
- `packages/shared`: Zod 4 schemas (WorkOrder, Mutation, frames), HLC, merge. Vitest and fast-check.
- `packages/ai` (from T04): provider abstraction (`AI_PROVIDER` = replay | claude-cli | api), extraction, evals. Copied from churn-radar.
- `e2e/` (from T06): Playwright against the web export, with axe.

## Commands

```
docker compose up -d db
pnpm install
pnpm typecheck && pnpm lint && pnpm test && pnpm build
pnpm --filter @field/api db:migrate && pnpm --filter @field/api db:seed   # from T01a
pnpm test:e2e                                                             # from T06
pnpm --filter @field/ai eval --split heldout --provider replay           # from T12
```

Run the affected package's tests on each task. The full suite runs once per wave.

## Rules

- TypeScript strict. Zod at every boundary: HTTP body, ws frame, env, model output, SQLite row.
- Use the plan ADRs in `docs/decisions/00-plan.md`. Do not reopen them without a new ADR.
- Time comes from the injected `Clock`. No calendar date literal in any test.
- The transcript is untrusted input. Never concatenate it into instructions.
- UI: tokens only, no hex in components. Every status shows an icon and a label. Touch targets are at least 44. Verify light and dark. Label sample data and fixtures in the UI.
- Honesty: no speech-to-text API. Fixtures are labelled "Transcript fixture". Never claim Maestro, a device or a measurement ran without output to show.
- No EAS, Snack, Appetize or third-party hosting. Public repository and public demo: never commit secrets, personal e-mail addresses or private data. Build secret-shaped test strings at runtime.
- `claude-cli` and `api` never run in CI (ci-guard). Live calls pass the budget guard.
- Each test must be able to fail. Pair every absence check with a presence check, and never call `every()` on a list that might be empty.

## Per task

- Branch `t<NN>-<slug>`, one PR, squash merge. Title `type(scope): subject`. PR body at most 40 lines (Why, What changed, Scope, Tradeoffs, Blast Radius, Verification).
- At most about 400 changed lines, excluding fixtures and lockfiles. If it grows past that, split and report.
- Write `docs/build-log/<task>.md` (phases, commands run, results) and `docs/decisions/<task>.md` (ADRs `<task>-<n>`, 3 to 6 lines each). Add one row per decision to `docs/decision-log.tsv`.
- Use your own scratch dir and DB name (`field_<task>`). Never delete a path you did not create.
- Turn budget: report by turn 30 of 40. Push WIP before then.
- Review: a separate agent posts `gh pr review --comment` with PASS or FAIL. The orchestrator merges on green CI plus PASS.

## Tasks (deps in plan.md)

| Wave | Id   | Title                                              |
| ---- | ---- | -------------------------------------------------- |
| 1    | T01a | Foundation: data, API base, CI, seed, logs         |
| 1    | T01b | Foundation: app shell, tokens, primitives          |
| 1    | T02  | HLC and merge with fast-check                      |
| 2    | T03  | Local store and outbox (expo-sqlite)               |
| 2    | T04  | AI provider abstraction                            |
| 2    | T05  | Server sync endpoints                              |
| 2    | T06  | E2E harness (Playwright, axe)                      |
| 3    | T07  | Extraction core                                    |
| 3    | T08  | Budget guard                                       |
| 3    | T09  | Sync client and exactly-once suite                 |
| 4    | T10  | Streaming endpoints (ws, NDJSON)                   |
| 4    | T11  | Records, search, sync status, conflict log, flow 3 |
| 4    | T12  | Evals (dev and held-out, CIs)                      |
| 4    | T13  | Extraction client (sources, transports, hook)      |
| 5    | T14  | Capture and review, flow 1                         |
| 6    | T15  | Offline capture and conflict, flow 2               |
| 6    | T17  | Metrics (latency, bundle, cold start, a11y)        |
| 7    | T16  | Maestro flows (committed; run only if CLI)         |
| 7    | T18  | Deployed web demo (replay, protected)              |
