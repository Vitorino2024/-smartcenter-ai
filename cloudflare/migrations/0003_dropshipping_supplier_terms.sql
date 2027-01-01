-- Add supplier and delivery terms for the own-store dropshipping workflow.
-- Additive only. Review and apply manually to the correct database after backup.
ALTER TABLE products ADD COLUMN supplier_country TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN supplier_url TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN shipping_days_min INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN shipping_days_max INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN return_policy TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN supplier_verified INTEGER NOT NULL DEFAULT 0;
