---
id: service-basics
title: Service basics
use: A small backend that starts, fails and stops cleanly, proven by a run
sources: The Twelve-Factor App (12factor.net); goldbergyoni/nodebestpractices (CC BY-SA)
---
- Layout: `routes` (HTTP only) → `services` (the rules) → `data` (storage). No rules in routes; services know nothing of HTTP.
- Configuration from the environment, read and checked once at start; a missing or invalid setting stops the service and names it.
- SQLite (one file, no server) unless the job needs more. Schema changes as numbered migration files applied in order. Index every column you filter or join on. Changes that belong together run in one transaction.
- One place handles errors: expected ones become proper responses, unexpected ones are logged with context and answered with a plain 500.
- Structured log lines to stdout (time, level, message, request id); no debugging output left behind.
- Start fast, stop cleanly: on a stop signal finish the running requests, close the database, exit.
- Nothing that must survive a restart lives in memory; shared state is in the store.
- Exact dependency versions. The README's first lines say how to install, start and test.
- Tests where mistakes are expensive: the service rules, and one normal case per endpoint. Run them before reporting.
- Prove it runs: start it, call each endpoint once (curl or a short script), put the real output into the report.
