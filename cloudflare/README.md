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
