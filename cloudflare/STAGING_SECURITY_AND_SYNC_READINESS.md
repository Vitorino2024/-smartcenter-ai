# Staging security and sync readiness review

Date: 2027-01-01

## Findings from source review

### Authentication
- The Worker issues HMAC-SHA256 signed dashboard tokens with an eight-hour expiry and validates the signature and expiry on protected API routes.
- Login rejects malformed JSON, missing authentication configuration, incorrect passwords, and oversized password strings.
- The current Worker does **not** implement login rate limiting, progressive delay, or account lockout. Do not expose the login endpoint broadly until a Cloudflare-supported rate-limiting control is configured and tested.
- CORS restricts browser access to the configured GitHub Pages origin, but CORS is not authentication and does not prevent non-browser clients from calling the endpoint.
- Keep APP_LOGIN_PASSWORD and APP_AUTH_SECRET as Cloudflare secrets. Never put either in frontend files or repository history.

### Offline synchronization
- Pending records are persisted locally before upload.
- Client-generated IDs are persisted before sending and reused on retry.
- Worker inserts use unique client_id indexes and return the existing row ID after a duplicate request.
- A failed upload leaves the local record pending; a later sync attempt retries it.
- Existing legacy local records without the pending marker are intentionally not auto-uploaded to avoid accidental duplicates.
- Automated tests use a mocked D1 implementation; they do not prove real network interruption behavior, browser storage behavior, or concurrent requests against remote D1.

### Scheduler
- The Worker imports the deterministic executor from `cloudflare/task-executor.js` and invokes it from `scheduled()`.
- Migration `0006_task_execution_leases.sql` adds `attempt_count`, `lease_expires_at`, and `lease_token` to tasks, plus an eligibility index. It must be applied after migrations 0002–0005 on a backed-up staging database.
- Only task titles beginning with `RELATORIO:` or `AUDITORIA:` are executed. Unknown task titles are moved to `needs_review` once they become due, recorded once in `agent_runs`, and removed from the automatic queue.
- The executor limits each cycle to five tasks, uses five-minute leases, and stops after three attempts. Transient execution errors return a task to `pending` while attempts remain; the third failed attempt becomes `failed` for manual review. Lease-token checks gate finalization.
- The current deterministic actions only count existing D1 records. They do not call paid AI APIs, browse external sources, publish campaigns, send messages, buy products, or move money.
- The executor has not been validated against live Cloudflare D1 or a real Cron Trigger. Do not deploy or enable Cron until staging migration and integration tests are approved and completed.

## Safe staging validation sequence

1. Confirm the deployed staging Worker script name, version and D1 binding in Cloudflare.
2. Confirm staging secrets are configured without displaying or copying secret values.
3. Export/backup staging D1 before any schema change.
4. Verify migrations 0002–0005 against a staging database backup or disposable staging database; never apply them to production as part of this test.
5. Configure a Cloudflare-supported login rate limit and verify allowed/blocked behavior.
6. Only after explicit approval, apply staging migrations and deploy the reviewed staging Worker.
7. Test login, token expiry, CRUD, offline retry, duplicate retry and browser reconnection using non-production test records.
8. Verify the deterministic task executor in staging with controlled test records: supported `AUDITORIA:` and `RELATORIO:` tasks must complete, unsupported tasks must move to `needs_review`, and retry/lease behavior must match the documented limits. Do not enable a recurring Cron until these live checks pass.

## Explicit non-actions
- No remote D1 database was changed.
- No Worker was deployed and no Cron Trigger was enabled.
- No production secrets or credentials were read, printed, or modified.
- No paid service was enabled.

 
## Login rate-limiting binding prepared in code

The Worker now expects a `LOGIN_RATE_LIMITER` binding on the login route and fails closed (HTTP 503) if the binding or Cloudflare client IP is unavailable. It hashes the Cloudflare-provided client IP with SHA-256 before using it as the rate-limit key; raw IP addresses are not used as keys by application code.

For a later, explicitly approved staging configuration, add a Rate Limiting binding named `LOGIN_RATE_LIMITER` with a unique positive integer namespace ID for this Cloudflare account and a simple limit of 5 requests per 60 seconds. Do not copy a sample namespace ID: choose one that is confirmed unused in the account. The Cloudflare Workers Rate Limiting API is approximate and per-location by default; requests can exceed the threshold while counters synchronize. It is an initial abuse-control layer, not a strict global lockout. Verify the current account's supported configuration before deploying.

No binding was configured in Cloudflare and no Worker was deployed as part of this change.
