---
id: database-engineering
title: Database and query engineering
use: Design clean relational schemas, safe migrations, indexes, transactions, and N+1-free queries for SQLite and SQL stores
sources: Jeffallan/claude-skills database-optimizer & sql-pro (MIT); affaan-m/everything-claude-code backend-patterns (MIT)
---
Keep stored data consistent, fast, and safely evolvable without lock contention or slow table scans.

- **Enforce integrity in the schema:** Define primary keys, `NOT NULL`, `UNIQUE`, `CHECK` constraints, and `FOREIGN KEY ... ON DELETE ...` directly in migrations (`PRAGMA foreign_keys = ON` per connection in SQLite).
- **Idempotent numbered migrations:** Store schema evolution in sequential files (`001_init.sql`, `002_...`) tracked inside a `_migrations` table; wrap DDL + backfill in transactions and never rewrite already-applied migrations.
- **SQLite concurrency hygiene:** On startup set `journal_mode = WAL`, `synchronous = NORMAL`, and `busy_timeout = 5000`; keep write transactions short and never interleave HTTP calls inside an open transaction.
- **Composite indexes matching queries:** Index foreign keys plus frequent filter/sort pairs in equality-first, range/sort-second column order; avoid blind indexing on low-cardinality flags.
- **Prevent N+1 and unbounded scans:** Replace loop-per-row queries with `JOIN` or batched `WHERE id IN (...)` fetches; require keyset or capped `LIMIT/OFFSET` pagination and verify query plans with `EXPLAIN QUERY PLAN` / `EXPLAIN ANALYZE`.
- **Strict parameterization:** Bind every parameter with prepared statements (`?` / `$1`); never concatenate user input into SQL identifiers or literals without an explicit allowlist.
