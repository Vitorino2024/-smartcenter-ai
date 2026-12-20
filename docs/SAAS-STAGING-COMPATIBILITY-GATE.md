# SaaS staging compatibility gate

Status: required before any SaaS Worker deployment.

## Current incompatibility

The existing `cloudflare/staging-worker-v7.js` and `cloudflare/worker.js` are single-admin dashboard APIs. Their signed token has only a generic `dashboard` scope, and their data endpoints read and write shared tables without an authenticated workspace identifier.

The SaaS migration adds `tenant_id` columns and workspace/user tables, but does not make those existing endpoints tenant-safe. Applying the migration and then deploying either existing Worker would leave records unassigned and would not provide customer isolation.

## Hard deployment gate

Do not apply `0002_saas_foundation.sql` to any Cloudflare D1 database and do not deploy the existing Worker as a multi-tenant SaaS.

Before staging activation, a new SaaS Worker must:
1. Register users with secure password hashing and email verification.
2. Issue opaque, revocable sessions stored as token hashes in D1.
3. Enforce login throttling and one-time, expiring password reset and email verification tokens.
4. Resolve the active workspace from authenticated membership, never from a client-supplied tenant ID.
5. Apply workspace filtering to every read, insert, update, delete, report, and background task.
6. Enforce owner/admin/member/billing roles and server-side plan entitlements.
7. Keep legacy rows unassigned until a reviewed owner-workspace backfill is approved.
8. Pass automated cross-tenant access tests before any staging deployment.

## Current safe state

- SaaS work is isolated on branch `saas-foundation-plan`.
- The production Worker and production D1 remain untouched.
- No D1 migration has been applied.
- No Stripe integration or live payment configuration exists.
- Paid AI remains disabled; no API spend is enabled.

## Required test cases

- Tenant A cannot list, read, modify, or delete Tenant B records.
- Missing, expired, revoked, or malformed sessions are denied.
- A user without active membership cannot access a workspace.
- A member cannot perform owner/admin/billing-only actions.
- Legacy rows with NULL `tenant_id` are never exposed to customer workspaces.
- Scheduled jobs process only records belonging to their tenant.
- Replayed verification/reset tokens cannot be reused.
