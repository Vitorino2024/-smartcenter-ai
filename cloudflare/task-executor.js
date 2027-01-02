/**
 * SmartCenter AI — deterministic staging task executor.
 * No external network, no paid AI, no publishing, no financial actions.
 * Supported task titles: RELATORIO: ... and AUDITORIA: ...
 * Unknown tasks are moved to needs_review and never retried automatically.
 */
const MAX_TASKS_PER_RUN = 5;
const TASK_LEASE_MS = 5 * 60 * 1000;
const MAX_TASK_ATTEMPTS = 3;

function newLeaseToken() {
  if (!globalThis.crypto?.randomUUID) throw new Error("Secure UUID generation is unavailable.");
  return globalThis.crypto.randomUUID();
}

async function failExhaustedTasks(DB, now) {
  const exhausted = await DB.prepare(
    "SELECT id, title FROM tasks WHERE status = 'running' AND attempt_count >= ? AND (lease_expires_at IS NULL OR lease_expires_at <= ?) ORDER BY id ASC LIMIT ?"
  ).bind(MAX_TASK_ATTEMPTS, now, MAX_TASKS_PER_RUN).all();
  const results = [];
  for (const task of exhausted.results || []) {
    const reason = "Limite de tentativas automáticas atingido; requer revisão manual.";
    const finalized = await DB.batch([
      DB.prepare(
        "INSERT INTO agent_runs (agent_name, task, status, result, started_at, finished_at, created_at) SELECT 'scheduler', ?, 'failed', ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM tasks WHERE id = ? AND status = 'running' AND attempt_count >= ? AND (lease_expires_at IS NULL OR lease_expires_at <= ?))"
      ).bind(task.title, reason, now, now, now, task.id, MAX_TASK_ATTEMPTS, now),
      DB.prepare(
        "UPDATE tasks SET status = 'failed', lease_expires_at = NULL, lease_token = NULL WHERE id = ? AND status = 'running' AND attempt_count >= ? AND (lease_expires_at IS NULL OR lease_expires_at <= ?)"
      ).bind(task.id, MAX_TASK_ATTEMPTS, now)
    ]);
    if (finalized?.[1]?.meta?.changes > 0) results.push({ id: task.id, status: "failed", reason });
  }
  return results;
}

