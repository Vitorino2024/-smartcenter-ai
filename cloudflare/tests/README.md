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
