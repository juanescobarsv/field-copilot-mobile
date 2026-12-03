# Pull request history

This repository was rebuilt from a cleaned copy of its Git history. The original pull request pages live in a private archive, so this file keeps the written trail: one entry per merged pull request, in order, with the stated reason for the change.

Merged pull requests: 27. Dependabot updates are left out.

## #3 feat(shared): HLC receive, mutation schemas and merge (T02) (2026-12-02)

Ship T02: a deterministic merge with HLCs so the store (T03) and server (T05) share one pure function.

## #4 feat(api): data model, API base and CI (T01a) (2026-12-02)

Ship T01a: the data, API base and CI that later tasks build on.

## #5 feat(mobile): app shell, tokens, theme and UI primitives (T01b) (2026-12-02)

Ship the app shell for T01b: tokens, theme, primitives and tabs, so later tasks build screens on them.

## #6 feat(api): server sync endpoints (T05) (2026-12-02)

Ship T05: devices push offline edits and pull changes; each mutation applies exactly once and conflicts are logged.

## #7 feat(ai): provider abstraction (T04) (2026-12-02)

Ship T04: one provider interface (`replay | claude-cli | api`) so extraction (T07) and the budget guard (T08) code against a single contract with no live calls in CI.

## #9 feat(mobile): local sqlite store and outbox (T03) (2026-12-02)

Edits must be stored locally and queued for sync atomically, so offline work is never lost or duplicated (T03).

## #10 feat(e2e): Playwright harness with axe smoke and CI job (T06) (2026-12-02)

Ship T06: a Playwright e2e harness against the Expo web export, with axe checks in light and dark.

## #11 feat(ai): extraction core and session runner (T07) (2026-12-02)

Ship T07: turn dictated segments into streamed, diffed work order field frames, with the T04 review carry-overs.

## #12 feat(api): budget guard for live providers (T08) (2026-12-02)

Live AI providers (claude-cli, api) must stop at a daily cap, with the day taken from the injected clock.

## #13 feat(sync): sync client and exactly-once suite (T09) (2026-12-02)

Ship T09: a sync client whose headline claim, every queued edit applies exactly once after reconnect, is property-tested against the real server and Postgres.

## #15 feat(extraction): extraction client with ws and ndjson transports (T13) (2026-12-02)

Ship the T13 extraction client: transcript sources, one `connectExtraction` for ws and http-ndjson, and a `useExtraction` hook that locks edited fields.

## #16 feat(api): streaming extraction endpoints and review must-fixes (T10) (2026-12-02)

Ship T10: `/ws/extract` and `POST /api/extract/stream` over one session runner, plus the T07 and T08 review must-fixes.

## #17 feat(records): records, search, sync log and flow 3 (T11) (2026-12-02)

Ship T11: Records with search and status pills, record detail deep link, Sync log, state primitives, e2e flow 3. Wire `startSync` with the after-edit trigger and surface a blocked queue (t09-4).

## #18 feat(ai): extraction eval dataset, replay gate and prompt v2 (T12) (2026-12-02)

Goal: measure work order extraction with real, reproducible scores and fail CI when they regress (T12).

## #19 feat(capture): capture and review screen with e2e flow 1 (T14) (2026-12-02)

Ship T14: capture a dictated update, watch fields fill with confidence and evidence, edit, accept, and see the record go Pending then Synced. Also closes the T13 must-fix list.

## #20 feat(metrics): latency, bundle size and cold start measurements (T17) (2026-12-02)

Report real latency, bundle size, cold start and axe numbers, each with run count, spread, date, machine and limiting factor (T17).

## #21 feat(offline): offline capture and conflict flow with e2e flow 2 (T15) (2026-12-02)

Deliver T15: offline switch, queued captures extracted on reconnect, conflict pill and Sync log with both values, labelled device B control, e2e flow 2.

## #22 feat(mobile): Maestro flows and mobile testing doc (T16) (2026-12-02)

T16: committed Maestro flows for dictate, offline sync and records search, with honest status on whether they ran.

## #23 feat(deploy): web demo config with NDJSON e2e project (T18) (2026-12-02)

Prepare the deployed web demo (T18) without deploying: Vercel config, one Node function over Fastify, replay-only demo mode, and an e2e project proving it.

## #24 feat(harden): not-found page, OG image, headers and integration fixes (T19) (2026-12-02)

Harden the merged app: custom not-found page, link previews, response headers, and the security items from the PR #23 review.

## #25 docs(demo): screenshots and deploy notes (T20) (2026-12-02)

Record the v1.0.0 private deployment and its verification.

## #26 docs: README, case study and built-with-agents (T21) (2026-12-02)

Document v1.0.0 for readers: README from the factory template, case study, honest limits.

## #27 docs: retro (T22) (2026-12-02)

Close the build with a retro grounded in the build log.

## #28 docs(readme): meet README standard (2026-12-02)

Fixes gaps from an independent README-standard check. - Add docs/demo.gif (8 s, 116 KB): slideshow of 4 committed screenshots, built by scripts/build-demo-gif.mjs (pnpm demo:gif; gifenc 1.0.3, pngjs 7.0.0 pinned). README says it is stills, not a recording. - Correct test counts to the latest main CI run 46828733555...

## #30 feat(api): public demo mode guard (2026-12-02)

Make the API safe to expose publicly: one switch (`PUBLIC_DEMO=1`) gives a read-only, replay-only, rate-limited API.

## #31 feat(mobile): public demo banner and push-free sync (2026-12-02)

With PUBLIC_DEMO=1 the API refuses writes, so the web client must say so and stop pushing.

## #32 feat(e2e): public demo e2e, README and publish guide (2026-12-02)

Prove public demo mode end to end and give the owner the exact steps to publish.
