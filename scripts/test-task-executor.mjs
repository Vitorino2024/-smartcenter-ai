import { strict as assert } from "node:assert";
import { executeStagingTasks } from "../cloudflare/task-executor.js";

class FakeDB {
  constructor(tasks = []) {
    this.tasks = tasks.map(t => ({ status: "pending", scheduled_at: null, attempt_count: 0, lease_expires_at: null, lease_token: null, ...t }));
    this.runs = [];
    this.counts = { products: 2, research_items: 3, campaigns: 1, finance_entries: 4 };
    this.onFirst = null;
    this.failCompletedLog = false;
  }
  prepare(sql) {
    const db = this;
    let values = [];
    return {
      bind(...args) { values = args; return this; },
      async all() {
        if (sql.includes("SELECT id, title FROM tasks WHERE status = 'running'")) {
          assert.equal(values.length, 3, "consulta de tarefas esgotadas deve receber exatamente 3 parâmetros");
          return { results: db.tasks.filter(t => t.status === "running" && t.attempt_count >= values[0] &&
            (t.lease_expires_at == null || t.lease_expires_at <= values[1])).slice(0, values[2]) };
        }
        if (sql.includes("SELECT id, title, description, attempt_count FROM tasks")) {
          const onlyId = sql.includes("WHERE id = ?");
          const offset = onlyId ? 1 : 0;
          const rows = db.tasks.filter(t => (!onlyId || t.id === values[0]) &&
            t.attempt_count < values[offset] &&
            (t.scheduled_at == null || t.scheduled_at <= values[offset + 1]) &&
            (t.status === "pending" || (t.status === "running" &&
              (t.lease_expires_at == null || t.lease_expires_at <= values[offset + 2]))));
          return { results: rows.sort((a,b) => a.id-b.id).slice(0, onlyId ? 1 : values[3]) };
        }
        throw new Error("Consulta all não reconhecida: " + sql);
      },
      async first() {
        const table = sql.match(/FROM (products|tasks|research_items|campaigns|finance_entries)/)?.[1];
        if (!table) throw new Error("Consulta first não reconhecida: " + sql);
        if (db.onFirst) await db.onFirst();
        return { n: table === "tasks" ? db.tasks.length : (db.counts[table] ?? 0) };
      },
      async run() {
        if (sql.startsWith("UPDATE tasks SET status = 'running'")) {
          const t = db.tasks.find(x => x.id === values[2]);
          if (!t || t.attempt_count >= values[3] || (t.scheduled_at != null && t.scheduled_at > values[4]) ||
            !(t.status === "pending" || (t.status === "running" &&
              (t.lease_expires_at == null || t.lease_expires_at <= values[5]))))
            return { meta: { changes: 0 } };
          t.status = "running"; t.attempt_count += 1;
          t.lease_expires_at = values[0]; t.lease_token = values[1];
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("INSERT INTO agent_runs")) {
          if (db.failCompletedLog && sql.includes("'completed'")) throw new Error("Falha simulada ao gravar histórico");
          let allowed = true;
          if (sql.includes("WHERE EXISTS")) {
            const id = values[values.length - 3];
            const token = values[values.length - 2];
            const now = values[values.length - 1];
            const t = db.tasks.find(x => x.id === id);
            if (sql.includes("'needs_review'")) {
              const reviewId = values[5], maxAttempts = values[6], reviewNow = values[7];
              const reviewTask = db.tasks.find(x => x.id === reviewId);
              allowed = Boolean(reviewTask && reviewTask.attempt_count < maxAttempts &&\n                (reviewTask.scheduled_at == null || reviewTask.scheduled_at <= reviewNow) &&
                (reviewTask.status === "pending" || (reviewTask.status === "running" &&
                  (reviewTask.lease_expires_at == null || reviewTask.lease_expires_at <= reviewNow))));
            } else if (sql.includes("attempt_count >= ?")) {
              allowed = Boolean(t && t.status === "running" && t.attempt_count >= values[values.length - 2] &&
                (t.lease_expires_at == null || t.lease_expires_at <= now));
            } else {
              allowed = Boolean(t && t.status === "running" && t.lease_token === token &&
                t.lease_expires_at > now);
            }
          }
          if (allowed) {
            const exhaustedInsert = sql.includes("SELECT 'scheduler'");
            db.runs.push({
              agent_name: exhaustedInsert || sql.includes("'needs_review'") ? "scheduler" : values[0],
              task: exhaustedInsert ? values[0] : sql.includes("'needs_review'") ? values[0] : values[1],
              status: sql.includes("'completed'") ? "completed" : sql.includes("'needs_review'") ? "needs_review" : "failed",
              result: exhaustedInsert ? values[1] : sql.includes("'needs_review'") ? values[1] : values[2]
            });
          }
          return { meta: { changes: allowed ? 1 : 0 } };
        }
        if (sql.startsWith("UPDATE tasks SET status = 'completed'")) {
          const t = db.tasks.find(x => x.id === values[1]);
          const ok = Boolean(t && t.status === "running" && t.lease_token === values[2] && t.lease_expires_at > values[3]);
          if (ok) { t.status = "completed"; t.executed_at = values[0]; t.lease_expires_at = null; t.lease_token = null; }
          return { meta: { changes: ok ? 1 : 0 } };
        }
        if (sql.startsWith("UPDATE tasks SET status = 'needs_review'")) {
          const t = db.tasks.find(x => x.id === values[0]);
          const ok = Boolean(t && t.attempt_count < values[1] &&
            (t.scheduled_at == null || t.scheduled_at <= values[2]) &&
            (t.status === "pending" || (t.status === "running" &&
              (t.lease_expires_at == null || t.lease_expires_at <= values[3]))));
          if (ok) { t.status = "needs_review"; t.lease_expires_at = null; t.lease_token = null; }
          return { meta: { changes: ok ? 1 : 0 } };
        }
        if (/^UPDATE tasks SET status = '(failed|pending)'/.test(sql)) {
          const exhausted = sql.includes("attempt_count >=");
          const t = db.tasks.find(x => x.id === values[0]);
          const ok = exhausted
            ? Boolean(t && t.status === "running" && t.attempt_count >= values[1] &&
              (t.lease_expires_at == null || t.lease_expires_at <= values[2]))
            : Boolean(t && t.status === "running" && t.lease_token === values[1] && t.lease_expires_at > values[2]);
          if (ok) { t.status = sql.includes("SET status = 'pending'") ? "pending" : "failed"; t.lease_expires_at = null; t.lease_token = null; }
          return { meta: { changes: ok ? 1 : 0 } };
        }
        throw new Error("Comando run não reconhecido: " + sql);
      }
    };
  }
  async batch(statements) {
    const snapshotTasks = structuredClone(this.tasks);
    const snapshotRuns = structuredClone(this.runs);
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      return results;
    } catch (error) {
      this.tasks = snapshotTasks;
      this.runs = snapshotRuns;
      throw error;
    }
  }
}

