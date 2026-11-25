---
id: resilience-observability
title: Backend resilience and observability
use: Add structured logging, request tracing, timeouts, retries, idempotency, health probes, and clean shutdown to services
sources: Jeffallan/claude-skills sre-engineer & monitoring-expert (MIT); magnus919/agent-skills agent-production-operations (MIT)
---
Design backend services so failures surface clearly in seconds, partial outages stay bounded, and restarts lose no state.

- **Propagate correlation IDs:** Generate or forward `X-Request-Id` on entry, attach it with route, status, and duration_ms to every structured JSON log line, and return it on error responses for debugging.
- **Bound every network and queue boundary:** Put explicit connect/request timeouts on outbound HTTP/DB calls, cap retry counts (max 2–3 with exponential backoff + jitter on idempotent reads only), and enforce body-size and concurrency limits.
- **Idempotent mutations and state machines:** Support `Idempotency-Key` or atomic conditional updates on creates/payments/webhooks so client retries cannot double-charge or corrupt records.
- **Honest health vs. readiness endpoints:** Keep `/healthz` fast for process liveness and `/readyz` executing a real lightweight store query (`SELECT 1`); return `503` with reason when dependencies are unavailable.
- **Clean centralized error boundaries:** Catch unhandled rejections cleanly, map domain errors to explicit HTTP statuses without leaking stack traces or DB internals to clients, and degrade non-critical features gracefully.
- **Graceful shutdown:** On `SIGTERM`/`SIGINT`, stop accepting new connections, drain active requests up to a hard deadline, flush logs/DB connections, and exit zero.
