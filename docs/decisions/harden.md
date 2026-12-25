# Harden decisions

## harden-1 Guard, headers and no rate limiter

The handler throws on Vercel (`VERCEL` set) unless `DEMO_MODE=true`. `vercel.json` adds `X-Content-Type-Options: nosniff` and `Content-Security-Policy: frame-ancestors 'none'` next to COOP and COEP. A per-IP rate limiter needs a new dependency and shared state across function instances, so it is not trivially safe. The missing auth and rate limit on `/api/sync` and `/api/extract/stream` are documented in the README and left to Deployment Protection. The budget guard already wraps the provider in `extract.ts`, so it covers live providers with no new infra.

Superseded 2026-12-24: the handler now requires `PUBLIC_DEMO=1` on Vercel, `DEMO_MODE=true` alone does not pass, and public demo mode has an in-memory rate limit per instance ([ADR](public-demo.md)). Outside that mode both routes still have no auth and no rate limit.