const db = new FakeDB([
  { id: 1, title: "AUDITORIA: conferir cadastros", description: "" },
  { id: 2, title: "RELATORIO: resumo operacional", description: "" },
  { id: 3, title: "Publicar campanha no Instagram", description: "" }
]);
const out = await executeStagingTasks(db, "2026-12-20T12:00:00.000Z");
assert.equal(out.find(x => x.id === 1).status, "completed");
assert.equal(out.find(x => x.id === 2).status, "completed");
assert.equal(out.find(x => x.id === 3).status, "needs_review");
assert.equal(db.tasks.find(x => x.id === 3).status, "needs_review");
assert.equal(db.runs.length, 3);
assert.equal(JSON.parse(db.runs[0].result).type, "audit");
assert.equal(JSON.parse(db.runs[1].result).type, "report");
assert.equal(db.runs[2].status, "needs_review");
assert.deepEqual(await executeStagingTasks(db, "2026-12-20T12:00:00.000Z"), []);
assert.equal(db.runs.length, 3);
console.log("PASS: auditoria e relatório executados; comando não permitido encaminhado uma única vez para revisão.");

const concurrent = new FakeDB([{ id: 4, title: "AUDITORIA: concorrência", description: "" }]);
const [a, b] = await Promise.all([
  executeStagingTasks(concurrent, "2026-12-20T12:00:00.000Z"),
  executeStagingTasks(concurrent, "2026-12-20T12:00:00.000Z")
]);
assert.equal(concurrent.runs.length, 1);
assert.equal([...a, ...b].filter(x => x.status === "completed").length, 1);
console.log("PASS: duas execuções concorrentes não duplicaram a tarefa.");

const failingLog = new FakeDB([{ id: 5, title: "AUDITORIA: falha no histórico", description: "" }]);
failingLog.failCompletedLog = true;
const failed = await executeStagingTasks(failingLog, "2026-12-20T12:00:00.000Z");
assert.equal(failed[0].status, "retry_scheduled");
assert.equal(failingLog.tasks[0].status, "pending");
assert.equal(failingLog.tasks[0].attempt_count, 1);
assert.equal(failingLog.runs.some(run => run.status === "completed"), false);
assert.equal(failingLog.runs.some(run => run.status === "failed"), true);
console.log("PASS: falha ao gravar histórico não deixa tarefa marcada como concluída.");

