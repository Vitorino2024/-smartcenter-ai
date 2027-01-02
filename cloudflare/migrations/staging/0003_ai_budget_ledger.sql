-- SmartCenter AI staging AI budget ledger (not applied remotely).
-- Additive tables only. Apply only after a staging backup and explicit approval.
CREATE TABLE IF NOT EXISTS ai_budget_months (
  month_key TEXT PRIMARY KEY,
  budget_microusd INTEGER NOT NULL CHECK (budget_microusd >= 0),
  reserved_microusd INTEGER NOT NULL DEFAULT 0 CHECK (reserved_microusd >= 0),
  spent_microusd INTEGER NOT NULL DEFAULT 0 CHECK (spent_microusd >= 0),
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_budget_reservations (
  reservation_id TEXT PRIMARY KEY,
  month_key TEXT NOT NULL,
  amount_microusd INTEGER NOT NULL CHECK (amount_microusd > 0),
  status TEXT NOT NULL CHECK (status IN ('reserved', 'settled', 'released')),
  created_at TEXT NOT NULL,
  settled_at TEXT,
  FOREIGN KEY (month_key) REFERENCES ai_budget_months(month_key)
);
CREATE INDEX IF NOT EXISTS idx_ai_budget_reservations_month_status
  ON ai_budget_reservations(month_key, status);
CREATE TABLE IF NOT EXISTS ai_usage_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reservation_id TEXT NOT NULL UNIQUE,
  month_key TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL CHECK (input_tokens >= 0),
  output_tokens INTEGER NOT NULL CHECK (output_tokens >= 0),
  cost_microusd INTEGER NOT NULL CHECK (cost_microusd >= 0),
  created_at TEXT NOT NULL,
  FOREIGN KEY (reservation_id) REFERENCES ai_budget_reservations(reservation_id),
  FOREIGN KEY (month_key) REFERENCES ai_budget_months(month_key)
);
