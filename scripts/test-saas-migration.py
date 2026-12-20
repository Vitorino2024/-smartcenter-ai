import sqlite3
from pathlib import Path

root = Path(__file__).resolve().parents[1]
db = sqlite3.connect(":memory:")
db.execute("PRAGMA foreign_keys = ON")

initial = (root / "cloudflare/migrations/0001_initial.sql").read_text()
saas = (root / "cloudflare/migrations/0002_saas_foundation.sql").read_text()

# Simulate an existing installation with one legacy row before the SaaS migration.
db.executescript(initial)
db.execute("INSERT INTO products(name, created_at) VALUES (?, ?)", ("legacy product", "2026-12-20"))
db.executescript(saas)

plans = db.execute(
    "SELECT plan_code, amount_minor, currency, trial_days, agent_limit FROM subscription_plans ORDER BY amount_minor"
).fetchall()
assert plans == [
    ("starter_eur", 990, "EUR", 7, 2),
    ("pro_eur", 1990, "EUR", 7, 6),
    ("business_eur", 3990, "EUR", 7, 6),
], plans

# Legacy rows are deliberately unassigned; never leak them into a customer tenant.
assert db.execute("SELECT tenant_id FROM products WHERE name='legacy product'").fetchone() == (None,)

db.execute("INSERT INTO workspaces(id,name,slug,created_at,updated_at) VALUES ('w1','Test','test','now','now')")
db.execute("INSERT INTO users(id,email,password_hash,created_at,updated_at) VALUES ('u1','owner@example.com','test-hash','now','now')")
db.execute("INSERT INTO workspace_memberships(id,workspace_id,user_id,role,created_at) VALUES ('m1','w1','u1','owner','now')")
db.execute("INSERT INTO products(name,created_at,tenant_id) VALUES ('tenant product','now','w1')")
assert db.execute("SELECT count(*) FROM products WHERE tenant_id='w1'").fetchone() == (1,)

legacy_tenant_tables = ["products", "tasks", "research_items", "campaigns", "finance_entries", "agent_runs"]
for table in legacy_tenant_tables:
    columns = {row[1] for row in db.execute("PRAGMA table_info(" + table + ")")}
    assert "tenant_id" in columns, f"{table} is missing tenant_id"

db.execute("INSERT INTO workspaces(id,name,slug,created_at,updated_at) VALUES ('w2','Other','other','now','now')")
db.execute("INSERT INTO users(id,email,password_hash,created_at,updated_at) VALUES ('u2','other@example.com','test-hash','now','now')")
db.execute("INSERT INTO workspace_memberships(id,workspace_id,user_id,role,created_at) VALUES ('m2','w2','u2','owner','now')")
db.execute("INSERT INTO products(name,created_at,tenant_id) VALUES ('other tenant product','now','w2')")

# Tenant-scoped reads must not return another workspace's records.
tenant_a = db.execute("SELECT name FROM products WHERE tenant_id = ?", ("w1",)).fetchall()
tenant_b = db.execute("SELECT name FROM products WHERE tenant_id = ?", ("w2",)).fetchall()
assert tenant_a == [("tenant product",)], tenant_a
assert tenant_b == [("other tenant product",)], tenant_b
assert db.execute("SELECT count(*) FROM products WHERE tenant_id IS NULL").fetchone() == (1,)

# Foreign keys and role/status/plan checks must reject invalid records.
try:
    db.execute("INSERT INTO workspace_memberships(id,workspace_id,user_id,role,created_at) VALUES ('bad','w1','u1','superuser','now')")
    raise AssertionError("Invalid membership role was accepted")
except sqlite3.IntegrityError:
    pass

required_tables = {
    "workspaces", "users", "workspace_memberships", "auth_sessions",
    "email_verification_tokens", "password_reset_tokens", "auth_rate_limits",
    "subscription_plans", "workspace_subscriptions", "billing_webhook_events",
    "usage_events", "audit_events",
}
actual_tables = {
    row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")
}
assert required_tables.issubset(actual_tables), required_tables - actual_tables

db.execute(
    "INSERT INTO email_verification_tokens(id,user_id,token_hash,expires_at,created_at) VALUES ('verify1','u1','hash1','later','now')"
)
db.execute(
    "INSERT INTO password_reset_tokens(id,user_id,token_hash,expires_at,created_at) VALUES ('reset1','u1','hash2','later','now')"
)
assert db.execute("PRAGMA foreign_key_check").fetchall() == []
print("PASS: SaaS migration, EUR plans, legacy isolation, tenant inserts, constraints and foreign keys.")
