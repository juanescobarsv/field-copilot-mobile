# 00 Plan decisions (P-1 to P-12)

Task ADRs use ids `<task>-<n>` (for example `T05-1`) in `docs/decisions/<task>.md`, so parallel PRs never collide.

## P-1 Copy the provider abstraction into packages/ai

- Decision: copy and trim churn-radar `packages/ai/src/llm`, `ops/budget.ts` and `packages/evals` into `packages/ai`. Do not link repos.
- Why: these modules are proven (contract tests, replay keys, repair turns). Trimming to `extract` and `judge` keeps the surface small.
- Rejected: a shared npm package across portfolio repos, which would add publishing for no capability.

## P-2 Merge rule: per-field LWW, lists as element registers

- Decision: scalar fields use last-writer-wins by HLC. A list is a map from element id to an LWW register holding a value or a tombstone. Elements are ordered by creation HLC.
- This clarifies the scaffold note: edits to different elements never conflict, and a remove beats only an earlier write to the same element.
- Why: commutative, associative and idempotent, so fast-check can prove convergence. Rejected: CRDT text types. Field notes are not co-edited.

## P-3 Injected clock and skew bound

- Decision: HLC, seed, budget day and backoff all read time through an injected `Clock`. The server rejects an HLC wall more than 5 minutes ahead of its clock with 409 `clock_skew`.
- Why: tests never pin dates (CLAUDE.md), and one device with a fast clock would otherwise win every LWW contest.

## P-4 Plain SQL with pg, no ORM

- Decision: `pg` with numbered SQL migration files and a small runner.
- Why: four tables and a handful of queries. Row locks and `ON CONFLICT` read more clearly in SQL. Rejected: Drizzle, used in earlier projects, which adds a schema layer this service does not need.

## P-5 Deployed demo streams over HTTP NDJSON

- Decision: the extraction runner speaks one frame schema over two transports: `ws` (local, native, CI e2e) and `POST /api/extract/stream` with NDJSON (deployed demo, fixture-driven).
- Why: Vercel functions cannot hold WebSockets, and third-party realtime hosting is ruled out by PRIVACY. The UI labels which transport is active.

Updated 2026-12-24: every web build uses NDJSON, so CI e2e does too. The `ws` transport is for the native app and is covered by API tests.

## P-6 expo-sqlite on web with COOP and COEP headers

- Decision: use expo-sqlite (wasm) on web as well as native. The static server and `vercel.json` send `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`.
- Risk: if the T03 spike fails, T03 records a fallback ADR (web store over IndexedDB behind the same `SqlDb` subset) before merging.

## P-7 Extraction triggers at final-segment boundaries

- Decision: re-extract from the full cumulative transcript at each final segment and at `end`, then diff and emit changed fields. Partial (non-final) text only updates the live transcript.
- Why: the boundaries are deterministic, so replay keys (prompt version plus transcript prefix) hit in CI and in the demo. Rejected: patching the previous extraction incrementally, which drifts and is harder to evaluate.

## P-8 Speech is on-device only; fixtures elsewhere

- Decision: the `device` source uses expo-speech-recognition with on-device recognition required, on native only. The web build never uses the browser Web Speech API, because it sends audio to a cloud service.
- The demo, CI and web use timed transcript fixtures labelled "Transcript fixture". The device path is claimed as run only with simulator evidence.

## P-9 Test runners per package

- Decision: Vitest for shared, ai and api. jest-expo with Testing Library for apps/mobile. Store tests run on a `node:sqlite` adapter (Node >= 22.13) behind the `SqlDb` subset the store uses.
- Why: Vitest does not run React Native modules without heavy shimming. node:sqlite adds no dependency.

## P-10 No user auth; one synthetic tenant

- Decision: no login. Deployment Protection is the access control, and all data is synthetic. A per-install node id identifies a device for HLC ties only, never a user.
- Rejected: adding auth, which the PRD does not ask for and which would add a flow to every e2e test.

Superseded 2026-12-24 in part: the demo is public, so access control is public demo mode, read-only and replay-only ([ADR](public-demo.md)). There is still no login.

## P-11 Sync triggers: reconnect, foreground, after edit

- Decision: the outbox drains on reconnect, on app foreground (AppState) and after each edit, with capped exponential backoff.
- Deferred: an OS background task (expo-background-task). It cannot be verified without a device, and the demo does not need it.

## P-12 Offline dictation queues the transcript, not the fields

- Decision: an offline capture stores its transcript as a normal synced field and shows "Queued for extraction". On reconnect it is extracted and opened for review. Extracted fields apply only after the user accepts them.
- Why: extraction needs the server, and the user must review a filled form before it becomes a record.

Updated 2026-12-24: the queued transcript stays on the device. It becomes a synced field when the user accepts the capture ([ds-3, ds-5](offline-data-safety.md)).
