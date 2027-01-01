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
- The current staging worker's scheduled() handler only writes a scheduler-trigger receipt to agent_runs.
- It does not claim, lease, execute, retry, or complete rows in tasks.
- Therefore, a Cron Trigger would currently create receipt records only; it would not run queued tasks. Do not describe this as an operational task scheduler.

## Safe staging validation sequence

1. Confirm the deployed staging Worker script name, version and D1 binding in Cloudflare.
2. Confirm staging secrets are configured without displaying or copying secret values.
3. Export/backup staging D1 before any schema change.
4. Verify migrations 0002–0005 against a staging database backup or disposable staging database; never apply them to production as part of this test.
5. Configure a Cloudflare-supported login rate limit and verify allowed/blocked behavior.
6. Only after explicit approval, apply staging migrations and deploy the reviewed staging Worker.
7. Test login, token expiry, CRUD, offline retry, duplicate retry and browser reconnection using non-production test records.
8. Only after those pass, implement and test actual task claiming/execution separately from Cron receipt logging.

## Explicit non-actions
- No remote D1 database was changed.
- No Worker was deployed and no Cron Trigger was enabled.
- No production secrets or credentials were read, printed, or modified.
- No paid service was enabled.
