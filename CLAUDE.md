# Project rules (copied from the portfolio factory)

Follow the factory rules: TypeScript strict, pnpm, Zod at boundaries, tests with every change, conventional commits, one PR per task (squash).
PRIVACY: this repo is PRIVATE and must stay private. Never run `gh repo edit --visibility public`, never publish anything externally. The Vercel project keeps Deployment Protection ON for all deployments. Never commit secrets; use `.env` (gitignored) and `.env.example`. Build secret-shaped test strings at runtime; a committed literal makes GitGuardian flag the PR.
Definition of done: typecheck, lint, tests, build, e2e on touched flows, evals not regressed, reviewers approved, docs updated, build-log entry.
Log every phase in docs/build-log/<task>.md (one file per task); record decisions in docs/decisions/<task>.md (ADR, 3-6 lines). A generated index (docs/build-log.md, docs/decisions.md) is built from them at release.

## Operating protocol (always on)

@docs/operating-protocol.md
Token efficiency: keep reports short (at most 15 lines), delegate heavy reading to subagents, test the affected scope per task and the full suite once per wave, do not re-plan on resume (rebuild state from the branch ledger and docs/decision-log.tsv).

## Lessons from teamboard-saas (retro)

- GitHub squash merges ignore `merge=union`, so append-only shared logs conflict on nearly every PR (mcp-gateway, agent-orchestrator). Use one docs file per task and reserve ADR numbers per task.
- Each agent uses its own unique scratch directory for local Postgres and temp files, and never deletes a path it did not create.
- When one GitHub account authors and reviews PRs, formal approval is impossible: reviewers post `gh pr review --comment` with a PASS or FAIL verdict, and the orchestrator merges on green CI plus that verdict.
- Every agent prompt carries a turn budget and a report deadline (for example: report by turn 30 of 40); push WIP before it.
- Never rewrite history on a shared branch. Scan commits for secret-shaped literals before the first push.
- Implementers push WIP and send a report before their turn limit.
- Reviewers must show every new test can fail (no `every()` on possibly-empty lists, no absence-only checks without a matching presence check).
- Tenant-filter regression tests run as the owner role so RLS cannot mask a missing `organization_id` filter.
- Never bypass a red check; fix or stabilise the gate and record an ADR.

## Project specifics (field-copilot-mobile)

- Layout: `apps/mobile` (Expo SDK 58, Expo Router; web export to `apps/mobile/dist`), `apps/api` (Fastify + ws), `packages/shared` (Zod schemas, hybrid logical clock, merge rules). PRD: docs/prd.md. Design: docs/design.md, tokens in apps/mobile/src/tokens.css.
- Honesty: no speech-to-text API credit. Real dictation is on-device; demo and CI use recorded transcript fixtures, labelled. Maestro flows run only if the CLI and a simulator exist; otherwise committed and documented, never claimed as run. No EAS builds, Snack, Appetize or third-party hosting.
- Offline correctness is a property-tested claim (fast-check): every queued edit applies exactly once after reconnect.
- Tests never pin calendar dates; inject the clock.
