import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const executor = readFileSync("cloudflare/task-executor.js", "utf8");
const stagingWorker = readFileSync("cloudflare/staging-worker-v7.js", "utf8");
const mainWorker = readFileSync("cloudflare/worker.js", "utf8");

function verifyExecutor(source, label) {
  assert.match(source, /MAX_TASKS_PER_RUN\s*=\s*5/, label + ": cycle cap must remain five");
  assert.match(source, /MAX_TASK_ATTEMPTS\s*=\s*3/, label + ": attempt cap must remain three");
  assert.equal((source.match(/SELECT id, title, description, attempt_count FROM tasks WHERE/g) || []).length, 2,
    label + ": both scheduler and targeted task queries must load attempt_count");
  assert.match(source, /const retryStatus = \(Number\(task\.attempt_count \|\| 0\) \+ 1\) >= MAX_TASK_ATTEMPTS \? "failed" : "pending"/,
    label + ": transient failures must retry and the final attempt must fail");
  assert.match(source, /lease_token = \? AND lease_expires_at > \?/,
    label + ": finalization must be protected by a live lease token");
  assert.match(source, /"retry_scheduled"/, label + ": retry state must be observable");
  assert.match(source, /"needs_review"/, label + ": unsupported tasks must be routed to manual review");
  assert.match(source, /SET status = 'needs_review'/, label + ": unsupported tasks must leave the automatic queue");
}

verifyExecutor(executor, "shared executor");
verifyExecutor(stagingWorker, "standalone staging Worker");
assert.match(mainWorker, /import \{ executeStagingTasks \} from "\.\/task-executor\.js"/,
  "main Worker must import the tested executor");
assert.match(mainWorker, /executeStagingTasks\(env\.DB, startedAt\)/,
  "main Worker scheduled handler must call the tested executor");
assert.match(stagingWorker, /executeStagingTasks\(env\.DB, now\)/,
  "standalone staging Worker scheduled handler must call its aligned executor");

console.log("PASS: main and standalone staging Workers preserve the tested executor safety and retry invariants.");
