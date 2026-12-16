-- SmartCenter AI: read-only production D1 schema inspection.
-- Run this in Cloudflare D1 Console. It does NOT insert, update, delete, or alter data.
-- First: list existing tables and indexes.
SELECT type, name, tbl_name, sql
FROM sqlite_master
WHERE type IN ('table', 'index')
  AND name NOT LIKE 'sqlite_%'
ORDER BY type, name;

-- Then inspect each table's exact columns.
PRAGMA table_info(products);
PRAGMA table_info(tasks);
PRAGMA table_info(research_items);
PRAGMA table_info(campaigns);
PRAGMA table_info(finance_entries);
PRAGMA table_info(agent_runs);
PRAGMA table_info(app_settings);

-- Inspect current task states without changing them.
SELECT status, COUNT(*) AS total
FROM tasks
GROUP BY status
ORDER BY status;

-- Inspect latest scheduler/agent activity.
SELECT id, agent_name, task, status, result, started_at, finished_at, created_at
FROM agent_runs
ORDER BY id DESC
LIMIT 25;
