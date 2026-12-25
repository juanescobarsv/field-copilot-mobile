# Architecture

One Expo app (native and web export), one Fastify service, one Postgres. Shared Zod schemas and the merge rule live in `packages/shared`; the provider abstraction, extraction and evals live in `packages/ai`. Plan ADRs: `docs/decisions/00-plan.md` (cited as P-n).

## Components

```mermaid
flowchart LR
  subgraph Device["apps/mobile (Expo Router; iOS, Android, web export)"]
    TS["TranscriptSource<br/>fixture (labelled) | device (on-device STT)"]
    UI["Screens: Capture/Review, Records, Sync log"]
    ST["Zustand store"]
    DB[("expo-sqlite<br/>work_orders, outbox,<br/>conflict_log, meta")]
    SY["Sync client<br/>drain outbox, pull, backoff"]
    EX["Extraction client<br/>ws | http-ndjson"]
    TS --> EX
    UI <--> ST <--> DB
    ST --> SY
    EX --> UI
  end
  subgraph API["apps/api (Fastify)"]
    WS["/ws/extract (ws)"]
    NS["POST /api/extract/stream (NDJSON)"]
    SR["Extraction session runner"]
    SU["POST /api/sync, GET /api/sync, GET /api/conflicts"]
    BG["Budget guard"]
  end
  subgraph AI["packages/ai"]
    PR["LlmProvider: replay | claude-cli | api"]
    XT["extractFields: untrusted wrap, Zod, 1 repair turn"]
    EV["eval runner: dev / held-out, CI"]
  end
  subgraph SH["packages/shared"]
    Z["Zod: WorkOrder, Mutation, frames"]
    H["HLC + merge (LWW per field, list by element id)"]
  end
  PG[("Postgres 18 (local compose, Neon deployed)<br/>work_orders, applied_mutations,<br/>conflict_log, daily_budget")]
  EX <-->|frames| WS
  EX <-->|frames| NS
  WS --> SR
  NS --> SR
  SR --> XT --> PR
  SR --> BG --> PG
  SY <-->|mutations, acks, state| SU --> PG
  SU --> H
  ST --> H
```

## Data shape (owners and shared state)

- `WorkOrder` (shared Zod): `id`, scalar fields `title`, `status` (open, in_progress, blocked, done), `site`, `asset`, `notes`, `transcript`; list fields `partsUsed[] {id, name, qty}` and `followUps[] {id, text}`. Each field carries its own HLC; each list element is an LWW register keyed by element id (present value or tombstone).
- `Hlc` = `{wall, counter, node}`; total order by wall, counter, node. `node` is a per-install id stored in `meta`. Every component reads time through an injected `Clock`.
- `Mutation` = `{mutationId (client UUID), workOrderId, field, op: set | upsertItem | removeItem, itemId?, value?, hlc, seen?}`. The device owns its outbox rows until the server acks them. The server owns the canonical record and the conflict log.
- Concurrent actors: devices share only the server record. Device writes never touch shared state directly; they reach it as mutations applied inside one Postgres transaction that locks the work-order row (`SELECT ... FOR UPDATE`). Duplicate delivery is absorbed by `applied_mutations (mutation_id PRIMARY KEY)`.

## Flows

1. Dictate. A `TranscriptSource` emits timed segments (partial or final). The extraction client sends `start`, `partial`, `final`, `end` frames. The server runs `extractFields` on the cumulative transcript at each final-segment boundary and at `end`, diffs against the last emitted values, and streams `field {name, value, confidence, evidence}` frames, then `done {latencyMs, calls, repairs}`. The review step shows confidence and evidence; fields the user edits are locked against later frames. Accept writes one mutation per changed field, adds new notes below the current ones and saves the transcript. Discard drops the capture.
2. Offline. Every edit goes to SQLite and the outbox in one transaction. Every capture is stored before extraction starts and leaves the queue only on Accept or Discard; offline ones wait as "Queued for extraction", and a failed extraction stops the queue until Retry or the next reconnect. On reconnect the sync client drains the outbox in order (same mutation ids on retry), pulls changed records since its cursor, and merges them with the same pure function the server uses. An edit the server refuses as invalid is set aside on the device ("Not synced") so the rest of the queue still goes out; editing the field again replaces it. A push the server refuses because the device clock is ahead is stamped again from the server time in the answer. Pulls run even when the push fails. Each pull also returns the conflicts on those records that involve this device; they show in the Sync log screen.
3. Records. All records from SQLite, searched in memory over title, site, asset and notes, each with a sync status pill (synced, pending n, conflict, not synced). Deep link `/records/<id>`.

## Merge rule

Scalar field: the higher HLC wins (last writer wins). List field: each element id is its own register, so concurrent edits to different elements both survive and a remove only beats an earlier write to the same element. The merge is commutative, associative and idempotent. fast-check proves convergence under any permutation and duplication of a mutation set (P-2). Pulled writes advance the device clock, so an edit always orders after every write its author could see. A conflict is recorded when an incoming write loses to a write from another node, or replaces one its author had not seen (`mutation.seen`).

## Provider and budget

`AI_PROVIDER` (Zod-validated env) selects `replay` (recorded responses keyed by prompt version and transcript prefix), `claude-cli` (local subscription) or `api` (contract-tested only; the server passes it no key, so it cannot run). The budget guard reserves a daily call slot in Postgres before every live call the server makes, per bucket (`extract`, `judge`), and refuses with a typed error. Replay never touches the budget, and live eval runs do not pass it. The transcript is untrusted: it is wrapped in delimiters, never concatenated into instructions, and any `evidence` that is not a substring of the transcript caps that field's confidence.

## Deployment (P-5, P-6)

Vercel project, public read-only demo (`PUBLIC_DEMO=1`). Static Expo web export plus one Node function that wraps the Fastify app (HTTP routes only). Vercel functions cannot hold WebSockets, so the deployed demo streams the same frames as NDJSON over one HTTP response, driven by a recorded transcript fixture. `AI_PROVIDER=replay`, Neon Postgres. COOP and COEP headers are set so expo-sqlite (wasm) runs on web. Every web build uses NDJSON, locally and in CI too. Only the native app uses the WebSocket.

## Observability

Fastify pino logs in JSON with a request id; extraction sessions log `extract.done` with provider, calls, repairs and latency. `GET /health` reports database reachability. The client keeps a sync event list that the Sync log screen renders.

## Testing

| Layer                            | Tool                                                 | Where               |
| -------------------------------- | ---------------------------------------------------- | ------------------- |
| HLC, merge, schemas              | Vitest + fast-check                                  | packages/shared     |
| Providers, extraction, evals     | Vitest (fake and replay)                             | packages/ai         |
| Routes, sync, budget, ws         | Vitest + real Postgres                               | apps/api            |
| Store, outbox, components        | jest-expo + Testing Library; node:sqlite adapter     | apps/mobile         |
| Flows 1 to 3, axe light and dark | Playwright on web export                             | e2e/                |
| Native flows                     | Maestro YAML (committed; run only if the CLI exists) | apps/mobile/maestro |