export async function executeStagingTasks(DB, now = new Date().toISOString(), onlyTaskId = null) {
  const results = onlyTaskId === null ? await failExhaustedTasks(DB, now) : [];
  const eligibleSql = "attempt_count < ? AND (scheduled_at IS NULL OR scheduled_at <= ?) AND (status = 'pending' OR (status = 'running' AND (lease_expires_at IS NULL OR lease_expires_at <= ?)))";
  const pending = onlyTaskId === null
    ? await DB.prepare(`SELECT id, title, description, attempt_count FROM tasks WHERE ${eligibleSql} ORDER BY id ASC LIMIT ?`)
        .bind(MAX_TASK_ATTEMPTS, now, now, MAX_TASKS_PER_RUN).all()
    : await DB.prepare(`SELECT id, title, description, attempt_count FROM tasks WHERE id = ? AND ${eligibleSql}`)
        .bind(onlyTaskId, MAX_TASK_ATTEMPTS, now, now).all();

  for (const task of pending.results || []) {
    const title = String(task.title || "");
    const kind = title.toUpperCase().startsWith("RELATORIO:") ? "report"
      : title.toUpperCase().startsWith("AUDITORIA:") ? "audit" : null;
    if (!kind) {
      const reason = "Comando fora da lista permitida; requer revisão manual.";
      const reviewed = await DB.batch([
        DB.prepare(
          "INSERT INTO agent_runs (agent_name, task, status, result, started_at, finished_at, created_at) SELECT 'scheduler', ?, 'needs_review', ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM tasks WHERE id = ? AND attempt_count < ? AND (scheduled_at IS NULL OR scheduled_at <= ?) AND (status = 'pending' OR (status = 'running' AND (lease_expires_at IS NULL OR lease_expires_at <= ?))))"
        ).bind(title, reason, now, now, now, task.id, MAX_TASK_ATTEMPTS, now, now),
        DB.prepare(
          "UPDATE tasks SET status = 'needs_review', lease_expires_at = NULL, lease_token = NULL WHERE id = ? AND attempt_count < ? AND (scheduled_at IS NULL OR scheduled_at <= ?) AND (status = 'pending' OR (status = 'running' AND (lease_expires_at IS NULL OR lease_expires_at <= ?)))"
        ).bind(task.id, MAX_TASK_ATTEMPTS, now, now)
      ]);
      results.push(reviewed?.[1]?.meta?.changes > 0
        ? { id: task.id, status: "needs_review", reason }
        : { id: task.id, status: "skipped", reason: "Tarefa alterada por outra execução; nenhuma mudança aplicada." });
      continue;
    }

    const leaseToken = newLeaseToken();
    const leaseExpiresAt = new Date(Date.parse(now) + TASK_LEASE_MS).toISOString();
    const claim = await DB.prepare(
      "UPDATE tasks SET status = 'running', attempt_count = attempt_count + 1, lease_expires_at = ?, lease_token = ? WHERE id = ? AND attempt_count < ? AND (scheduled_at IS NULL OR scheduled_at <= ?) AND (status = 'pending' OR (status = 'running' AND (lease_expires_at IS NULL OR lease_expires_at <= ?)))"
    ).bind(leaseExpiresAt, leaseToken, task.id, MAX_TASK_ATTEMPTS, now, now).run();
    if (!(claim.meta?.changes > 0)) {
      results.push({ id: task.id, status: "skipped", reason: "Tarefa já reivindicada por outra execução." });
      continue;
    }

    try {
      let result;
      if (kind === "audit") {
        const [products, tasks, research, campaigns, finance] = await Promise.all([
          DB.prepare("SELECT COUNT(*) AS n FROM products").first(),
          DB.prepare("SELECT COUNT(*) AS n FROM tasks").first(),
          DB.prepare("SELECT COUNT(*) AS n FROM research_items").first(),
          DB.prepare("SELECT COUNT(*) AS n FROM campaigns").first(),
          DB.prepare("SELECT COUNT(*) AS n FROM finance_entries").first()
        ]);
        result = JSON.stringify({ type: "audit", generated_at: now,
          counts: { products: products?.n ?? 0, tasks: tasks?.n ?? 0,
            research_items: research?.n ?? 0, campaigns: campaigns?.n ?? 0,
            finance_entries: finance?.n ?? 0 } });
      } else {
        const [products, research, campaigns, finance] = await Promise.all([
          DB.prepare("SELECT COUNT(*) AS n FROM products").first(),
          DB.prepare("SELECT COUNT(*) AS n FROM research_items").first(),
          DB.prepare("SELECT COUNT(*) AS n FROM campaigns").first(),
          DB.prepare("SELECT COUNT(*) AS n FROM finance_entries").first()
        ]);
        result = JSON.stringify({ type: "report", generated_at: now,
          summary: { products: products?.n ?? 0, research_items: research?.n ?? 0,
            campaigns: campaigns?.n ?? 0, finance_entries: finance?.n ?? 0 },
          note: "Relatório operacional baseado somente nos registros existentes no D1; não representa vendas ou tendências externas." });
      }

      // Both statements are transactional and gated by the exact unexpired lease token.
      const finalized = await DB.batch([
        DB.prepare(
          "INSERT INTO agent_runs (agent_name, task, status, result, started_at, finished_at, created_at) SELECT ?, ?, 'completed', ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM tasks WHERE id = ? AND status = 'running' AND lease_token = ? AND lease_expires_at > ?)"
        ).bind(kind === "audit" ? "auditor" : "reporter", title, result, now, now, now, task.id, leaseToken, now),
        DB.prepare(
          "UPDATE tasks SET status = 'completed', executed_at = ?, lease_expires_at = NULL, lease_token = NULL WHERE id = ? AND status = 'running' AND lease_token = ? AND lease_expires_at > ?"
        ).bind(now, task.id, leaseToken, now)
      ]);
      if (!(finalized?.[1]?.meta?.changes > 0)) {
        results.push({ id: task.id, status: "lease_lost", reason: "A execução perdeu a posse da tarefa; o resultado foi descartado." });
        continue;
      }
      results.push({ id: task.id, status: "completed", result: JSON.parse(result) });
    } catch (error) {
      const message = String(error?.message || "Erro interno").slice(0, 300);
      const retryStatus = (Number(task.attempt_count || 0) + 1) >= MAX_TASK_ATTEMPTS ? "failed" : "pending";
      const failed = await DB.batch([
        DB.prepare(
          "INSERT INTO agent_runs (agent_name, task, status, result, started_at, finished_at, created_at) SELECT ?, ?, 'failed', ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM tasks WHERE id = ? AND status = 'running' AND lease_token = ? AND lease_expires_at > ?)"
        ).bind(kind, title, message, now, now, now, task.id, leaseToken, now),
        DB.prepare(
          `UPDATE tasks SET status = '${retryStatus}', lease_expires_at = NULL, lease_token = NULL WHERE id = ? AND status = 'running' AND lease_token = ? AND lease_expires_at > ?`
        ).bind(task.id, leaseToken, now)
      ]);
      results.push(failed?.[1]?.meta?.changes > 0
        ? { id: task.id, status: retryStatus === "pending" ? "retry_scheduled" : "failed", reason: message }
        : { id: task.id, status: "lease_lost", reason: "A execução perdeu a posse da tarefa após um erro." });
    }
  }
  return results;
}
