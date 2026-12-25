# live-cap-flake

- Finding: "a live provider passes the budget guard and one connection is capped" hit its 20 s timeout in CI on a docs-only change.
- Cause: the test sent 21 finals on 80 ms timers and expected 21 provider attempts. A session merges finals that wait behind a running extraction (decision t10-1), so a pause longer than the gap left at most 20 attempts. The cap was never reached, no error frame came, and the test waited forever. One 250 ms pause of the event loop reproduced it 3 of 3 times, and CPU load 2 of 8 times.
- Product code is unchanged: merging makes fewer paid calls and the cap still holds.
- Fix: the test sends the next final only after the previous one was answered. It also sends `end`, so a missing cap now fails on an assertion and not on a timeout. The websocket and NDJSON comparison test used the same timers and got the same fix.
