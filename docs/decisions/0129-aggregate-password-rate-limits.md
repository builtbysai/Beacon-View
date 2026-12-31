# ADR 0129: Bound aggregate password-check budgets

Status: proposed.

The existing login limit is per source-address and normalized email pair. Password reauthentication is limited per session. Those are retained, but they do not bound total password checks across account/source combinations or multiple sessions.

Use the existing process-local rate limiter with independent source, account and pair/session budgets. For password login, keep 10 attempts per address/email per 15 minutes and add 60 per address and 20 per normalized email. For authenticated password confirmation, keep five per session per 15 minutes and add 30 per address and 10 per account. Every limit returns the same generic 429 response before expensive password verification. Login email keys are hashed and the same treatment applies to unknown accounts; reauthentication uses the authenticated user ID.

The aggregate budgets apply to all attempts, including correct credentials after a budget has been used. This is a bounded temporary throttle, not a permanent account lock, and is not a replacement for multi-factor authentication. Shared network addresses may share a budget; an account's budget spans networks. Google sign-in and existing recovery endpoints are unchanged. The current deployment runs one API instance, so the existing in-memory limiter is appropriate for this bounded increment; multiple replicas or repeated process restarts require a shared durable limiter as a future change.

Use synthetic local database and route tests for isolation and cross-session behavior. Do not validate via real accounts or production attempts.
