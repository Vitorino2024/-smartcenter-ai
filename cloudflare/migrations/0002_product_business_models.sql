-- Separate affiliate tracking data from own-store inventory data.
-- Apply only after reviewing the migration plan; this file is not executed automatically.
ALTER TABLE products ADD COLUMN product_type TEXT NOT NULL DEFAULT 'Afiliado';
ALTER TABLE products ADD COLUMN sku TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN cost REAL NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN stock INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN supplier TEXT NOT NULL DEFAULT '';
