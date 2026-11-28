---
id: usage-cost-tracking
title: LLM Usage & Cost Tracking
use: Use when implementing or auditing LLM token accounting, pricing tables, cost calculation, billing windows, or usage dashboards.
tags: usage, cost, tokens, pricing, telemetry, billing, analytics
triggers: token usage, cost tracking, ccusage, pricing table, cache tokens, billing window, reasoning tokens
sources: ccusage/ccusage ccusage-core (MIT)
---
Accurate LLM usage tracking requires strict separation of token buckets, per-request pricing tiers, and timezone-correct reporting windows.

Token & Cost Accounting
- Account for every token bucket explicitly: `input_tokens`, `output_tokens`, `cache_creation_tokens`, `cache_read_tokens`, and out-of-band `reasoning_tokens` (add reasoning tokens into billable output with saturating arithmetic).
- Distinguish `Request` vs `Aggregate` granularity: long-context pricing tiers apply per individual request only, never guessed on pre-aggregated totals.
- Support explicit cost modes: `Display` (stored provider cost), `Auto` (stored cost if present, else compute from rates), and `Calculate` (always compute from pricing table).
- Apply speed/tier multipliers (`fast`, `flex`, `ultrafast`) and timestamp-aware rate resolution (`resolve_at`) so historical usage stays accurate after price changes.
- Surface `missing_pricing` and `estimated` flags explicitly; never silently report `$0.00` for an unrecognized model with nonzero tokens.

Model Normalization & Windows
- Resolve dated/provider-prefixed model names through a canonical alias map before rate lookup.
- Filter daily/monthly rollups with an explicit `ReportWindow` carrying inclusive `since`/`until` civil dates and a `TimeZone`—convert timestamps to the report timezone before bucketing.
- Keep pricing snapshots embedded offline with optional live refresh cache so offline runs remain deterministic.
