# Production readiness audit — SmartCenter AI

This branch is a safety/audit step. It does not change the live Worker, GitHub Pages site, D1 schema, or production records.

## Production application verification — observed 2026-12-16

The user deployed a Worker version reporting `6.0` and tested the live GitHub Pages panel. The Worker health response shown in the browser reported `status: online`, `database: online`, `authConfigured: true`, and `aiMode: disabled-no-paid-api`.

The current `main` frontend source includes authenticated login, a session token held in `sessionStorage`, reads from `GET /api/data`, and writes through `POST /api/records`. It preserves pre-existing local browser data and merges records returned by D1. The user verified that new product, task, and finance records appeared in the production D1 database.

The Worker source currently committed on `main` was inspected separately. It inserts tasks with status `pending`, matching the observed D1 default and the task created through the panel. Its `scheduled()` handler only inserts a `scheduler` row into `agent_runs`; it does not claim, process, or complete tasks. This is a source-code finding, **not proof that this exact file is the deployed Worker version**.

The staged v6 source in `integration/staged-v6` is a reference implementation, not proof that the exact same source is deployed. The live Worker must be treated as authoritative until its deployed source is inspected. In particular, the staged source uses a different task status (`queued`) and must not replace the live Worker without reconciliation.

## Production D1 inspection — observed 2026-12-16

Read-only queries were executed in the Cloudflare D1 console for the production database `smartcenter-db`.

- The database contains the application tables `products`, `tasks`, `research_items`, `campaigns`, `finance_entries`, `agent_runs`, and `app_settings`, plus Cloudflare's internal `_cf_KV` table.
- The visible application indexes include `idx_finance_date`, `idx_products_country`, `idx_research_country`, and `idx_tasks_status`.
- The observed `tasks` definition includes `id`, `title`, `description`, `status` (default `pending`), `scheduled_at`, `executed_at`, and `created_at`.
- **Compatibility warning:** the staged v6 Worker source inserts new tasks with status `queued`, but the live D1 test row created through the deployed panel has status `pending`. Do not replace the live Worker with the staged file without reconciling this difference.
- The observed `agent_runs` definition has exactly these columns: `id`, `agent_name` (NOT NULL), `task`, `status`, `result`, `started_at`, `finished_at`, and `created_at`.
- The recent history shows `scheduler` rows with successful insert status and a result explicitly stating that the Cron trigger was received and recorded but no external action was executed.
- The screenshots show hourly records. This confirms trigger logging, not task execution.

- The remaining table definitions were inspected from the D1 console:
  - `products`: `id`, `name` (NOT NULL), `country`, `category`, `price`, `source_url`, `affiliate_url`, `status` (default `new`), `created_at` (default `CURRENT_TIMESTAMP`).
  - `research_items`: `id`, `title` (NOT NULL), `country`, `category`, `source_url`, `details`, `collected_at` (default `CURRENT_TIMESTAMP`).
  - `campaigns`: `id`, `name` (NOT NULL), `channel`, `content`, `status` (default `draft`), `created_at` (default `CURRENT_TIMESTAMP`).
  - `finance_entries`: `id`, `type` (NOT NULL), `description`, `amount` (NOT NULL, default `0`), `currency` (default `EUR`), `entry_date` (default `CURRENT_TIMESTAMP`).
  - `app_settings`: `setting_key` (primary key), `setting_value`, `updated_at` default `CURRENT_TIMESTAMP`.
  - `agent_runs` and `tasks` are as described above.
- An initial status-count query returned no rows before the live integration test. The user subsequently created a test task through the panel; D1 returned task ID `1` with status `pending`.
- Live D1 write tests were confirmed by screenshots:
  - Product: ID `1`, name `TESTE D1 2327`, country `Itália`, price `1`.
  - Task: ID `1`, title/description `TESTE D1 - verificar gravação de tarefas`, status `pending`.
  - Finance: ID `1`, type `expense`, description `TESTE D1 - verificar financeiro`, amount `1`, currency `EUR`, entry date `2026-12-16`.
- These tests confirm the live panel-to-D1 path for creation of products, tasks, and finance entries. They do **not** prove that Cron executes tasks, that external product research or affiliate tracking works, or that the platform generates revenue.

The schema inspection was read-only. No table, column, index, or record was changed by this audit.

## Required before implementing a production task runner

1. Export/backup D1 before any schema change or production task processing.
2. Inspect the exact deployed Worker source and reconcile it with the GitHub source; preserve the observed `pending` task status.
3. Define explicit task types and permitted actions. A free-form natural-language task must not be marked completed unless its work was actually performed.
4. Add bounded processing, atomic claiming/concurrency protection, retry limits, failure logging, and idempotency before enabling scheduled task consumption.
5. Test the executor against a disposable/staging database first. Do not use production test records for destructive experiments.
6. Keep paid AI calls disabled unless the user approves a budget and available credits are confirmed.
7. Connect official product-research/affiliate services only after credentials, terms, costs, and permitted actions are reviewed.

## Cost and external-action policy

- The live health response reports AI mode as `disabled-no-paid-api`.
- No paid AI call is needed for the verified D1 record creation.
- Do not enable OpenAI calls until the account has available credits and the user has explicitly approved the budget.
- Product research, publishing, purchases, payments, and affiliate actions require verified official integrations and explicit authorization. Do not simulate these actions.

## Deployment status

Nothing in this branch is deployed. Do not merge or deploy it as a production Worker. It is an audit aid to establish the exact production schema before writing compatible code.


## Bootstrap migration compatibility finding — verified 2026-12-16

The file `cloudflare/migrations/0001_initial.sql` on `main` was inspected (blob `a5decf35cc6bb75ff46e569f5dc6263b7cf0aec4`). It is an initial-schema bootstrap, not a migration that reconciles an existing production database.

Differences from the production schema observed in the D1 console:

- `products.status`: bootstrap default is `active`; production default is `new`.
- `tasks.status`: bootstrap default is `queued`; production default is `pending`.
- `tasks.executed_at`: present in production, absent from the bootstrap definition.
- `agent_runs.task` and `agent_runs.result`: nullable in production; declared NOT NULL by the bootstrap.
- Production index names observed include `idx_finance_date`; the bootstrap instead creates `idx_finance_entry_date`. The bootstrap also does not reproduce all observed production indexes.

Because every table statement uses `CREATE TABLE IF NOT EXISTS`, running this file against existing tables would not update their columns or defaults. It could therefore give a false impression that the live schema had been reconciled. **Do not run this file against production.** It is suitable only as a starting bootstrap for a confirmed empty database, after review.

The `cloudflare/README.md` on `main` contains older staged/deployment wording and should not be treated as evidence of the exact deployed Worker source. Its warning not to run the bootstrap on the existing production database is consistent with this audit; other deployment claims must be re-verified against Cloudflare before action.

This finding is documentation only. No SQL was executed, no production data was changed, and no Worker or Pages deployment was performed.
