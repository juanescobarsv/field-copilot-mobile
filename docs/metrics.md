# Metrics

Date of all runs: 2026-12-02 (UTC). Machine: Apple M4 Pro, 12 cores, darwin 27.2.0, node v22.23.4, chromium 159.0.8154.6. Everything ran on this one laptop with other processes active, against a local Postgres 18 container (port 5543). Reproduce with `pnpm --filter @field/metrics latency --provider <replay|claude-cli>` and `pnpm --filter @field/metrics app`, both with `DATABASE_URL` set to a migrated database.

## Extraction latency (end frame sent to done frame received)

Two fixtures (condenser-fan, backflow-preventer) alternate. 3 runs of 30 sessions per provider. Failed sessions: 0 for both. The script exits non-zero on any `error` frame or replay miss.

| Provider   | n      | p50 (ms) | p95 (ms) | p50 spread across runs (ms) | p95 spread across runs (ms) |
| ---------- | ------ | -------- | -------- | --------------------------- | --------------------------- |
| replay     | 3 x 30 | 0.21     | 0.54     | 0.21 to 0.27                | 0.23 to 0.89                |
| claude-cli | 3 x 30 | 4290     | 5983     | 4251 to 4677                | 5935 to 6066                |

- replay: in-process fixture playback plus a loopback websocket. It measures the server pipeline only, not a model. The p95 spread is wide in relative terms because one run had a single slow outlier; the absolute values are under 1 ms.
- claude-cli: dominated by the model call through the local `claude` CLI (process spawn and generation). Network and account load vary by time of day, so treat it as one sample from one afternoon. The `api` provider was not measured.

## Bundle size

Single export each, so no spread (the output is deterministic for a given source tree). Counts `.js` and `.hbc` files; gzip level 9.

| Export                             | JS files | Raw         | Gzip        | All exported files, raw |
| ---------------------------------- | -------- | ----------- | ----------- | ----------------------- |
| web (`expo export --platform web`) | 13       | 2,026,649 B | 492,543 B   | 6,422,314 B             |
| `expo export --platform ios`       | 1        | 3,424,529 B | 1,457,852 B | 6,957,359 B             |

Limit: the web figure is the sum of all chunks, not the first-load set. Static assets (fonts, images) are in the last column only. The iOS bundle is what Metro emits, not an installed app size.

## Web cold start

Playwright, Chromium, fresh browser context per run (empty cache), n=10, one run of 10, served by a local static server on loopback. No network throttling or CPU throttling.

| Measure                                               | min (ms) | p50 (ms) | max (ms) |
| ----------------------------------------------------- | -------- | -------- | -------- |
| `domContentLoadedEventEnd`                            | 74.8     | 79.7     | 94.2     |
| first tab visible (`performance.now()` at that point) | 213.0    | 222.2    | 241.5    |

Limit: loopback and a fast CPU hide real network and device cost; these are a floor, not a user-facing estimate.

## Native cold start

Unmeasured. No iOS or Android simulator run was done for this task.

## Accessibility (axe)

`@axe-core/playwright`, one scan per route and color scheme, after the first tab is visible plus 500 ms.

| Routes                       | Schemes     | Violations                                                                                |
| ---------------------------- | ----------- | ----------------------------------------------------------------------------------------- |
| `/`, `/records`, `/sync-log` | light, dark | 1 each (6 scans): moderate `region` (content outside a landmark). No serious or critical. |

Limit: axe checks the rendered DOM state at that moment only. It does not cover the capture review state or offline banners, and it cannot find all issues.
