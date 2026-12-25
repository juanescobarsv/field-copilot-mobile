# route-loading

- Finding: in dark mode, the first open of a record or the Capture tab showed a blank, almost white screen. Reproduced on a local build by holding the route's script.
- Cause: on the web each route is a separate script, and Expo Router renders nothing while one loads. What shows is the navigator's background. The app never passed its palette to the navigator, so that was the default light grey (`rgb(242, 242, 242)`) in both themes.
- Fix: the root layout gives the navigator the app's palette. The routes stay split, so the first load gets no extra request; the scripts grow by about 1.2 KB raw.
- Tests: `e2e/tests/route-loading.spec.ts`, record and Capture tab in both themes, failed before the fix.
- Not changed: the area stays empty while the script loads. In this mode Expo Router ignores a custom loading component.
