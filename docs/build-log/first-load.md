# first-load

- Finding: mobile Lighthouse 57 on the public demo, with a layout shift of 0.318 (0.141 on desktop). Reproduced on a local build.
- Shift: on the Capture screen the first sync replaced "No records yet" with 12 rows. The loading rows and the record list now share a fixed height of 5.5 rows, and the list scrolls inside it. Offline, where no sync is coming, the message stays.
- Load: zod's index of more than 60 error-language files is left out of the bundle (296 KB raw, 40 KB gzip). `/health` is now asked while the database opens, not after it.
- Tests: `e2e/tests/first-load.spec.ts` (failed on the old build, passes on the new one), two Capture tests and one Metro config test.
- Not fixed: LCP and blocking time. The app renders nothing real before SQLite is open, and `expo-router` with `react-native-web` is most of the entry script. Numbers in `docs/metrics.md`.
- Not checked: the nested record list on an iOS or Android device.
