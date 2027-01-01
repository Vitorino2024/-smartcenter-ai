-- SmartCenter AI staging schema repair (additive only).
-- Target: existing smartcenter-staging-db after read-only inspection confirmed:
--   tasks is missing lease_expires_at, lease_token, attempt_count
--   login_attempts does not exist
-- This migration preserves existing rows and does not drop or rewrite tables.
-- SAFETY: take a D1 backup first; run only once, only against staging, and only
-- after re-checking that these exact columns/table are still absent.
-- Do NOT run against production.

ALTER TABLE tasks ADD COLUMN lease_expires_at TEXT;
ALTER TABLE tasks ADD COLUMN lease_token TEXT;
ALTER TABLE tasks ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0;

CREATE TABLE login_attempts (
  ip_hash TEXT PRIMARY KEY,
  window_started_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
