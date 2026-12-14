# Production readiness audit — SmartCenter AI

This branch is a safety/audit step. It does not change the live Worker, GitHub Pages site, D1 schema, or production records.

## Confirmed from the current production Worker source supplied for review

- The scheduled handler inserts a scheduler row into `agent_runs`.
- That handler does not read or process rows from `tasks`.
- `/api/command` calls the OpenAI Responses API using `env.OPENAI_API_KEY`.
- `/api/status` and `/api/command` have no application authentication in the supplied v5 source.
- The current frontend's main branch stores its records in browser `localStorage`; it is not connected to the D1 API.

## Required before implementing a production task runner

1. Run the read-only SQL in `cloudflare/diagnostics/inspect-production-d1.sql`.
2. Save/export a D1 backup before any schema change.
3. Compare exact production column definitions and status values with the proposed Worker.
4. Define task types and permitted actions. A generic natural-language task must not be marked completed unless its work was actually performed.
5. Add bounded processing, concurrency protection/atomic claiming, retry limits, failure logging, and idempotency before enabling scheduled task consumption.
6. Secure all data-changing and data-reading API routes with authentication. CORS is not authentication.
7. Integrate the frontend only after API contract and authentication tests pass.

## Cost and external-action policy

- No paid AI call is made by this audit branch.
- Do not enable OpenAI calls until the account has available credits and the user has explicitly approved the budget.
- Product research, publishing, purchases, payments, and affiliate actions require verified official integrations and explicit authorization. Do not simulate these actions.

## Deployment status

Nothing in this branch is deployed. Do not merge or deploy it as a production Worker. It is an audit aid to establish the exact production schema before writing compatible code.
