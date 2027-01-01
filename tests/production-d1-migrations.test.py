import pathlib
import sqlite3
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / "cloudflare" / "migrations"


class ProductionD1MigrationCompatibility(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        # Schema transcribed from the read-only production audit (2026-12-16).
        self.db.executescript("""
            CREATE TABLE products (
                id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
                country TEXT, category TEXT, price REAL, source_url TEXT,
                affiliate_url TEXT, status TEXT DEFAULT 'new',
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL,
                description TEXT, status TEXT DEFAULT 'pending',
                scheduled_at TEXT, executed_at TEXT,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE research_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL,
                country TEXT, category TEXT, source_url TEXT, details TEXT,
                collected_at TEXT DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE campaigns (
                id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
                channel TEXT, content TEXT, status TEXT DEFAULT 'draft',
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE finance_entries (
                id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL,
                description TEXT, amount REAL NOT NULL DEFAULT 0,
                currency TEXT DEFAULT 'EUR', entry_date TEXT DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE agent_runs (
                id INTEGER PRIMARY KEY AUTOINCREMENT, agent_name TEXT NOT NULL,
                task TEXT, status TEXT, result TEXT, started_at TEXT,
                finished_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE app_settings (
                setting_key TEXT PRIMARY KEY, setting_value TEXT,
                updated_at TEXT DEFAULT CURRENT_TIMESTAMP
            );
        """)
        self.db.execute(
            "INSERT INTO products (name,country,category,price,affiliate_url) VALUES (?,?,?,?,?)",
            ("Legacy item", "Italy", "General", 12.5, "https://example.test/item")
        )

    def tearDown(self):
        self.db.close()

    def test_additive_migrations_apply_to_existing_production_schema(self):
        for filename in (
            "0002_product_business_models.sql",
            "0003_dropshipping_supplier_terms.sql",
            "0004_supplier_directory.sql",
            "0005_offline_sync_idempotency.sql",
            "0006_task_execution_leases.sql",
        ):
            self.db.executescript((MIGRATIONS / filename).read_text(encoding="utf-8"))

        product_columns = {
            row[1] for row in self.db.execute("PRAGMA table_info(products)")
        }
        self.assertTrue({
            "product_type", "sku", "cost", "stock", "supplier",
            "supplier_country", "supplier_url", "shipping_days_min",
            "shipping_days_max", "return_policy", "supplier_verified",
        }.issubset(product_columns))

        supplier_columns = {
            row[1] for row in self.db.execute("PRAGMA table_info(suppliers)")
        }
        self.assertTrue({
            "id", "name", "category", "country", "website", "unit_cost",
            "shipping_days_min", "shipping_days_max", "rating", "notes",
            "user_checked", "created_at",
        }.issubset(supplier_columns))

        indexes = {
            row[1] for row in self.db.execute("PRAGMA index_list(suppliers)")
        }
        self.assertIn("idx_suppliers_category_country", indexes)

        for table in ("products", "tasks", "finance_entries", "suppliers"):
            columns = {row[1] for row in self.db.execute(f"PRAGMA table_info({table})")}
            self.assertIn("client_id", columns)
            index_names = {row[1] for row in self.db.execute(f"PRAGMA index_list({table})")}
            self.assertIn(f"idx_{table}_client_id", index_names)

        legacy = self.db.execute(
            "SELECT name, price, affiliate_url, product_type FROM products WHERE id=1"
        ).fetchone()
        self.assertEqual(legacy, (
            "Legacy item", 12.5, "https://example.test/item", "Afiliado"
        ))

    def test_existing_task_default_remains_pending(self):
        self.db.execute("INSERT INTO tasks (title) VALUES (?)", ("Existing-schema check",))
        status = self.db.execute(
            "SELECT status FROM tasks WHERE title=?", ("Existing-schema check",)
        ).fetchone()[0]
        self.assertEqual(status, "pending")

    def test_task_execution_lease_columns_are_added_with_safe_defaults(self):
        for filename in (
            "0002_product_business_models.sql",
            "0003_dropshipping_supplier_terms.sql",
            "0004_supplier_directory.sql",
            "0005_offline_sync_idempotency.sql",
            "0006_task_execution_leases.sql",
        ):
            self.db.executescript((MIGRATIONS / filename).read_text(encoding="utf-8"))

        columns = {
            row[1]: row for row in self.db.execute("PRAGMA table_info(tasks)")
        }
        self.assertTrue({
            "attempt_count", "lease_expires_at", "lease_token"
        }.issubset(columns))
        self.assertEqual(columns["attempt_count"][4], "0")
        self.db.execute("INSERT INTO tasks (title) VALUES (?)", ("Lease default check",))
        row = self.db.execute(
            "SELECT status, attempt_count, lease_expires_at, lease_token FROM tasks WHERE title=?",
            ("Lease default check",),
        ).fetchone()
        self.assertEqual(row, ("pending", 0, None, None))
        indexes = {
            row[1] for row in self.db.execute("PRAGMA index_list(tasks)")
        }
        self.assertIn("idx_tasks_lease_status", indexes)


if __name__ == "__main__":
    unittest.main()
