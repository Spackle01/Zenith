---
id: backend-security
title: Backend security
use: The checks every endpoint passes: access, input, limits, secrets, configuration
sources: OWASP API Security Top 10 (2023); OWASP Cheat Sheet Series
---
Per endpoint:
- Authorize access and changes per requested object ID, not just sign-in. Deny by default; check roles server-side for admin/sensitive actions.
- Return and accept only allowed fields; never copy a request body into a record.
- Use a proven auth library, argon2 or bcrypt password hashes, short-lived tokens and sign-in rate limits. No homemade crypto.
- Parameterised queries only; never build SQL from strings. No unchecked input in shells, `eval` or file paths.
- Cap request, page and upload sizes and caller rate; set timeouts on waits.
- Allow-list server requests to user-supplied addresses; block internal ones.
- Load secrets from env or a secret store, never code, repo, logs or errors.
- Disable debug features, remove default accounts, restrict CORS to actual origins and set security headers.
- Validate external service data like user input. Log sensitive actions (who, what, when), not sensitive data.
- Keep dependencies few, known and pinned.
