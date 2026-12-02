# Build log: docs (T21)

- Branch docs/case-study from origin/main in its own worktree.
- Rewrote README from the factory template. Kept the quick start, deployment steps, security note and demo script from the old README.
- Every number comes from docs/metrics.md, docs/evals.md, docs/build-log/harden.md, docs/decision-log.tsv, or `gh pr list --state merged` and PR review comments (21 merged PRs, 13 FAIL verdicts across 10 PRs, counted by script on 2026-12-02).
- No demo GIF: `ffmpeg` and `gifski` are not installed and none was added. The README says so and uses the four screenshots in docs/screenshots.
- `docs/decisions.md` and `docs/build-log.md` are generated at release and do not exist yet. The README links the directories instead.
- docs/evals.md checked against the recorded run; it is current, no change.
- Not claimed: Maestro run, native cold start, auth or rate limit, a live speech-to-text run, a `pnpm demo` command (none exists).
