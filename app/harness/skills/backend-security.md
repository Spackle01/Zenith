---
id: backend-security
title: Backend security
use: The checks every endpoint must pass before it is done: access, input, limits, secrets, configuration.
sources: OWASP API Security Top 10 (2023); OWASP Cheat Sheet Series
---
Go through these for each endpoint before it is called done.

- Object access: for every id in a request, check that this caller may see or change this very object, not only that they are signed in.
- Function access: deny by default; every admin or sensitive action checks the role on the server.
- Fields: return only the fields the caller may see, and accept only the fields they may set (never copy a request body straight into a record).
- Sign-in: a proven library; passwords hashed with argon2 or bcrypt; short-lived tokens; sign-in attempts rate-limited. No home-made cryptography.
- Injection: parameterised queries only, never SQL assembled from strings; user input never reaches a shell, `eval` or a file path unchecked.
- Limits: request size, page size, upload size and rate per caller are capped; everything that waits has a timeout.
- Requests the server makes to addresses supplied by users are checked against an allow-list (no internal addresses).
- Secrets come from the environment or a secret store, never from code or the repository, and never appear in logs or error messages.
- Configuration: debug features off, default accounts removed, CORS limited to the real origins, security headers set.
- Data from other services is checked like user input.
- Sensitive actions are logged (who, what, when) without logging the sensitive data itself.
- Dependencies: few, known, pinned.
