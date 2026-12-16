# Production readiness audit — SmartCenter AI

This branch is a safety/audit step. It does not change the live Worker, GitHub Pages site, D1 schema, or production records.

## Confirmed from the current production Worker source supplied for review

- The scheduled handler inserts a scheduler row into `agent_runs`.
- That handler does not read or process rows from `tasks`.
- `/api/command` calls the OpenAI Responses API using `env.OPENAI_API_KEY`.
- `/api/status` and `/api/command` have no application authentication in the supplied v5 source.
- The current frontend's main branch stores its records in browser `localStorage`; it is not connected to the D1 API.

## Production D1 inspection — observed 2026-12-16

Read-only queries were executed in the Cloudflare D1 console for the production database `smartcenter-db`.

- The database contains the application tables `products`, `tasks`, `research_items`, `campaigns`, `finance_entries`, `agent_runs`, and `app_settings`, plus Cloudflare's internal `_cf_KV` table.
- The visible application indexes include `idx_finance_date`, `idx_products_country`, `idx_research_country`, and `idx_tasks_status`.
- The observed `tasks` definition includes `id`, `title`, `description`, `status` (default `pending`), `scheduled_at`, `executed_at`, and `created_at`.
- **Compatibility finding and correction:** the original staged v6 Worker inserted tasks with status `queued`, while production's observed default is `pending`. The connected-panel branch corrects new task inserts to `pending` and product inserts to `new`. The task table was empty, so no existing status values were available to inspect. This resolves the known default mismatch but does not replace staging tests.
- The observed `agent_runs` definition has exactly these columns: `id`, `agent_name` (NOT NULL), `task`, `status`, `result`, `started_at`, `finished_at`, and `created_at`.
- The recent history shows `scheduler` rows with successful insert status and a result explicitly stating that the Cron trigger was received and recorded but no external action was executed.
- The screenshots show hourly records. This confirms trigger logging, not task execution.

- The remaining table definitions were inspected from the D1 console:
  - `products`: `id`, `name` (NOT NULL), `country`, `category`, `price`, `source_url`, `affiliate_url`, `status` (default `new`), `created_at` (default `CURRENT_TIMESTAMP`).
  - `research_items`: `id`, `title` (NOT NULL), `country`, `category`, `source_url`, `details`, `collected_at` (default `CURRENT_TIMESTAMP`).
  - `campaigns`: `id`, `name` (NOT NULL), `channel`, `content`, `status` (default `draft`), `created_at` (default `CURRENT_TIMESTAMP`).
  - `finance_entries`: `id`, `type` (NOT NULL), `description`, `amount` (NOT NULL, default `0`), `currency` (default `EUR`), `entry_date` (default `CURRENT_TIMESTAMP`).
  - `app_settings`: `setting_key` (primary key), `setting_value`, `updated_at` (default `CURRENT_TIMESTAMP`).
  - `agent_runs` and `tasks` are as described above.
- The read-only query `SELECT status, COUNT(*) FROM tasks GROUP BY status ORDER BY status` returned no rows. At the time of inspection, the production `tasks` table therefore had no task records; no task status values were available to validate.
- These definitions confirm that production D1 has the core tables for the MVP data model. They do **not** prove that the Worker API, frontend synchronization, product sourcing, affiliate tracking, or revenue generation is implemented or operational.

The schema inspection was read-only. No table, column, index, or record was changed by this audit.

## Required before implementing a production task runner

1. Preserve a D1 export/backup before any schema change.
2. Keep task creation on the verified `pending` default; because the production task table was empty, validate the full task lifecycle in a disposable staging database before implementing scheduled execution.
3. Define explicit task types and permitted actions. A generic natural-language task must not be marked completed unless its work was actually performed.
4. Add bounded processing, concurrency protection/atomic claiming, retry limits, failure logging, and idempotency before enabling scheduled task consumption.
5. Secure all data-changing and data-reading API routes with authentication. CORS is not authentication.
6. Integrate the frontend only after API contract and authentication tests pass.
7. Test against a disposable/staging database first; do not experiment on production records.

## Cost and external-action policy

- No paid AI call is made by this audit branch.
- Do not enable OpenAI calls until the account has available credits and the user has explicitly approved the budget.
- Product research, publishing, purchases, payments, and affiliate actions require verified official integrations and explicit authorization. Do not simulate these actions.

## Deployment status

Nothing in this branch is deployed. Do not merge or deploy it as a production Worker. It is an audit aid to establish the exact production schema before writing compatible code.
