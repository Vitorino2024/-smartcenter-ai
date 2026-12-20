-- SmartCenter AI SaaS foundation migration.
-- Apply ONLY to a fresh, backed-up staging database after verifying 0001 is present.
-- This migration does not configure Stripe, create users, or deploy a Worker.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  country_code TEXT NOT NULL DEFAULT 'IT',
  default_locale TEXT NOT NULL DEFAULT 'en',
  default_currency TEXT NOT NULL DEFAULT 'EUR',
  timezone TEXT NOT NULL DEFAULT 'UTC',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  email_verified_at TEXT,
  status TEXT NOT NULL DEFAULT 'pending_verification' CHECK (status IN ('pending_verification','active','locked','deleted')),
  preferred_locale TEXT NOT NULL DEFAULT 'en',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workspace_memberships (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','admin','member','billing')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('invited','active','revoked')),
  created_at TEXT NOT NULL,
  UNIQUE (workspace_id, user_id)
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT
);

CREATE TABLE IF NOT EXISTS email_verification_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_rate_limits (
  identifier_hash TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  window_started_at TEXT NOT NULL,
  blocked_until TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS subscription_plans (
  plan_code TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  currency TEXT NOT NULL CHECK (currency IN ('EUR','CHF','GBP')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
  billing_interval TEXT NOT NULL DEFAULT 'month' CHECK (billing_interval = 'month'),
  trial_days INTEGER NOT NULL DEFAULT 7 CHECK (trial_days = 7),
  agent_limit INTEGER NOT NULL CHECK (agent_limit IN (2,6)),
  monthly_usage_limit INTEGER NOT NULL DEFAULT 0 CHECK (monthly_usage_limit >= 0),
  commission_enabled INTEGER NOT NULL DEFAULT 0 CHECK (commission_enabled IN (0,1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workspace_subscriptions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  plan_code TEXT NOT NULL REFERENCES subscription_plans(plan_code),
  provider TEXT NOT NULL DEFAULT 'stripe' CHECK (provider = 'stripe'),
  provider_customer_id TEXT UNIQUE,
  provider_subscription_id TEXT UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('trialing','active','past_due','canceled','incomplete','unpaid')),
  currency TEXT NOT NULL CHECK (currency IN ('EUR','CHF','GBP')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
  trial_start TEXT,
  trial_end TEXT,
  current_period_start TEXT,
  current_period_end TEXT,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0 CHECK (cancel_at_period_end IN (0,1)),
  canceled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS billing_webhook_events (
  provider_event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  processed_at TEXT,
  processing_status TEXT NOT NULL DEFAULT 'received' CHECK (processing_status IN ('received','processed','failed')),
  error_message TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS usage_events (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  agent_name TEXT NOT NULL,
  event_type TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 0),
  estimated_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (estimated_cost_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'EUR' CHECK (currency IN ('EUR','CHF','GBP')),
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('success','denied','failure')),
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

-- Existing legacy records remain unassigned until a reviewed migration assigns an owner.
-- Application queries for customer workspaces must always filter by the authenticated tenant_id.
ALTER TABLE products ADD COLUMN tenant_id TEXT REFERENCES workspaces(id);
ALTER TABLE tasks ADD COLUMN tenant_id TEXT REFERENCES workspaces(id);
ALTER TABLE research_items ADD COLUMN tenant_id TEXT REFERENCES workspaces(id);
ALTER TABLE campaigns ADD COLUMN tenant_id TEXT REFERENCES workspaces(id);
ALTER TABLE finance_entries ADD COLUMN tenant_id TEXT REFERENCES workspaces(id);
ALTER TABLE agent_runs ADD COLUMN tenant_id TEXT REFERENCES workspaces(id);

CREATE INDEX IF NOT EXISTS idx_memberships_user ON workspace_memberships(user_id, status);
CREATE INDEX IF NOT EXISTS idx_memberships_workspace ON workspace_memberships(workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_sessions_user_expiry ON auth_sessions(user_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_email_verify_user_expiry ON email_verification_tokens(user_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_password_reset_user_expiry ON password_reset_tokens(user_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_subscriptions_workspace ON workspace_subscriptions(workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_usage_workspace_created ON usage_events(workspace_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_workspace_created ON audit_events(workspace_id, created_at);
CREATE INDEX IF NOT EXISTS idx_products_tenant_created ON products(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_tasks_tenant_status ON tasks(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_research_tenant_collected ON research_items(tenant_id, collected_at);
CREATE INDEX IF NOT EXISTS idx_campaigns_tenant_created ON campaigns(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_finance_tenant_date ON finance_entries(tenant_id, entry_date);
CREATE INDEX IF NOT EXISTS idx_agent_runs_tenant_created ON agent_runs(tenant_id, created_at);

-- EUR baseline prices approved by the product owner. Local CHF/GBP price books require
-- explicit review and must not be generated by silently converting these amounts.
INSERT OR IGNORE INTO subscription_plans
(plan_code, display_name, currency, amount_minor, billing_interval, trial_days, agent_limit, monthly_usage_limit, commission_enabled, active, created_at, updated_at)
VALUES
('starter_eur','Starter','EUR',990,'month',7,2,0,0,1,datetime('now'),datetime('now')),
('pro_eur','Pro','EUR',1990,'month',7,6,0,0,1,datetime('now'),datetime('now')),
('business_eur','Business','EUR',3990,'month',7,6,0,0,1,datetime('now'),datetime('now'));
