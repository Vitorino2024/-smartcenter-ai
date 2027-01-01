-- Adds durable lease and retry metadata for deterministic scheduled task execution.
-- Apply only after a verified staging D1 backup and migrations 0002-0005.
ALTER TABLE tasks ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN lease_expires_at TEXT;
ALTER TABLE tasks ADD COLUMN lease_token TEXT;
CREATE INDEX IF NOT EXISTS idx_tasks_lease_status ON tasks(status, lease_expires_at, scheduled_at);
