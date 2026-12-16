import test from "node:test";
import assert from "node:assert/strict";
import { executeReadOnlyTask, validateTask } from "../task-executor.js";

function fakeDb({ first, all, fail = false }) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      calls.push(sql);
      return {
        async first() {
          if (fail) throw new Error("private database detail");
          return first;
        },
        async all() {
          if (fail) throw new Error("private database detail");
          return { results: all || [] };
        }
      };
    }
  };
}

test("accepts only known task types and positive integer IDs", () => {
  assert.equal(validateTask({ id: 1, type: "catalog_count" }).ok, true);
  assert.equal(validateTask({ id: 0, type: "catalog_count" }).error, "invalid_task_id");
  assert.equal(validateTask({ id: 1, type: "publish_campaign" }).error, "unsupported_task_type");
});

test("rejects free-form payloads and oversized payloads", () => {
  assert.equal(validateTask({ id: 1, type: "catalog_count", payload: { instruction: "do anything" } }).error,
    "unexpected_payload_fields");
  assert.equal(validateTask({ id: 1, type: "catalog_count", payload: { x: "a".repeat(3000) } }).error,
    "payload_too_large");
});

test("system health check performs only SELECT and returns online", async () => {
  const db = fakeDb({ first: { ok: 1 } });
  const result = await executeReadOnlyTask({ id: 1, type: "system_health_check" }, db);
  assert.deepEqual(result, { ok: true, status: "completed", result: { database: "online" } });
  assert.deepEqual(db.calls, ["SELECT 1 AS ok"]);
});

test("catalog count performs a read-only count", async () => {
  const db = fakeDb({ first: { count: 12 } });
  const result = await executeReadOnlyTask({ id: 2, type: "catalog_count" }, db);
  assert.deepEqual(result.result, { product_count: 12 });
  assert.match(db.calls[0], /^SELECT COUNT\(\*\) AS count FROM products$/);
});

test("finance summary groups totals without changing entries", async () => {
  const db = fakeDb({ all: [
    { type: "expense", currency: "EUR", entries: 2, total: 14.5 },
    { type: "sale", currency: "EUR", entries: 1, total: 30 }
  ] });
  const result = await executeReadOnlyTask({ id: 3, type: "finance_summary" }, db);
  assert.equal(result.status, "completed");
  assert.equal(result.result.groups.length, 2);
  assert.match(db.calls[0], /^SELECT type, currency, COUNT\(\*\)/);
  assert.doesNotMatch(db.calls[0], /^\s*(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER)\b/i);
});

test("database errors are sanitized", async () => {
  const db = fakeDb({ fail: true });
  const result = await executeReadOnlyTask({ id: 4, type: "catalog_count" }, db);
  assert.deepEqual(result, { ok: false, status: "failed", error: "database_query_failed" });
  assert.doesNotMatch(JSON.stringify(result), /private database detail/);
});

test("invalid database values never report success", async () => {
  const db = fakeDb({ first: { count: -5 } });
  const result = await executeReadOnlyTask({ id: 5, type: "catalog_count" }, db);
  assert.equal(result.status, "failed");
});
