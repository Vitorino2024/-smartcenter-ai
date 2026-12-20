# SmartCenter AI — SaaS Foundation Plan

Status: approved product decisions; implementation not yet enabled.
Target branch: saas-foundation-plan
Production safety: no production Worker, production D1, or live payment configuration may be changed as part of this plan.

## 1. Approved commercial rules

- Billing model: monthly subscription only.
- Trial: 7 days, payment card required at signup; first subscription charge occurs after the trial.
- Plans: Starter €9.90/month; Pro €19.90/month; Business €39.90/month.
- Commission: optional only where explicitly included in a plan and accepted by the customer. Do not calculate or charge commission until attributable sales data and contractual rules are verifiable.
- Cancellation: customer must be able to cancel before trial end; show the exact first charge date, amount, currency, renewal cadence, and cancellation terms before confirmation.
- Prices above are the approved EUR baseline. Localized CHF/GBP prices and taxes must be configured and disclosed before offering paid plans in those markets; do not silently apply currency conversion.

## 2. Global product scope

Initial launch markets: Italy, Germany, France, Spain, Switzerland, and United Kingdom (including London). Architecture must support later countries without schema redesign.

Initial UI languages: Portuguese, English, Italian, German, French, Spanish. Add Romansh for Switzerland as a planned locale. Allow manual language selection and sensible browser-language detection. Agent output language must be selectable per workspace/campaign and must not assume that UI language equals target-market language.

Currencies: EUR, CHF, GBP initially; store monetary values as integer minor units plus ISO currency code. Never use floating point for money. Country, language, timezone, currency, tax treatment, and price book are separate settings.

## 3. Proposed SaaS architecture

- Tenant/workspace: each customer account owns its data.
- Users and memberships: authenticated users belong to one or more workspaces with explicit roles (owner, admin, member, billing).
- Entitlements: plan determines agent access, quotas, and feature flags on the server. Hiding UI controls is not authorization.
- Billing provider: Stripe Billing/Checkout in test mode first. Store Stripe customer/subscription identifiers, but never card numbers or CVC.
- Webhooks: verify Stripe signatures; handle duplicate and out-of-order events idempotently; derive access from trusted subscription state, not browser redirects.
- Subscription states: trialing, active, past_due, canceled, incomplete, unpaid. Define grace-period and access rules before implementation.
- Usage: record per-tenant usage and cost events; enforce per-tenant and global budget limits before paid AI calls.
- Audit: record security-sensitive actions, billing transitions, role changes, and agent actions.
- Privacy: tenant-scoped reads/writes, least privilege, data export/deletion workflows, retention policy, and GDPR readiness.

## 4. Agent permissions

- RADAR: collect market evidence with source and date; no unsupported trend claims.
- ATLAS: analyze products, prices, commissions, costs, and estimated margins; distinguish estimates from verified sales.
- COPY: prepare multilingual drafts.
- SOCIAL: sales and social-media assistant; may draft offers and follow-ups, but may not send, publish, contract, or charge without explicit permission.
- FINANCE: report and reconcile records; may not move money.
- NEXUS: coordinate workflows, monitor errors and usage; cannot bypass tenant or permission boundaries.

No agent may purchase, publish, send external messages, alter customer accounts, or move funds by default.

## 5. Implementation sequence

1. **Discovery and security design**: inspect existing staging schema and endpoints; define tenant model, roles, data migration strategy, trial lifecycle, cancellation, and entitlement matrix.
2. **Identity and tenant isolation**: implement registration, verified email, secure password handling, sessions, workspace membership, role checks, rate limits, and tenant-scoped data access.
3. **Plans and entitlements**: add server-side plan catalog and feature/usage limits. Seed the three approved EUR prices.
4. **Stripe test integration**: Checkout subscription with 7-day trial and card collection; signed webhook endpoint; customer portal; idempotent event ledger; test cards only.
5. **Trial and lifecycle tests**: trial start, successful first charge, failed payment, cancellation before trial end, cancellation after payment, renewal, refund, webhook replay, and subscription status recovery.
6. **Internationalization**: locale files, language selector, country/currency preferences, timezone handling, localized price books, and market-specific disclosures.
7. **Agent entitlements and quotas**: gate agent actions on server and apply per-tenant/global budget caps.
8. **Operational readiness**: privacy/terms, tax and invoicing review for Italy/EU/UK/Switzerland, monitoring, backups, incident response, and launch checklist.

## 6. Required safeguards

- Keep current production Worker and D1 untouched.
- Build and test only in a dedicated SaaS staging Worker and staging D1.
- Do not store secrets in Git; use Cloudflare secrets and Stripe test keys.
- Do not enable paid AI calls while the configured monthly cap is €10 or before a hard spending guard is tested.
- No live Stripe mode until the owner explicitly approves after test evidence is reviewed.
- No schema migration against existing databases until a backup and compatibility review are complete.
- Existing single-admin staging login is not multi-tenant authentication and must not be presented as such.

## 7. Definition of done for the first SaaS milestone

- A new customer can register and create an isolated workspace.
- Two different test tenants cannot read or modify each other's records.
- Owner/admin/member/billing permissions are enforced server-side.
- Plan entitlements and quotas are enforced server-side.
- Stripe test mode creates a 7-day card-backed trial and test subscription.
- Signed, idempotent webhooks correctly update subscription status.
- A customer can cancel and see the exact billing date and amount.
- Automated tests cover tenant isolation, billing lifecycle, webhook replay, and unauthorized access.
- Production remains unchanged.
