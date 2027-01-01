-- Manual supplier directory for SmartCenter AI.
-- Additive schema only; apply manually after confirming the target D1 database and taking a backup.
CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  country TEXT NOT NULL,
  website TEXT NOT NULL,
  unit_cost REAL NOT NULL DEFAULT 0,
  shipping_days_min INTEGER NOT NULL,
  shipping_days_max INTEGER NOT NULL,
  rating REAL NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  user_checked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_suppliers_category_country ON suppliers(category, country);
