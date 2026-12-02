# 00 Scaffold decisions (2026-12-01)

- Fastify + ws instead of NestJS: one sync endpoint and one WebSocket; no capability gain from modules or decorators.
- Hybrid logical clock with per-field last-writer-wins instead of a CRDT: smaller, property-testable; field notes need no text co-editing.
- TypeScript pinned to ~6.0.3 (typescript-eslint support, as in the 2026-12-01 market scan); ESLint 10 in packages, eslint 9 via eslint-config-expo in the mobile app.
- Node: engines >=22.13 (Expo SDK 58 minimum); local Node is 22.23.
- Postgres 18 (postgres:18 in compose, matches Neon default).
- Expo template reduced to a minimal shell; the Precision Console app shell is Stage B's first UI task.
- Fonts: Geist and Geist Mono via @expo-google-fonts (next/font does not apply to Expo).
- Maestro: iOS simulators present, CLI not installed; flows will be committed, not claimed as run.
