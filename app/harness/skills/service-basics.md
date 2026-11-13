---
id: service-basics
title: Service basics
use: Structure a small backend service so that it starts, fails and stops cleanly, and prove that it runs.
sources: The Twelve-Factor App (12factor.net); goldbergyoni/nodebestpractices (CC BY-SA)
---
- Layout: `routes` (HTTP only) → `services` (the rules of the application) → `data` (storage). Routes contain no rules; services know nothing of HTTP.
- Configuration comes from the environment, read and checked once at start. With a missing or invalid setting the service refuses to start and says which one.
- Storage: begin with SQLite (one file, no server) unless the job needs more. Schema changes are numbered migration files applied in order. Every column you filter or join on has an index. Changes that belong together run in one transaction.
- One place handles errors: expected ones become proper responses; unexpected ones are logged with context and answered with a plain 500.
- Logs are structured lines to stdout (time, level, message, request id). No debugging output left behind.
- Start fast, stop cleanly: on a stop signal finish the running requests, close the database, then exit.
- Nothing that must survive a restart is kept in memory; shared state lives in the store.
- Dependencies are declared with exact versions. The first lines of the README say how to install, start and test.
- Tests where mistakes are expensive: the rules in the services, and one normal case per endpoint. Run them before reporting.
- Prove that it runs: start the service, call each endpoint once (curl or a short script), and put the real output into the report.
