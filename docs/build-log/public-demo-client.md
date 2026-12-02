# public-demo-client (PR 2 of 3)

- Web client reads `publicDemo` from `/health` at boot. When true it shows the banner "Public demo: read-only, recorded data" and swaps the sync transport: pulls continue, pushes are refused locally with a clear message, so no request reaches `POST /api/sync`.
- Local edits stay in the browser's own SQLite store and show as pending in the sync log. They never reach the server.
- Verified: mobile typecheck, lint, jest (103 tests) and web export build green locally. Expo native and Maestro are out of scope.
