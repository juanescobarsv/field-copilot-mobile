# Retro: field-copilot-mobile v1.0.0

Shipped 2026-12-02. Now a public repo with a public read-only demo (it shipped private with Deployment Protection on). Evidence: README "Built with agents", docs/decision-log.tsv, docs/metrics.md, docs/evals.md.

## What worked

- One PR per task, squash merged: 21 merged PRs.
- Reviewers ran the code and planted bugs. Each FAIL caught a real defect that a user would hit (README lists T15, T16, T10, T05, T08, T01a, T06).
- Per-task ADRs in docs/decisions and per-task build-log files in docs/build-log.
- Offline correctness is property-tested (fast-check), not only example-tested.
- The held-out eval split ran once, after the prompt was fixed on dev (docs/evals.md).

## What failed, with evidence

- **Worktree races on parallel agent starts.** Parallel agents started against shared worktree state. Reported in the retro brief; the PR and log for each race were not re-read in this retro.
- **Implementers pushed from a different worktree than the task branch.** Reported in the retro brief; not re-verified against git history in this retro.
- **Merge conflicts on docs/decision-log.tsv despite per-task files.** The TSV is still one shared, append-only file: 28 data rows from many tasks. Several timestamps are later than the release date (T15 2026-12-03, T16 and T18 2026-12-04, T19 2026-12-05 against a 2026-12-02 release), and the README says 27 rows. The file is not append-safe and its timestamps are not reliable.
- **Vacuous-test catches (13 FAIL verdicts across 10 of 21 PRs).**
  - T16 (PR 22): the Maestro id check was a prefix match, so `id: play-nonexistent` passed for 2 of 6 ids.
  - T01a (PR 4): CI used `rg`, which is not on the runner, so the calendar and secret scans passed without running.
  - T08 (PR 12): the parallel-reserve test passed against a planted non-atomic reserve until the pool was warmed.
  - T05 (PR 6): the race test could not fail.
- **CI prettier check missed locally.** A format failure reached CI. The local gate did not run prettier on the touched files before push (reported in the retro brief).
- **Flaky extract.test.ts timeout.** Reported in the retro brief. The failing run link and root cause are not recorded in the files read for this retro. Open in the project backlog.

## Not verified

- Maestro flows never ran (no CLI or simulator). The source test checks the committed flows only.
- Model numbers come from one run per configuration. Run-to-run spread is unmeasured.

## Factory changes proposed

Logged in the factory registry/ideas.md (not applied in this pass):

- Run prettier --write on every touched file before push.
- Per-task decision files plus a generated index for the TSV.
- Serial worktree creation by the orchestrator.
- Implementers verify the pushed SHA against the task branch before reporting.
- Resume rule: reuse a worktree only when its HEAD matches origin.
- Mutation check in the reviewer definitions before the first fix round.
