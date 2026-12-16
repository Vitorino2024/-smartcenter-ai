# SmartCenter AI — staged backend v6

This branch stages a safer D1 API foundation. It is **not deployed** and does not change the live GitHub Pages site or Cloudflare Worker.

## Files
- `cloudflare/worker.js`: authenticated D1 API, health check, read endpoints, validated record creation.
- `cloudflare/migrations/0001_initial.sql`: create-if-missing schema for the six tables used by the Worker.

## Required Cloudflare configuration
1. Confirm the existing D1 database and take an export/backup before any schema change.
2. Confirm or create a D1 binding named `DB` on the Worker.
3. Configure secrets `APP_LOGIN_PASSWORD` and `APP_AUTH_SECRET`; the latter must be a random value of at least 32 characters. Never put secrets in GitHub or the frontend.
4. Inspect the existing table definitions before applying the migration. `CREATE TABLE IF NOT EXISTS` does not repair tables whose columns differ.
5. Apply the migration only after checking for existing data and schema compatibility.
6. Deploy this Worker only after the migration and secret/binding checks; then test `GET /health`, `POST /api/login`, `GET /api/status`, `GET /api/data`, and `POST /api/records`.

## Important scope
- This version does not call OpenAI and does not perform autonomous product research, publishing, purchases, payments, or sales.
- The Cron handler records that a trigger arrived; it does not mark a real agent task as completed.
- The existing frontend remains local-storage based until a separate, tested integration is completed.
- Do not replace the live Worker with this branch until its D1 schema has been inspected and backed up.


## Verified production compatibility update (2026-12-16)

The production D1 console was inspected read-only. The existing database already contains all seven application tables. The Worker has been aligned with the verified defaults:
- new product records use status `new` (production default);
- new task records use status `pending` (production default).

The dashboard now has an authenticated connection panel and uses the existing API to read and create products, tasks, and finance entries. Local browser storage remains available as a fallback. The dashboard does not claim that a task has been executed; task creation only stores a pending task.

## Important: deployment is still a manual Cloudflare action

This GitHub branch does not deploy itself. Before replacing the live Worker:
1. Take a D1 export/backup.
2. Confirm the Worker has the existing D1 binding named `DB` pointing to `smartcenter-db`.
3. Configure Worker secrets `APP_LOGIN_PASSWORD` and `APP_AUTH_SECRET` (random, at least 32 characters). Never send either secret in chat or commit it to GitHub.
4. Deploy `cloudflare/worker.js` as the Worker script only after checking the binding and secrets.
5. Open `https://smartcenter-ai-engine.vitorinovig.workers.dev/health`; expect JSON with `status: "online"` and `database: "online"`.
6. Open the GitHub Pages dashboard, enter the login password in “Conexão com banco central”, and connect.
7. Test with one harmless product record and verify it appears after reloading the page. Then test one pending task and one finance entry.
8. If any test fails, stop and restore the previous Worker version. Do not run `0001_initial.sql` against the existing production database; it is an empty-database bootstrap, not a production migration.

The connection password is entered only into the dashboard's login form and is sent to the Worker over HTTPS. The returned short-lived token is kept in session storage for the current browser tab. Logging out clears that token. The frontend never contains the Worker secrets.
