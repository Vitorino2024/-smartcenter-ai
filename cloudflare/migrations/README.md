# D1 migration safety

`0001_initial.sql` is an initial bootstrap for a confirmed empty D1 database. It is not a production migration and does not alter existing tables because it uses `CREATE TABLE IF NOT EXISTS`.

## Do not run against the existing SmartCenter production database

The production database `smartcenter-db` already contains application tables and records. A read-only comparison on 2026-12-16 found these differences:

| Schema item | Bootstrap file | Observed production |
|---|---|---|
| `products.status` default | `active` | `new` |
| `tasks.status` default | `queued` | `pending` |
| `tasks.executed_at` | absent | present |
| `agent_runs.task` | NOT NULL | nullable |
| `agent_runs.result` | NOT NULL | nullable |
| finance date index name | `idx_finance_entry_date` | `idx_finance_date` |

The production schema also has observed indexes `idx_products_country` and `idx_research_country`, which are not represented in this bootstrap file.

Since `CREATE TABLE IF NOT EXISTS` skips an already-existing table, applying this file does not reconcile these differences. Do not treat a successful execution as proof of schema compatibility.

## Before any future schema change

1. Export/backup the target D1 database.
2. Inspect the live schema and existing data.
3. Write a new, incremental migration specifically for the verified target schema.
4. Test it against a disposable database first.
5. Review the exact SQL and rollback/recovery plan before production use.

This document and the accompanying audit are documentation only. They do not execute SQL or change Cloudflare resources.
