---
id: api-design
title: API design
use: Design an HTTP API others build against: resources, errors, validation, paging
sources: Microsoft REST API Guidelines; Zalando RESTful API Guidelines; OWASP API Security Top 10 (2023)
---
- Noun resources and standard methods: `GET /orders`, `POST /orders`, `GET/PATCH/DELETE /orders/{id}`. Path verbs only for actions (`POST /orders/{id}/cancel`).
- Status: 200; 201 (new resource + Location); 204; 400 invalid input; 401 unauthenticated; 403 forbidden; 404 missing; 409 conflict; 422 failed validation; 429 rate limit; 500 server fault only.
- One error shape: `{ "error": { "code": "order_not_found", "message": "…", "details": [] } }`. Human messages, machine codes, no stacks.
- Validate every input at the edge (type, range, length, format) against the endpoint's doc schema; reject unexpected input.
- Always paginate lists: capped `limit`, `cursor` or `offset`, return next cursor; explicit filter and sort parameters.
- Consistent field names; ISO 8601 UTC times, string ids, integer money in the smallest unit.
- Repeatable `PUT` and `DELETE`; creation `POST` accepts an idempotency key if repeats hurt.
- Version from day one (`/v1/…`). Add fields, never change or remove them within a version.
- Document each endpoint's request, response and errors before coding so clients can start.
- `GET /health` skips slow dependencies.
