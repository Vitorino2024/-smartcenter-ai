-- Stable client-generated keys prevent duplicate records when an upload succeeds but its response is lost.
-- Apply only after migrations 0002-0004 and after a verified D1 backup.
ALTER TABLE products ADD COLUMN client_id TEXT;
ALTER TABLE tasks ADD COLUMN client_id TEXT;
ALTER TABLE finance_entries ADD COLUMN client_id TEXT;
ALTER TABLE suppliers ADD COLUMN client_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_products_client_id ON products(client_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_client_id ON tasks(client_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_finance_entries_client_id ON finance_entries(client_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_suppliers_client_id ON suppliers(client_id);
