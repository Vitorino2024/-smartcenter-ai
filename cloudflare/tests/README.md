# Isolated task executor tests

This directory tests the pure read-only handler module without connecting to Cloudflare, D1, the live Worker, or external services.

## Run locally

Requires Node.js 18 or newer:

```sh
node --test
```

The test module uses only Node's built-in test runner. No dependencies or API keys are required.

## Scope and limitations

- These tests cover input validation and three read-only handler functions.
- They use a fake D1-compatible interface; they do not prove compatibility with the production D1 database.
- The module is not imported by `worker.js`, not scheduled by Cron, and cannot claim or update tasks.
- There is no migration in this branch.
- Do not deploy this module or enable production task processing based only on these tests.


## CI validation — 2026-12-16

GitHub Actions run `49925480298` completed successfully on the pull request merge commit. All 7 tests passed and 0 failed. This validates the module against the fake D1 interface only; it does not validate Cloudflare D1 or production deployment.

Run details: https://github.com/Vitorino2024/-smartcenter-ai/actions/runs/49925480298

## Next validation boundary

The next stage requires a separate disposable Cloudflare D1 database. Do not point tests at `smartcenter-db`. Before creating or connecting that database, prepare a schema that reproduces the observed production columns and defaults, review it, and confirm the exact database name and binding. The production database must remain untouched.
