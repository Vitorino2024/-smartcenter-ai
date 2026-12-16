# Task executor — staging design and safety contract

Status: design only. This branch must not be deployed. No production Worker, D1 database, frontend, or records are changed by this document.

## Goal

Prepare a small, deterministic task runner that can process only explicitly supported internal tasks. It must not pretend that free-form text was executed, and it must not make paid AI calls or external side effects.

## Current verified baseline

- The live health endpoint previously reported Worker v6.0 online, D1 online, authentication configured, and AI disabled.
- The frontend can create a task through the authenticated API; a test task was observed in production D1 with status `pending`.
- The production `tasks` table has: `id`, `title`, `description`, `status`, `scheduled_at`, `executed_at`, `created_at`.
- The committed `main` Worker creates tasks with status `pending`.
- The committed `main` Worker Cron handler currently only records a scheduler event in `agent_runs`; it does not process tasks.
- The existing initial SQL is not a production migration and must not be run against the existing database.

## Supported task types for the first implementation

The first runner should support only safe, read-only internal jobs:

1. `system_health_check`: check the D1 connection and record a compact result.
2. `catalog_count`: count product records; do not scrape websites or change products.
3. `finance_summary`: aggregate existing finance entries by type and currency; do not create or alter financial records.

Unknown task types, ordinary free-form descriptions, and requests to publish, buy, send messages, change account settings, or call external services must be rejected or left pending with a clear explanation. Never mark unsupported work completed.

## Task representation

Do not infer a task type from arbitrary natural-language text. Add a dedicated, validated `task_type` field and a structured JSON payload in a future incremental migration, or use an equally explicit typed API contract. Keep human-readable title/description separate from executable parameters.

Before writing that migration, inspect the exact deployed Worker and take a D1 export. Test the migration against a disposable database that reproduces the observed production schema. Do not edit the existing bootstrap migration to masquerade as an incremental production migration.

## Required task lifecycle

`pending → running → completed`

On a recoverable or permanent failure:

`running → pending` (only when a bounded retry is allowed), otherwise `running → failed`.

Requirements:

- Atomically claim one eligible task so overlapping Cron invocations cannot process it twice.
- Respect `scheduled_at`; do not run future tasks early.
- Limit tasks per invocation and enforce a wall-clock/work budget.
- Persist start/finish timestamps and a concise result/error.
- Use bounded retries and prevent infinite retry loops.
- Make handlers idempotent. Read-only handlers should not create external side effects.
- A task is completed only after its handler returns a verified result.
- Never expose stack traces, secrets, or raw credentials in task results.
- Log runner activity without storing sensitive payloads.

## Staging test plan

1. Create a disposable D1 database using the reviewed schema, including the proposed incremental fields.
2. Test authentication and reject unauthenticated requests.
3. Test valid typed tasks and reject missing, malformed, oversized, and unknown task types.
4. Test that a future `scheduled_at` task remains pending.
5. Trigger two runner invocations concurrently and verify each task is claimed at most once.
6. Simulate handler failure and verify retry limits and final `failed` state.
7. Verify unsupported free-form tasks are never marked completed.
8. Verify the three read-only handlers do not mutate products or finance records.
9. Verify Cron logging and task processing are distinguishable in `agent_runs`.
10. Keep paid AI disabled and verify no outbound network requests are made by these handlers.

## Production release gates

Do not deploy until all of the following are true:

- Exact deployed Worker source has been inspected and reconciled with GitHub.
- D1 export/backup is available and restorable.
- A reviewed incremental migration has passed staging tests.
- Automated tests pass, including concurrency and failure cases.
- The task types and permissions are visible to the user.
- The user explicitly approves the production deployment.
- No paid service, external publishing, purchase, payment, or messaging action is enabled without separate explicit approval.

## Current status

This is a design document only. No executor code, SQL migration, scheduled task consumption, external API integration, or deployment is included.
