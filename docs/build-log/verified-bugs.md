# verified-bugs

- Two bugs found by reading, each reproduced with a failing test first: a pull that skips a late commit (`sync.test.ts`, real Postgres) and dropped sentences in a long dictation (`session.test.ts`).
- Not fixed: a device stops pulling after the server database is replaced. A first version read everything again from 0. The review showed that this discards accepted edits, so it was removed; `two-devices.test.ts` now covers both cases (vb-2).
- The public demo was not affected: it takes no pushes and only replays recordings.
- The Capture screen says in one sentence what the app does and links to the source and the portfolio.
- Not run: the native app, so the dictation fix is tested in the session only.
