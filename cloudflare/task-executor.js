/**
 * SmartCenter AI — deterministic staging task executor.
 * No external network, no paid AI, no publishing, no financial actions.
 * Supported task titles:
 *   RELATORIO: ...
 *   AUDITORIA: ...
 * Unknown tasks are left pending for manual review.
 */
const MAX_TASKS_PER_RUN = 5;
const TASK_LEASE_MS = 5 * 60 * 1000;
const MAX_TASK_ATTEMPTS = 3;

export async function executeStagingTasks(DB, now = new Date().toISOString()) {
  const pending = await DB.prepare(
    "SELECT id, title, description FROM tasks WHERE attempt_count < ? AND (status = 'pending' OR (status = 'running' AND (lease_expires_at IS NULL OR lease_expires_at <= ?))) ORDER BY id ASC LIMIT ?"
  ).bind(MAX_TASK_ATTEMPTS, now, MAX_TASKS_PER_RUN).all();

  const results = [];
  for (const task of pending.results || []) {
    const title = String(task.title || "");
    const kind = title.toUpperCase().startsWith("RELATORIO:")
      ? "report"
      : title.toUpperCase().startsWith("AUDITORIA:")
        ? "audit"
        : null;

    if (!kind) {
      results.push({ id: task.id, status: "pending", reason: "Comando fora da lista permitida; requer revisão." });
      continue;
    }

    // Atomic claim: only one concurrent Cron invocation can claim a pending task.
    const claim = await DB.prepare(
      "UPDATE tasks SET status = 'running', attempt_count = attempt_count + 1, lease_expires_at = ? WHERE id = ? AND attempt_count < ? AND (status = 'pending' OR (status = 'running' AND (lease_expires_at IS NULL OR lease_expires_at <= ?)))"
    ).bind(new Date(Date.parse(now) + TASK_LEASE_MS).toISOString(), task.id, MAX_TASK_ATTEMPTS, now).run();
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
        result = JSON.stringify({
          type: "audit", generated_at: now,
          counts: { products: products?.n ?? 0, tasks: tasks?.n ?? 0,
            research_items: research?.n ?? 0, campaigns: campaigns?.n ?? 0,
            finance_entries: finance?.n ?? 0 }
        });
      } else {
        const [products, research, campaigns, finance] = await Promise.all([
          DB.prepare("SELECT COUNT(*) AS n FROM products").first(),
          DB.prepare("SELECT COUNT(*) AS n FROM research_items").first(),
          DB.prepare("SELECT COUNT(*) AS n FROM campaigns").first(),
          DB.prepare("SELECT COUNT(*) AS n FROM finance_entries").first()
        ]);
        result = JSON.stringify({
          type: "report", generated_at: now,
          summary: { products: products?.n ?? 0, research_items: research?.n ?? 0,
            campaigns: campaigns?.n ?? 0, finance_entries: finance?.n ?? 0 },
          note: "Relatório operacional baseado somente nos registros existentes no D1; não representa vendas ou tendências externas."
        });
      }

      // D1 batch is transactional: a failed run-log insert cannot leave a completed task without history.
      const finalized = await DB.batch([
        DB.prepare(
          "INSERT INTO agent_runs (agent_name, task, status, result, started_at, finished_at, created_at) VALUES (?,?,?,?,?,?,?)"
        ).bind(kind === "audit" ? "auditor" : "reporter", title, "completed", result, now, now, now),
        DB.prepare(
          "UPDATE tasks SET status = 'completed', executed_at = ?, lease_expires_at = NULL WHERE id = ? AND status = 'running'"
        ).bind(now, task.id)
      ]);
      if (!(finalized?.[1]?.meta?.changes > 0)) throw new Error("Não foi possível confirmar a conclusão da tarefa.");
      results.push({ id: task.id, status: "completed", result: JSON.parse(result) });
    } catch (error) {
      const message = String(error?.message || "Erro interno").slice(0, 300);
      await DB.prepare(
        "UPDATE tasks SET status = 'failed', lease_expires_at = NULL WHERE id = ? AND status = 'running'"
      ).bind(task.id).run();
      await DB.prepare(
        "INSERT INTO agent_runs (agent_name, task, status, result, started_at, finished_at, created_at) VALUES (?,?,?,?,?,?,?)"
      ).bind(kind, title, "failed", message, now, now, now).run();
      results.push({ id: task.id, status: "failed", reason: message });
    }
  }
  return results;
}
