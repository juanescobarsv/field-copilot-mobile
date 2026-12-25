# verified-bugs

- Three bugs found by reading, each reproduced with a failing test first: a pull that skips a late commit (`sync.test.ts`, real Postgres), a device that stops pulling after the server database is recreated (`sync-client.test.ts`), and dropped sentences in a long dictation (`session.test.ts`).
- The public demo was not affected: it takes no pushes and only replays recordings.
- The Capture screen says in one sentence what the app does and links to the source and the portfolio.
- Not run: the native app, so the dictation fix is tested in the session only.