const recovered = new FakeDB([{ id: 6, title: "AUDITORIA: recuperar tarefa", status: "running", attempt_count: 1, lease_expires_at: "2026-12-20T11:59:00.000Z", lease_token: "old-token" }]);
const recoveredOut = await executeStagingTasks(recovered, "2026-12-20T12:00:00.000Z");
assert.equal(recoveredOut[0].status, "completed");
assert.equal(recovered.tasks[0].attempt_count, 2);
assert.equal(recovered.tasks[0].lease_expires_at, null);
assert.equal(recovered.tasks[0].lease_token, null);
console.log("PASS: tarefa com lease expirado foi recuperada com novo token.");

const exhausted = new FakeDB([{ id: 7, title: "AUDITORIA: limite atingido", status: "running", attempt_count: 3, lease_expires_at: "2026-12-20T11:00:00.000Z", lease_token: "expired-token" }]);
const exhaustedOut = await executeStagingTasks(exhausted, "2026-12-20T12:00:00.000Z");
assert.equal(exhaustedOut[0].status, "failed");
assert.equal(exhausted.tasks[0].status, "failed");
assert.equal(exhausted.tasks[0].lease_token, null);
assert.equal(exhausted.runs.filter(run => run.status === "failed").length, 1);
console.log("PASS: tarefa que esgotou tentativas é encerrada como falha e registrada.");

const legacy = new FakeDB([{ id: 8, title: "AUDITORIA: tarefa antiga", status: "running", attempt_count: 0, lease_expires_at: null }]);
const legacyOut = await executeStagingTasks(legacy, "2026-12-20T12:00:00.000Z");
assert.equal(legacyOut[0].status, "completed");
assert.equal(legacy.tasks[0].attempt_count, 1);
console.log("PASS: tarefa antiga sem lease também pode ser recuperada.");

const futureScheduled = new FakeDB([{ id: 10, title: "AUDITORIA: ainda não agendada", scheduled_at: "2026-12-20T12:15:00.000Z" }]);
const futureOut = await executeStagingTasks(futureScheduled, "2026-12-20T12:00:00.000Z");
assert.equal(futureOut.length, 0);
assert.equal(futureScheduled.tasks[0].status, "pending");
const dueOut = await executeStagingTasks(futureScheduled, "2026-12-20T12:15:00.000Z");
assert.equal(dueOut[0].status, "completed");
console.log("PASS: tarefas agendadas no futuro aguardam até o horário definido.");

const isolatedAudit = new FakeDB([
  { id: 11, title: "AUDITORIA: outra tarefa esgotada", status: "running", attempt_count: 3, lease_expires_at: "2026-12-20T11:00:00.000Z", lease_token: "expired-token" },
  { id: 12, title: "AUDITORIA: executar somente esta", description: "" }
]);
const isolatedOut = await executeStagingTasks(isolatedAudit, "2026-12-20T12:00:00.000Z", 12);
assert.equal(isolatedOut.length, 1);
assert.equal(isolatedOut[0].id, 12);
assert.equal(isolatedOut[0].status, "completed");
assert.equal(isolatedAudit.tasks.find(t => t.id === 11).status, "running");
assert.equal(isolatedAudit.runs.some(run => run.task === "AUDITORIA: outra tarefa esgotada"), false);
console.log("PASS: execução manual de uma tarefa não altera tarefas esgotadas não relacionadas.");

const stolen = new FakeDB([{ id: 9, title: "AUDITORIA: posse perdida", description: "" }]);
stolen.onFirst = async () => {
  const task = stolen.tasks[0];
  if (task.status === "running" && task.lease_token) {
    task.attempt_count += 1;
    task.lease_token = "new-owner-token";
    task.lease_expires_at = "2026-12-20T12:10:00.000Z";
  }
};
const stolenOut = await executeStagingTasks(stolen, "2026-12-20T12:00:00.000Z");
assert.equal(stolenOut[0].status, "lease_lost");
assert.equal(stolen.tasks[0].status, "running");
assert.equal(stolen.tasks[0].lease_token, "new-owner-token");
assert.equal(stolen.runs.some(run => run.status === "completed"), false);
console.log("PASS: execução antiga não finaliza tarefa reivindicada por outro worker.");
