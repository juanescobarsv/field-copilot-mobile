# storage-lock

- Finding: on the web demo, "Local storage unavailable" replaced the app in a second tab and after some full navigations. Reproduced on a local production build.
- Navigation: with the back/forward cache on (Playwright turns it off by default), the page being left can still hold the SQLite files when the next page opens them. The lock clears within the retry window, so opening now retries for about 1.9 s.
- Second tab: the lock is permanent while the first tab is open. The app now says "Already open in another tab" and offers Retry.
- Tests: `open-retry.test.tsx` and `e2e/tests/storage-lock.spec.ts`. Both e2e tests failed 3 of 3 times on the old build and passed 5 of 5 on the new one. The spec uses the full Chromium build, because the headless shell did not show the navigation failure.
- Not checked: Safari and Firefox. The retry covers any open error there, but a second tab may show the generic message, also with Retry.
