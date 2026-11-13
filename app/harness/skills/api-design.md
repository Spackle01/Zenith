---
id: api-design
title: API design
use: Design an HTTP API others can build against: resources, status codes, one error shape, validation, pagination, versioning.
sources: Microsoft REST API Guidelines; Zalando RESTful API Guidelines; OWASP API Security Top 10 (2023)
---
- Resources are nouns and methods mean what they say: `GET /orders`, `POST /orders`, `GET /orders/{id}`, `PATCH /orders/{id}`, `DELETE /orders/{id}`. Verbs in paths only for real actions (`POST /orders/{id}/cancel`).
- Status codes say what happened: 200; 201 with the new resource and a Location header; 204; 400 invalid input; 401 not signed in; 403 not allowed; 404 not found; 409 conflict; 422 failed validation; 429 too many requests; 500 only for our own faults.
- One error shape everywhere: `{ "error": { "code": "order_not_found", "message": "…", "details": [] } }`. Messages are for people, codes for programs; never a stack trace.
- Every input is validated at the edge (type, range, length, format) against a schema, and what is not expected is rejected. The same schema documents the endpoint.
- Lists are always paginated (`limit` with a maximum, plus `cursor` or `offset`) and return the next cursor; filters and sorting are explicit parameters.
- Names: one convention for fields, ISO 8601 UTC for times, strings for ids, integers in the smallest unit for money.
- Repeating is safe: `PUT` and `DELETE` can be sent twice; a `POST` that creates accepts an idempotency key where a repeat would hurt.
- Versioned from the first day (`/v1/…`); fields are added freely, never changed or removed inside a version.
- The contract comes before the code: each endpoint with request, response and errors is written down first, so that the people building the client can start at once.
- `GET /health` answers without touching slow dependencies.
