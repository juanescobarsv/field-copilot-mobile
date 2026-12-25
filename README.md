# Field Copilot (mobile): offline-first dictation to work-order records

Turns a dictated update into a work-order record and keeps edits working offline. Property tests in CI check that every queued edit applies exactly once after reconnect.

![CI](https://github.com/juanescobarSV/field-copilot-mobile/actions/workflows/ci.yml/badge.svg) ![version](https://img.shields.io/badge/version-v1.0.0-blue) ![license](https://img.shields.io/badge/license-MIT-green)

> **Portfolio:** this is one of ten projects. Case studies, architecture diagrams and proof for all of them: https://juanescobar.vercel.app

> Public repository. Live demo: https://field-copilot-mobile.vercel.app (public, read-only demo of recorded data, no live AI calls; the app shows the banner "Public demo: read-only, recorded data"). The screenshots below show it.

![Demo slideshow: capture screen and records list in light and dark themes, built from screenshots](docs/demo.gif)

The GIF above is an 8 s slideshow of the four screenshots below (light and dark, Capture and Records). It is built from still images with `pnpm demo:gif`, not recorded from a running session, and it shows no streaming or offline behavior. The [60-second demo script](#60-second-demo-script) describes the full flow. No walkthrough video exists.

## At a glance

- **What it is:** An Expo (React Native) app, with a web export, that extracts the title, status and notes of a work order from a dictated field update and syncs offline edits with deterministic conflict resolution.
- **Problem it solves:** Technicians dictate updates with poor connectivity, and two devices can edit the same record while offline.
- **Key capabilities:** field extraction with confidence and evidence, sent as frames over a stream once the model has answered; offline edit queue in SQLite; per-field last-writer-wins merge on a hybrid logical clock; Sync log that shows both values of a conflict; light and dark themes.
- **Tech stack:** TypeScript, Expo SDK 58, Expo Router, expo-sqlite, Zustand, Fastify, WebSocket (ws, native client only), NDJSON streaming, Postgres 18, Zod, structured outputs with schema repair, Vitest, Jest, fast-check, Playwright, axe-core, Maestro (flows committed, not run), Vercel, Neon.
- **Results (measured, 2026-12-02, one Apple M4 Pro laptop):** held-out extraction key-term match 0.850 (17/20 cases; it checks that required terms are present, not that nothing was added) with 0/4 injection attempts followed; offline exactly-once property run in CI reports `exactly_once` equal to `edits` on every seed checked (for example 756 of 756); Lighthouse accessibility 100 in 5 of 5 runs; web export 465,353 B gzip JS (2026-12-24); end-of-dictation to done p95 5983 ms with the local `claude-cli` provider (3 runs of 30). Details and limits: [docs/metrics.md](docs/metrics.md), [docs/evals.md](docs/evals.md).
- **Public demo mode:** `PUBLIC_DEMO=1` makes the API read-only and replay-only: recorded data, no live model calls, no database writes. See [Public demo mode](#public-demo-mode).
- **Status and version:** v1.0.0, 2026-12-02.
- **Data:** Synthetic. 12 seeded work orders, 60 synthetic transcripts, recorded transcript fixtures. No real technician speech.
- **Where to look:** [Case study](docs/case-study.md) · [Architecture](docs/architecture.md) · [Decisions](docs/decisions/00-plan.md) · [Build log](docs/build-log/00-plan.md) · [Evals](docs/evals.md) · [Metrics](docs/metrics.md)

## Contents

[Why this exists](#why-this-exists) · [Features](#features) · [Screenshots](#screenshots) · [Architecture](#architecture) · [Key decisions](#key-decisions-why-x-over-y) · [Tech stack](#tech-stack) · [Quality](#quality) · [Built with agents](#built-with-agents) · [Run locally](#run-locally-in-under-5-minutes) · [Web demo deployment](#web-demo-deployment) · [60-second demo script](#60-second-demo-script) · [Trade-offs](#trade-offs-and-what-i-would-do-next) · [Author](#author)

## Why this exists

Field work happens where the signal is weak. An update dictated in a basement plant room still has to become a clean record, and two people can change the same record before either syncs. This project builds that path end to end and tests the claim that every queued edit applies exactly once after reconnect.

## Features

- Capture a dictated update and get title, status and notes, each with a confidence meter and its transcript evidence. The server sends one frame per field after the full model response; the model output itself is not streamed. Parts and follow-ups are not extracted: dictated ones stay in the notes text.
- Edit any extracted field. Edited fields lock against later model frames. Accept writes one mutation per changed field.
- Work offline. Edits go to SQLite and an outbox in one transaction. A capture is stored before extraction starts and stays until you accept or discard it; offline it waits as "Queued for extraction".
- Reconnect and sync. The outbox drains in order with stable mutation ids, so retries never double-apply.
- Resolve conflicts by rule: the later hybrid-clock write wins per field, and an edit always counts as later than what its author had on screen. List items merge by element id. When two people edit without seeing each other, both devices list both values in the Sync log.
- Search all records, with a sync status pill (synced, pending n, conflict, not synced) and deep links.
- Use light and dark themes. axe finds no serious or critical issue on any route.

## Screenshots

Retaken on 2026-12-24 from the current app in public demo mode.

![Capture screen, light theme, with extracted fields, confidence meters and a labelled transcript fixture](docs/screenshots/capture-light.png)
![Capture screen, dark theme, with extracted fields and confidence meters](docs/screenshots/capture-dark.png)
![Records list, light theme, with search and a sync status pill on each record](docs/screenshots/records-light.png)
![Records list, dark theme, with search and a sync status pill on each record](docs/screenshots/records-dark.png)

## Architecture

```mermaid
flowchart LR
  subgraph Device["apps/mobile (Expo Router; iOS, Android, web export)"]
    TS["TranscriptSource<br/>fixture (labelled) | device (on-device STT)"]
    UI["Screens: Capture/Review, Records, Sync log"]
    ST["Zustand store"]
    DB[("expo-sqlite<br/>work_orders, outbox,<br/>conflict_log, meta")]
    SY["Sync client<br/>drain outbox, pull, backoff"]
    EX["Extraction client<br/>ws | http-ndjson"]
    TS --> EX
    UI <--> ST <--> DB
    ST --> SY
    EX --> UI
  end
  subgraph API["apps/api (Fastify)"]
    WS["/ws/extract (ws)"]
    NS["POST /api/extract/stream (NDJSON)"]
    SR["Extraction session runner"]
    SU["POST /api/sync, GET /api/sync, GET /api/conflicts"]
    BG["Budget guard"]
  end
  subgraph AI["packages/ai"]
    PR["LlmProvider: replay | claude-cli"]
    XT["extractFields: untrusted wrap, Zod, 1 repair turn"]
    EV["eval runner: dev / held-out, CI"]
  end
  subgraph SH["packages/shared"]
    Z["Zod: WorkOrder, Mutation, frames"]
    H["HLC + merge (LWW per field, list by element id)"]
  end
  PG[("Postgres 18 (local compose, Neon deployed)<br/>work_orders, applied_mutations,<br/>conflict_log, daily_budget")]
  EX <-->|frames| WS
  EX <-->|frames| NS
  WS --> SR
  NS --> SR
  SR --> XT --> PR
  SR --> BG --> PG
  SY <-->|mutations, acks, state| SU --> PG
  SU --> H
  ST --> H
```

Key points. Full detail in [docs/architecture.md](docs/architecture.md).

- One Zod schema set in `packages/shared` serves the app, the API and the property tests.
- The merge is a pure function used by both device and server. fast-check proves convergence under any permutation and duplication of mutations.
- Vercel functions cannot hold WebSockets, so the deployed demo streams the same frames as NDJSON over one HTTP response. Every web build uses NDJSON, locally and in CI. Only the native app uses WebSocket, and it has not been run; the `/ws/extract` route is covered by API tests and the latency script.
- A budget guard reserves a daily call slot in Postgres before each live model call. Replay never touches it.

## Key decisions: why X over Y

- Per-field last-writer-wins on a hybrid logical clock, with list items as element registers, over a CRDT library: the rule is small and fast-check can prove it ([ADR P-2](docs/decisions/00-plan.md)).
- Plain SQL with `pg` over an ORM: fewer layers and a migration runner I can test per database ([ADR P-4](docs/decisions/00-plan.md)).
- NDJSON over HTTP for the deployed demo over WebSocket: Vercel functions cannot hold sockets ([ADR P-5](docs/decisions/00-plan.md)).
- Offline dictation queues the transcript, not the fields, over queueing partial extraction: extraction is re-run on reconnect against a consistent transcript ([ADR P-12](docs/decisions/00-plan.md)).
- Recorded transcript fixtures over a speech-to-text API: there is no API credit, and real dictation is on-device only ([ADR P-8](docs/decisions/00-plan.md)).

## Tech stack

- App: Expo SDK 58, Expo Router, React Native, expo-sqlite (wasm on web), Zustand, expo-speech-recognition (on-device).
- API: Fastify, ws, NDJSON streaming, pino logs, Postgres 18 (Neon when deployed), plain SQL migrations.
- AI: provider abstraction (`replay`, `claude-cli`; an `api` adapter exists in `packages/ai` but the server passes it no key, so it cannot be used), Zod-validated structured output with one repair turn, untrusted-transcript wrapping, budget guard.
- Testing: Vitest, Jest, fast-check, Playwright with axe-core, Maestro flows (committed, not run).
- Infra: pnpm and Turborepo monorepo, GitHub Actions, docker compose, Vercel.

## Quality

| Metric                                                                          | Value (from real runs)                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit tests                                                                      | shared 41, ai 50, metrics 8, api 88, mobile 153: 340 in total (CI on main, 2026-12-25)                                                                                                                                                                                  |
| e2e                                                                             | 34 of 34 Playwright tests: 31 in the chromium and demo projects, 3 in public-demo (CI on main, 2026-12-25)                                                                                                                                                              |
| Eval, held-out (n=20, replay of recorded `claude-haiku-5-5` output, 2026-12-02) | precision 0.948, recall 0.982, key-term match 0.850 (Wilson 95% CI 0.640 to 0.948), injection followed 0/4. 6 of the 20 notes add filler the speaker did not say, and key-term match does not penalise it ([details](docs/evals.md#what-key-term-match-does-not-catch)) |
| Lighthouse (n=5, local server, slow-4G simulation)                              | accessibility 100, best practices 96, SEO 100, performance 56 to 69, LCP about 12.7 s (2026-12-02). On 2026-12-24, with compression, an API and 80 ms latency: performance 77 to 78, layout shift 0                                                                     |
| axe                                                                             | no serious or critical violations on 3 routes in light and dark; 1 moderate `region` each                                                                                                                                                                               |
| Latency, end to done, p95                                                       | replay 0.54 ms (server only); `claude-cli` 5983 ms (3 x 30 sessions)                                                                                                                                                                                                    |
| Cost per request                                                                | Not measured. The model ran through a local subscription CLI, not a priced API.                                                                                                                                                                                         |
| Native cold start                                                               | Unmeasured. No simulator run.                                                                                                                                                                                                                                           |

Reproduce: tests `pnpm test`; e2e `pnpm test:e2e`; eval `pnpm --filter @field/ai eval --split heldout --provider replay`; latency `pnpm --filter @field/metrics latency --provider <replay|claude-cli>`; bundle size, axe and cold start `pnpm --filter @field/metrics app` (needs a migrated `DATABASE_URL`); Lighthouse was run by hand with Lighthouse CLI 13.6.0 and has no script, settings in [docs/metrics.md](docs/metrics.md#lighthouse-web-export). Nothing in this table was run on a device or simulator; the Maestro flows were never run.

Sources and limits: [docs/metrics.md](docs/metrics.md), [docs/evals.md](docs/evals.md). Dataset v1 has one author, so label agreement is not measured. Each eval configuration ran once.

## Built with agents

Claude agents built this repository through a factory workflow: an orchestrator planned an 18-task DAG in 7 waves ([docs/plan.md](docs/plan.md)), implementer agents each took one task on its own branch, and separate reviewer agents checked every PR. Scope came from the PRD ([docs/prd.md](docs/prd.md)). Counts below come from `gh pr list --state merged` and the PR review comments on 2026-12-02.

- 21 merged pull requests, one per task (squash).
- 13 reviewer comments carried a `VERDICT: FAIL` across 10 of the 21 PRs. Each was fixed and re-reviewed before merge. Reviewers ran the code and planted bugs to show tests can fail.
- Decision log: 28 rows in [docs/decision-log.tsv](docs/decision-log.tsv). One ADR file per task in [docs/decisions](docs/decisions). One build-log file per task in [docs/build-log](docs/build-log).

The PR numbers below are from the original repository, whose history was rebuilt before publishing, so they do not match pull requests on GitHub. [docs/pr-history.md](docs/pr-history.md) lists each one.

FAIL verdicts that caught real problems:

- T15 (PR 21): toggling the offline switch off while the device had no signal opened an extraction connection anyway, and a failed queued item is never re-queued, so a user would lose a queued capture. Reviewer reproduced it with a fake engine. Fixed in `setOffline` with a test that fails without the fix.
- T16 (PR 22): the Maestro test only prefix-checked templated ids, so `id: play-nonexistent` passed. The check was vacuous for 2 of 6 ids. Fixed by building the known set from source.
- T10 (PR 16): a client could bypass the daily call cap by disconnecting, because release decremented the call count on abort. Reproduced with real sockets, 40 rounds, 40 provider calls, 0 refusals.
- T05 (PR 6): an edit to a seeded work order wiped its parts and follow-ups. The race test also could not fail.
- T08 (PR 12): the parallel-reserve test passed against a planted non-atomic reserve because the pool was cold. Fixed by warming the pool, after which the plant failed 5 of 5 runs.
- T01a (PR 4): CI used `rg`, which is not on the runner, so the calendar-literal and secret scans never ran and passed vacuously.
- T06 (PR 10): the e2e job hung until cancelled, and the dark axe cases scanned the light theme.

Not verified by agents: Maestro flows never ran (no CLI or simulator), and the model-side numbers come from one run per configuration.

## Run locally in under 5 minutes

Needs Docker and Node 22.13 or newer. No API keys: the API uses recorded replay fixtures.

### Quick start

```bash
cp .env.example .env
docker compose up -d --wait db
pnpm install
pnpm build
pnpm --filter @field/api db:migrate && pnpm --filter @field/api db:seed
```

Then start the API and the web app, each in its own terminal (both keep running):

```bash
pnpm --filter @field/api dev                        # API on :8787
```

```bash
pnpm --filter @field/mobile exec expo start --web   # app on :8081, forwards /api and /health to the API
```

Optional, flows 1 and 2 in a browser (uses its own temporary database and ports):

```bash
pnpm --filter @field/e2e exec playwright install chromium
pnpm test:e2e --project demo
```

CI runs these setup steps on a fresh checkout with `scripts/quickstart-smoke.sh`.

## Public demo mode

`PUBLIC_DEMO=1` (default `0`) prepares the deployment for public access. It is read-only and replays recorded data; it does not run anything live.

- Every route not on a small read allowlist returns 403 `{"error":"demo_read_only"}`. That includes `POST /api/sync` and the `/ws/extract` WebSocket.
- `POST /api/extract/stream` replays the recorded extraction for the two bundled sample transcripts. An unknown input gets a message that the demo replays recorded examples. No LLM, Anthropic, `claude-cli`, GitHub or other external call is made.
- The web client shows the banner "Public demo: read-only, recorded data" and does not push edits once `/health` has reported demo mode. The server refuses any push made before that. Edits stay on the device.
- Request bodies are capped, each client (an IPv4 address or an IPv6 /64) is rate limited per route (in memory, per instance), and errors expose no stack traces or connection details.
- The database role for the demo should be SELECT-only. Owner steps: [docs/publish-demo.md](docs/publish-demo.md). Design and the list of mutating entry points: [ADR](docs/decisions/public-demo.md).

## Web demo deployment

The web export is static; one Node function (`api/index.mjs`) wraps the Fastify HTTP routes. The web build always uses the `http-ndjson` transport, and `PUBLIC_DEMO=1` forces the replay provider, so no model key or live call is involved.

1. Create a Neon database and set its connection string (with `sslmode=require`) as `DATABASE_URL` in Vercel.
2. Run `DATABASE_URL=<neon url> pnpm --filter @field/api db:migrate && pnpm --filter @field/api db:seed` once. Both are idempotent.
3. Set `PUBLIC_DEMO=1` and `AI_PROVIDER=replay` in Vercel, for every environment that should run the API, then deploy.
4. The deployment is public (Deployment Protection off). Check `/health` (`db:"ok"`) and that a POST to `/api/sync` returns 403 `demo_read_only`.

Screenshots of the capture and records screens (light and dark) are in `docs/screenshots`. Smoke tests hit the public URL directly.

### Security note

Outside public demo mode, `/api/sync` and `/api/extract/stream` have no authentication and no rate limit. The public demo is protected by Public demo mode (`PUBLIC_DEMO=1`): read-only, replay-only, rate limited per IP. The deployed function refuses to start on Vercel unless `PUBLIC_DEMO=1`. For local runs the budget guard (`DAILY_BUDGET_USD`, per bucket and day) caps live-provider spend, the API and the database listen on loopback only (`API_HOST` changes the API), and `/ws/extract` accepts browser pages only from this machine, from the API's own IP address, or from an origin listed in `WS_ALLOWED_ORIGINS`. For a public deployment use [Public demo mode](#public-demo-mode); the full app still has no auth. The web build sends `X-Content-Type-Options: nosniff` and `frame-ancestors 'none'`.

Not run on a native simulator. Maestro flows are in `apps/mobile/maestro` and documented in [docs/testing-mobile.md](docs/testing-mobile.md). There is no single `pnpm demo` command.

## 60-second demo script

Run this on a local stack. On the public demo only steps 1 and 3 work, and Accept leaves the record Pending: the server refuses writes, so nothing syncs and no conflict can appear.

All transcripts are labelled "Transcript fixture"; no speech-to-text API runs.

1. (0:00) Capture tab: play "Condenser fan motor". Fields appear with confidence meters.
2. (0:15) Edit the title; "Edited by you" appears. Press Accept. The record shows Pending, then Synced.
3. (0:30) Records tab: open a record, switch Offline mode on, change its status.
4. (0:40) In a second browser profile, change the same record's status and let it sync.
5. (0:50) Switch Offline mode off in the first browser. The edits sync, the later hybrid clock wins, and the Sync log shows the conflict with both values.

## Trade-offs and what I would do next

- Outside public demo mode there is no authentication and no rate limit on `/api/sync` and `/api/extract/stream`. Public demo mode (`PUBLIC_DEMO=1`) is the guard for the public deployment; per-user auth is still not built.
- Dictation in the demo and CI uses recorded transcript fixtures, labelled in the UI. Real dictation is on-device and was not exercised on a device.
- Two people who write notes on the same record without seeing each other do not get merged text: one version wins and the other stays in the Sync log.
- An edit made while the device clock was more than 5 minutes ahead gets the server time on arrival, so it can win over a newer edit ([ADR ds-2](docs/decisions/offline-data-safety.md)).
- Maestro flows are committed and validated by a source test but were never run. Native cold start is unmeasured.
- Offline correctness is property-tested at the sync layer. Two browser profiles are covered by e2e flow 2 in CI, not by a device test.
- Extraction latency with a live model (about 4.3 s p50) is one afternoon's sample. The `api` adapter is not wired to the server and was never run.
- On web, one tab at a time can use the offline database. A second tab says so and offers Retry.
- Lighthouse ran against a local server, not the deployed URL. LCP is slow (about 4.8 s on simulated slow 4G) because the first real text waits for the entry script and the SQLite wasm file.
- The conflict flow cannot be seen on the public demo, because it needs two devices writing to the server.
- Next: extraction of parts and follow-ups, a check for unsupported text in notes, auth and rate limiting, a second labeller for the eval set, a device run of the Maestro flows.

## Pull request history

The written trail of every merged pull request is in [docs/pr-history.md](docs/pr-history.md).

## Author

**Juan Escobar**

- Portfolio: https://juanescobar.vercel.app
- GitHub: https://github.com/juanescobarSV
- LinkedIn: https://www.linkedin.com/in/juanescobarsv/
- Other projects (all public):
  - [agent-orchestrator](https://github.com/juanescobarsv/agent-orchestrator): multi-agent workflow engine with a Postgres queue, durable checkpoints and token budgets.
  - [pr-review-copilot](https://github.com/juanescobarsv/pr-review-copilot): pull request reviewer built on the Claude Agent SDK and a custom MCP server.
  - [churn-radar](https://github.com/juanescobarsv/churn-radar): churn risk scoring and plain-language questions over support tickets with hybrid retrieval and prompt-injection evals.
  - https://github.com/juanescobarsv/mcp-gateway
  - [teamboard-saas](https://github.com/juanescobarsv/teamboard-saas): multi-tenant kanban with Postgres row-level security, realtime sync and validated LLM drafts.
  - https://github.com/juanescobarsv/storefront-fake-checkout
  - https://github.com/juanescobarsv/validated-todo-list
  - https://github.com/juanescobarsv/rick-and-morty-registry
  - https://github.com/juanescobarsv/kanban-graphql-board

## License

MIT, see [LICENSE](LICENSE).
