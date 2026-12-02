---
slug: field-copilot-mobile
title: Field Copilot (mobile)
repo_layout: monorepo
target_roles: [Senior Full-Stack Engineer, Product Engineer] # internal only; NEVER name roles in the README or docs
showcases:
  [
    react-native,
    expo,
    realtime-streaming,
    offline-first,
    sync-conflict-resolution,
    structured-outputs,
    mobile-e2e,
  ]
status: ready
---

## One-liner

An offline-capable Expo (React Native) app for field technicians that turns messy voice updates into structured work-order records, streaming transcripts to a NestJS backend that fills a typed form in real time, queueing everything locally when offline and syncing with deterministic conflict resolution on reconnect.

## Problem

Field workers dictate notes between tasks, often with no signal; the records that matter (parts used, status, follow-ups) end up retyped later or lost. The app captures speech once, structures it, and never loses it.

## Users & primary flows (3 max; each becomes an e2e test)

1. Dictate a messy update; the transcript streams over WebSocket and the work-order form fills field by field with visible confidence and an editable review step.
2. Toggle airplane mode, keep dictating and editing; changes persist in local SQLite with an outbox; on reconnect they sync, and a conflict (the same field edited on a second device) resolves deterministically with a visible conflict log.
3. Review the day's records, search them, and see sync status per record.

## Scope (must) / Nice-to-have / Non-goals

Simplicity and reuse: one Expo app and one small backend, reuse the provider abstraction, eval runner, budget guard and design tokens from earlier projects (docs/reuse-map.md).
Must: Expo (latest stable SDK) with Expo Router, TypeScript strict, Zustand plus expo-sqlite for offline persistence, an outbox with client-generated idempotent mutation IDs, deterministic field-level conflict resolution (documented rule, for example hybrid logical clock with per-field last-writer-wins and server-side merge for list fields) with property-based tests, a small Node backend with a WebSocket endpoint and Postgres (Fastify plus the ws library; use NestJS only if an ADR justifies it over this simpler option), structured outputs validated with Zod through a provider interface (`AI_PROVIDER` = replay | claude-cli | api), accessible UI in the Precision Console tokens adapted to mobile, a web build of the app (Expo web export) served inside the protected deployment so the app can be tapped through in a browser, unit and component tests, Playwright e2e against the Expo web build, and Maestro flows for native.
Honesty rules: no speech-to-text API credit exists. Real dictation uses on-device speech recognition on a device or simulator where available; the demo and CI use recorded transcript fixtures, labelled as such. Maestro flows are executed only if a simulator or emulator is available on this machine (check, do not install large SDKs silently); otherwise they are committed and documented but never claimed as run. No Expo Snack, Appetize, EAS cloud build or any third-party hosting (privacy); EAS config may be committed but not executed.
Nice-to-have: photo attachments. Non-goals: real ERP or CRM integration (a local fake export sink), push notifications.

## AI behavior

Streaming extraction from partial transcripts into a Zod-validated schema with repair turns; untrusted transcript text; live use via claude-cli locally, replay in the deployed demo; evals on a labelled transcript set (field-level precision, recall, exact-match) with a held-out split and confidence intervals.

## Success metrics (real runs only)

Time from end of speech to filled form (p50, p95, replay and claude-cli separately); field-level extraction scores; offline correctness: 100 percent of queued edits applied exactly once after reconnect across a randomized conflict test suite; cold start and bundle size; accessibility checks.

## Demo script (60 s)

Dictate, watch the form fill, toggle airplane mode, edit offline, reconnect, see the sync and one resolved conflict.

## Constraints

Private repo, protected deployment, subscription only, synthetic data, no external services.

## Interview talking points

Offline-first architecture and the conflict rule chosen over CRDTs (and why); streaming extraction from partial input; testing mobile without a device farm.

## Architecture decisions (scaffold, 2026-12-01)

- Layout: pnpm + Turborepo monorepo: `apps/mobile` (Expo Router, also exported as web), `apps/api` (Fastify + ws + Postgres), `packages/shared` (Zod schemas, HLC, merge rules). `packages/ai` is added in Stage B by copying the provider abstraction from churn-radar.
- Backend: Fastify + ws, not NestJS (one sync endpoint and one WebSocket; no ADR needed).
- Conflict rule: hybrid logical clock with per-field last-writer-wins; list fields merge by element id (add wins over concurrent remove of a different element). No CRDT.
- Maestro: iOS simulators exist on this machine (Xcode runtimes), Maestro CLI is not installed; flows are committed, run only if the CLI is installed later.
- Market evidence: registry/market/2026-12-01-field-copilot-mobile.md (job claims UNVERIFIED).
