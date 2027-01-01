'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const worker = fs.readFileSync(path.join(root, 'cloudflare', 'worker.js'), 'utf8');
const executor = fs.readFileSync(path.join(root, 'cloudflare', 'task-executor.js'), 'utf8');
const migration = fs.readFileSync(path.join(root, 'cloudflare', 'migrations', '0006_task_execution_leases.sql'), 'utf8');

test('Worker scheduled handler imports and invokes the deterministic executor', () => {
  assert.match(worker, /import\s+\{\s*executeStagingTasks\s*\}\s+from\s+["']\.\/task-executor\.js["']/);
  assert.match(worker, /async scheduled\(controller, env, ctx\)/);
  assert.match(worker, /await executeStagingTasks\(env\.DB, startedAt\)/);
  assert.match(worker, /Ciclo de tarefas determinístico/);
});

test('task executor restricts commands and bounds retries and work per cycle', () => {
  assert.match(executor, /MAX_TASKS_PER_RUN\s*=\s*5/);
  assert.match(executor, /TASK_LEASE_MS\s*=\s*5\s*\*\s*60\s*\*\s*1000/);
  assert.match(executor, /MAX_TASK_ATTEMPTS\s*=\s*3/);
  assert.match(executor, /startsWith\("RELATORIO:"\)/);
  assert.match(executor, /startsWith\("AUDITORIA:"\)/);
  assert.match(executor, /Comando fora da lista permitida/);
  assert.doesNotMatch(executor, /fetch\s*\(/);
});

test('task lease migration is additive and provides safe retry defaults', () => {
  assert.match(migration, /ALTER TABLE tasks ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0/);
  assert.match(migration, /ALTER TABLE tasks ADD COLUMN lease_expires_at TEXT/);
  assert.match(migration, /ALTER TABLE tasks ADD COLUMN lease_token TEXT/);
  assert.match(migration, /CREATE INDEX IF NOT EXISTS idx_tasks_lease_status/);
});
