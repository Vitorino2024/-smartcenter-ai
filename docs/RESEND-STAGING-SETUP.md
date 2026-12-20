# SmartCenter AI — Resend email setup (staging only)

Status: adapter implemented and unit-tested; provider account and DNS verification are not complete.
Do not treat email delivery as live until the domain is verified in Resend and an end-to-end message is received.

## Current staging configuration
- Cloudflare Worker: `smartcenter-ai-staging`
- Secret already added by the owner in the Cloudflare **Previews Base** environment: `RESEND_API_KEY`
- Production was not changed.
- Email adapter: `cloudflare/email-service.js`
- Test: `scripts/test-email-service.mjs`

## Required additional Worker variables
Configure these only in the staging/preview environment after the sender domain is verified:
- `EMAIL_FROM`: a sender identity authorized by Resend, e.g. `SmartCenter <no-reply@smartcenter.it>`.
- `APP_PUBLIC_URL`: the actual HTTPS origin that will host the account verification and password reset pages. Do not guess this value; the current public dashboard origin and the eventual SaaS app origin must be confirmed.

## Domain/DNS verification
The domain `smartcenter.it` was added to Resend in the Ireland region. Resend displayed:
- TXT `resend._domainkey` (DKIM)
- CNAME `resend`
- CNAME `send`
- TXT `_dmarc` (recommended)

The mobile screenshots clipped the full DNS content values. Do not reconstruct or invent them.
The Cloudflare account currently shows no website zone under Domains → Overview. Therefore, the authoritative DNS host has not been established. Do not add a new zone, change nameservers, or edit DNS until the authoritative provider is identified and existing records are reviewed.

To identify the DNS host, inspect the domain's authoritative nameservers through the .it registry/WHOIS or a trusted DNS lookup, then access that provider's DNS zone. Registrar and DNS host may differ.

Do not enable Resend receiving; only outbound transactional sending is in scope.
Do not use Resend Auto Configure until the correct DNS account/zone and the impact on existing records have been reviewed.

## Adapter functions
- `sendVerificationEmail(env, {to, token})`
- `sendPasswordResetEmail(env, {to, token})`

These functions send messages only when called by an authentication flow. They do not create accounts, validate tokens, or host the `/verify-email` and `/reset-password` pages. Those flows must be implemented and tested before production use.

## Safety
- Never put `RESEND_API_KEY` in Git, frontend code, screenshots, or chat.
- Never configure the secret in Production as part of this staging task.
- No production Worker deployment, D1 migration, DNS change, or paid subscription is authorized by this setup.
