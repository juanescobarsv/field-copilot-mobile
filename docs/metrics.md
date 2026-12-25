# Metrics

Date of all runs: 2026-12-02 (UTC), except bundle size, re-measured 2026-12-24. Machine: Apple M4 Pro, 12 cores, darwin 27.2.0, node v22.23.4, chromium 159.0.8154.6. Everything ran on this one laptop with other processes active, against a local Postgres 18 container (port 5543). Reproduce with `pnpm --filter @field/metrics latency --provider <replay|claude-cli>` and `pnpm --filter @field/metrics app`, both with `DATABASE_URL` set to a migrated database.

## Extraction latency (end frame sent to done frame received)

Two fixtures (condenser-fan, backflow-preventer) alternate. 3 runs of 30 sessions per provider. Failed sessions: 0 for both. The script exits non-zero on any `error` frame or replay miss.

| Provider   | n      | p50 (ms) | p95 (ms) | p50 spread across runs (ms) | p95 spread across runs (ms) |
| ---------- | ------ | -------- | -------- | --------------------------- | --------------------------- |
| replay     | 3 x 30 | 0.21     | 0.54     | 0.21 to 0.27                | 0.23 to 0.89                |
| claude-cli | 3 x 30 | 4290     | 5983     | 4251 to 4677                | 5935 to 6066                |

- replay: in-process fixture playback plus a loopback websocket. It measures the server pipeline only, not a model. The p95 spread is wide in relative terms because one run had a single slow outlier; the absolute values are under 1 ms.
- claude-cli: dominated by the model call through the local `claude` CLI (process spawn and generation). Network and account load vary by time of day, so treat it as one sample from one afternoon. The `api` adapter is not wired to the server and was not measured.

## Bundle size

Single export each, so no spread (the output is deterministic for a given source tree). Counts `.js` and `.hbc` files; gzip level 9.

| Export                             | JS files | Raw         | Gzip        | All exported files, raw |
| ---------------------------------- | -------- | ----------- | ----------- | ----------------------- |
| web (`expo export --platform web`) | 13       | 1,771,447 B | 465,353 B   | 6,237,524 B             |
| `expo export --platform ios`       | 1        | 3,255,593 B | 1,421,323 B | 6,831,894 B             |

The web figure was 501,532 B gzip earlier on 2026-12-24, before the zod language files were left out (`metro.config.js`), and 461,047 B right after that. The offline data safety changes and the route background fix came later.

Limit: the web figure is the sum of all chunks, not the first-load set. Static assets (fonts, images) are in the last column only. The iOS bundle is what Metro emits, not an installed app size.

## Web cold start

Playwright, Chromium, fresh browser context per run (empty cache), n=10, one run of 10, served by a local static server on loopback. No network throttling or CPU throttling.

| Measure                                               | min (ms) | p50 (ms) | max (ms) |
| ----------------------------------------------------- | -------- | -------- | -------- |
| `domContentLoadedEventEnd`                            | 74.8     | 79.7     | 94.2     |
| first tab visible (`performance.now()` at that point) | 213.0    | 222.2    | 241.5    |

Limit: loopback and a fast CPU hide real network and device cost; these are a floor, not a user-facing estimate.

## Lighthouse (web export)

Lighthouse 13.6.0, headless Chrome for Testing 159 (Playwright build), `/` only, default mobile emulation with simulated slow 4G and 4x CPU slowdown, n=5 sequential runs, 2026-12-02, Apple M4 Pro, macOS 27.2.1. Served by a local static server on loopback that sends the same COOP, COEP, nosniff and frame-ancestors headers as `vercel.json`. No API behind it, so the capture screen's own `/api` calls return 404 (the `errors-in-console` finding).

| Measure                  | Runs (n=5)                        | min to max        |
| ------------------------ | --------------------------------- | ----------------- |
| Performance score        | 56, 69, 69, 57, 68                | 56 to 69          |
| Accessibility score      | 100 in all 5                      | 100               |
| Best practices score     | 96 in all 5                       | 96                |
| SEO score                | 100 in all 5                      | 100               |
| First Contentful Paint   | 6305, 764, 758, 6305, 760         | 758 to 6305 ms    |
| Largest Contentful Paint | 12767, 12739, 12732, 12740, 12739 | 12732 to 12767 ms |
| Total Blocking Time      | 196, 245, 236, 183, 253           | 183 to 253 ms     |
| Cumulative Layout Shift  | 0 in all 5                        | 0                 |

Reading: LCP is a text node on the capture screen that appears only after the SQLite wasm worker starts. The page transfers about 2.7 MB (entry JS 1.1 MB, common JS 0.6 MB, wasm 0.6 MB, three fonts 0.3 MB) before that. Under slow-4G simulation that dominates. FCP is bimodal (two runs at 6.3 s) and the cause is unresolved. The 5-run spread in score (13 points) exceeds any change a small edit would make, so treat the score as a range. Not measured: a real device, a deployed URL, and routes other than `/`. A first set of runs without COOP and COEP showed the app stuck on "SharedArrayBuffer is not defined"; those runs were discarded.

The accessibility score went from 96 to 100 after the capture, records and sync log screens got a `main` landmark (Lighthouse `landmark-one-main`).

### After the first-load fixes (2026-12-24)

Lighthouse 13.9.1, `/` only, n=5 per build and form factor, old and new build alternating, on a busy laptop. Local server with Brotli, the `vercel.json` headers, a public-demo API with the 12 sample records, and 80 ms added to every response. These figures do not compare with the table above, which had no compression, no API and so no record list.

| Measure (median, min to max)  | Mobile, before      | Mobile, after       | Desktop, before     | Desktop, after      |
| ----------------------------- | ------------------- | ------------------- | ------------------- | ------------------- |
| Performance score             | 59 (57 to 62)       | 77 (77 to 78)       | 91 (91 to 92)       | 96 in all 5         |
| Cumulative Layout Shift       | 0.318 in all 5      | 0 in all 5          | 0.141 in all 5      | 0 in all 5          |
| Largest Contentful Paint (ms) | 4833 (4801 to 4865) | 4835 (4661 to 4844) | 1269 (1267 to 1271) | 1345 (1341 to 1358) |
| Total Blocking Time (ms)      | 283 (222 to 329)    | 276 (256 to 282)    | 6 (1 to 9)          | 4 (0 to 11)         |
| First Contentful Paint (ms)   | 720 (697 to 2269)   | 701 (699 to 711)    | 666 (248 to 671)    | 247 (246 to 248)    |
| Transfer                      | 896 KB              | 858 KB              | 896 KB              | 858 KB              |

Reading: the gain is the layout shift. The first sync used to replace a two-line message with 12 rows. LCP and blocking time did not improve: the first real text still waits for the entry script and the SQLite wasm file (321 KB compressed). FCP is bimodal because Lighthouse counts scripts that finish before the first paint; without the added 80 ms the new build showed the slow value in 3 of 5 runs and the old build in none. Not measured: the deployed URL with this change.

## Native cold start

Unmeasured. No iOS or Android simulator run was done for this task.

## Accessibility (axe)

`@axe-core/playwright`, one scan per route and color scheme, after the first tab is visible plus 500 ms.

| Routes                       | Schemes     | Violations                                                                                |
| ---------------------------- | ----------- | ----------------------------------------------------------------------------------------- |
| `/`, `/records`, `/sync-log` | light, dark | 1 each (6 scans): moderate `region` (content outside a landmark). No serious or critical. |

Limit: axe checks the rendered DOM state at that moment only. It does not cover the capture review state or offline banners, and it cannot find all issues.
