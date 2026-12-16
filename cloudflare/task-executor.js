/**
 * SmartCenter AI — isolated, read-only task handlers.
 * Not wired into the Worker or Cron. No network calls and no writes.
 */

const MAX_PAYLOAD_BYTES = 2048;

export function validateTask(task) {
  if (!task || typeof task !== "object" || Array.isArray(task)) {
    return { ok: false, error: "invalid_task" };
  }
  if (!Number.isInteger(task.id) || task.id <= 0) {
    return { ok: false, error: "invalid_task_id" };
  }
  if (typeof task.type !== "string" ||
      !["system_health_check", "catalog_count", "finance_summary"].includes(task.type)) {
    return { ok: false, error: "unsupported_task_type" };
  }
  const payload = task.payload ?? {};
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false, error: "invalid_payload" };
  }
  if (new TextEncoder().encode(JSON.stringify(payload)).length > MAX_PAYLOAD_BYTES) {
    return { ok: false, error: "payload_too_large" };
  }
  if (Object.keys(payload).length !== 0) {
    return { ok: false, error: "unexpected_payload_fields" };
  }
  return { ok: true, task: { id: task.id, type: task.type, payload } };
}

export async function executeReadOnlyTask(task, db) {
  const checked = validateTask(task);
  if (!checked.ok) {
    return { ok: false, status: "rejected", error: checked.error };
  }
  if (!db || typeof db.prepare !== "function") {
    return { ok: false, status: "failed", error: "database_unavailable" };
  }

  try {
    if (checked.task.type === "system_health_check") {
      const row = await db.prepare("SELECT 1 AS ok").first();
      if (Number(row?.ok) !== 1) {
        return { ok: false, status: "failed", error: "health_check_failed" };
      }
      return { ok: true, status: "completed", result: { database: "online" } };
    }

    if (checked.task.type === "catalog_count") {
      const row = await db.prepare("SELECT COUNT(*) AS count FROM products").first();
      const count = Number(row?.count);
      if (!Number.isSafeInteger(count) || count < 0) {
        return { ok: false, status: "failed", error: "invalid_database_result" };
      }
      return { ok: true, status: "completed", result: { product_count: count } };
    }

    const rows = await db.prepare(
      "SELECT type, currency, COUNT(*) AS entries, SUM(amount) AS total FROM finance_entries GROUP BY type, currency ORDER BY currency, type"
    ).all();
    const groups = (rows?.results || []).map(row => {
      const entries = Number(row.entries);
      const total = Number(row.total ?? 0);
      if (!Number.isSafeInteger(entries) || entries < 0 || !Number.isFinite(total)) {
        throw new Error("invalid_database_result");
      }
      return {
        type: String(row.type || ""),
        currency: String(row.currency || ""),
        entries,
        total
      };
    });
    return { ok: true, status: "completed", result: { groups } };
  } catch (error) {
    const message = error?.message === "invalid_database_result"
      ? "invalid_database_result"
      : "database_query_failed";
    return { ok: false, status: "failed", error: message };
  }
}
