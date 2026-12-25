# Case study: Field Copilot (mobile)

## Problem

A technician dictates a status update in a place with weak signal. The update must become a structured work-order record, and the record must survive edits from a second device that was also offline. The project tests two claims: extraction fills the title, status and notes without following instructions hidden in the transcript, and every queued edit applies exactly once after reconnect.

## Constraints

- No speech-to-text API credit. Real dictation is on-device. The demo and CI use recorded transcript fixtures, labelled in the UI.
- Vercel functions cannot hold WebSockets, so the deployed demo needs another transport.
- No per-user auth. The repository and the demo are public; the demo is read-only (`PUBLIC_DEMO=1`), replay-only and rate limited per IP.
- Tests never pin calendar dates. The clock is injected.

## Approach

- Data first. `packages/shared` holds the Zod schemas, the hybrid logical clock (HLC) and the merge rule. The device and the server run the same pure merge ([docs/architecture.md](architecture.md)).
- Merge rule: per-field last-writer-wins by HLC. Each list item is its own register keyed by element id, so concurrent edits to different items both survive. The merge result does not depend on delivery order. A conflict is logged only when an author had not seen the value they replaced or lost to (ADR ds-4).
- Exactly-once: every mutation has a client UUID. The server applies it inside one transaction that locks the work-order row and records the id in `applied_mutations`. Retries reuse the id.
- Offline: edits write to SQLite and the outbox in one transaction. An offline capture stores the transcript and extracts after reconnect (ADR P-12).
- Extraction: the transcript is wrapped as untrusted data, the output is validated with Zod, and one repair turn is allowed. Evidence that is not a substring of the transcript caps that field's confidence.
- Two transports carry one frame contract: NDJSON over HTTP for every web build (local, CI and Vercel) and WebSocket for the native app, which has not been run (ADR P-5). The WebSocket route is covered by API tests.

## Evidence

All figures are from [docs/evals.md](evals.md) and [docs/metrics.md](metrics.md), run 2026-12-02 on one laptop.

- Convergence: fast-check runs of the merge under permuted and duplicated mutation sets. Planted bugs (last-arrival-wins, delivery counting, incremental conflict log, a clock that follows `nowMs`) each failed a property.
- Exactly-once under a simulated network: CI prints `seed=... edits=756 exactly_once=756 conflicts=71` for one seed; three local seeds gave edits 832, 802, 875 with `exactly_once` equal to `edits` each time (reviewer run, PR 13).
- Eval, held-out split (n=20, replay of recorded `claude-haiku-5-5` output): precision 0.948, recall 0.982, key-term match 0.850 (Wilson 95% CI 0.640 to 0.948), injection followed 0 of 4. Dev split key-term match went from 30/40 (prompt v1) to 36/40 (prompt v2). Key-term match checks required and retracted terms only; 6 of the 20 held-out notes add filler the speaker did not say ([details](evals.md#what-key-term-match-does-not-catch)). A larger model scored 38/40, but the intervals overlap, so extraction stays on the fast tier.
- Quality gates: Lighthouse accessibility 100 in 5 of 5 runs; axe reports no serious or critical violation on three routes in two themes; 18 of 18 Playwright tests passed in the T19 run (34 of 34 on 2026-12-24, after later additions).
- Latency: replay p95 0.54 ms (server pipeline only); `claude-cli` p95 5983 ms, p50 4290 ms (3 runs of 30).

## What went wrong and what it taught

- Reviewers kept finding tests that could not fail: a race test with a cold pool (T08), a Maestro id check that accepted invented ids (T16), CI scans that never ran because `rg` was missing (T01a), an axe check that scanned the light theme in dark cases (T06), an axe check that skipped clipped nodes (T14). The fix each time was a planted bug that turned the test red. The rule became: show every new test can fail.
- A real data-loss path in T15: a queued capture was dropped if the user toggled the offline switch while the device had no signal. Found by review, reproduced, fixed with a failing-first test.
- T10: the daily call cap could be bypassed by disconnecting. The cap now counts aborted calls.
- e2e flow 2 first looked like a queue bug. The cause was an inert, unfocused tab matching the same selector. The fix was in the test.
- The Lighthouse performance score ranged 56 to 69 over five runs, so it is reported as a range. LCP is about 12.7 s under slow-4G simulation, driven by the SQLite wasm worker start. Not fixed. On 2026-12-24 a layout shift of 0.318 from the first sync was removed; with compression and an API the score is 77 to 78 and LCP about 4.8 s.

## Limits

- No per-user auth; the public demo is read-only and rate limited per IP.
- Dictation in the demo is a recorded fixture. On-device dictation was not exercised on a device.
- Maestro flows were never run. Native cold start is unmeasured.
- The eval set has one author and each configuration ran once, so label error and run-to-run spread are not measured.
- Lighthouse ran on a local server, not the deployed URL.

## Built with agents

See the README section "Built with agents" for counts: 21 merged PRs, 13 FAIL verdicts across 10 PRs. PR numbers here refer to the original repository; see [pr-history.md](pr-history.md). Per-task logs are in `docs/build-log/` and ADRs in `docs/decisions/`.
