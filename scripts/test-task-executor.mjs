import { strict as assert } from "node:assert";
import { executeStagingTasks } from "../cloudflare/task-executor.js";

class FakeDB {
  constructor(tasks = []) {
    this.tasks = tasks.map(t => ({ status: "pending", attempt_count: 0, lease_expires_at: null, ...t }));
    this.runs = [];
    this.counts = { products: 2, research_items: 3, campaigns: 1, finance_entries: 4 };
  }
  prepare(sql) {
    const db = this;
    let values = [];
    return {
      bind(...args) { values = args; return this; },
      async all() {
        if (sql.includes("SELECT id, title, description FROM tasks")) {
          return { results: db.tasks.filter(t => t.attempt_count < values[0] && (t.status === "pending" || (t.status === "running" && (t.lease_expires_at == null || t.lease_expires_at <= values[1])))).sort((a,b) => a.id-b.id).slice(0, values[2]) };
        }
        throw new Error("Consulta all não reconhecida: " + sql);
      },
      async first() {
        const table = sql.match(/FROM (products|tasks|research_items|campaigns|finance_entries)/)?.[1];
        if (!table) throw new Error("Consulta first não reconhecida: " + sql);
        return { n: table === "tasks" ? db.tasks.length : (db.counts[table] ?? 0) };
      },
      async run() {
        if (sql.startsWith("UPDATE tasks SET status = 'running'")) {
          const t = db.tasks.find(x => x.id === values[1]);
          if (!t || t.attempt_count >= values[2] || !(t.status === "pending" || (t.status === "running" && (t.lease_expires_at == null || t.lease_expires_at <= values[3])))) return { meta: { changes: 0 } };
          t.status = "running"; t.attempt_count += 1; t.lease_expires_at = values[0]; return { meta: { changes: 1 } };
        }
        if (sql.startsWith("UPDATE tasks SET status = 'completed'")) {
          const t = db.tasks.find(x => x.id === values[1]);
          if (t && t.status === "running") { t.status = "completed"; t.executed_at = values[0]; t.lease_expires_at = null; }
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("UPDATE tasks SET status = 'failed'")) {
          const t = db.tasks.find(x => x.id === values[0]);
          if (t && t.status === "running") { t.status = "failed"; t.lease_expires_at = null; }
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("INSERT INTO agent_runs")) {
          db.runs.push({ agent_name: values[0], task: values[1], status: values[2], result: values[3] });
          return { meta: { changes: 1 } };
        }
        throw new Error("Comando run não reconhecido: " + sql);
      }
    };
  }
  async batch(statements) {
    // Simulate D1 atomicity: stage all changes and commit only if every statement succeeds.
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
assert.equal(out.find(x => x.id === 3).status, "pending");
assert.equal(db.tasks.find(x => x.id === 3).status, "pending");
assert.equal(db.runs.length, 2);
assert.equal(JSON.parse(db.runs[0].result).type, "audit");
assert.equal(JSON.parse(db.runs[1].result).type, "report");
console.log("PASS: auditoria e relatório executados; comando não permitido permaneceu pendente.");

const concurrent = new FakeDB([{ id: 4, title: "AUDITORIA: concorrência", description: "" }]);
const [a, b] = await Promise.all([
  executeStagingTasks(concurrent, "2026-12-20T12:00:00.000Z"),
  executeStagingTasks(concurrent, "2026-12-20T12:00:00.000Z")
]);
assert.equal(concurrent.runs.length, 1);
assert.equal([...a, ...b].filter(x => x.status === "completed").length, 1);
console.log("PASS: duas execuções concorrentes não duplicaram a tarefa.");

const failingLog = new FakeDB([{ id: 5, title: "AUDITORIA: falha no histórico", description: "" }]);
const originalPrepare = failingLog.prepare.bind(failingLog);
failingLog.prepare = sql => {
  const statement = originalPrepare(sql);
  const originalBind = statement.bind;
  let bound = [];
  statement.bind = (...args) => { bound = args; originalBind(...args); return statement; };
  const originalRun = statement.run;
  statement.run = async () => {
    if (sql.startsWith("INSERT INTO agent_runs") && bound[2] === "completed")
      throw new Error("Falha simulada ao gravar histórico");
    return originalRun();
  };
  return statement;
};
const failed = await executeStagingTasks(failingLog, "2026-12-20T12:00:00.000Z");
assert.equal(failed[0].status, "failed");
assert.equal(failingLog.tasks[0].status, "failed");
assert.equal(failingLog.runs.some(run => run.status === "completed"), false);
console.log("PASS: falha ao gravar histórico não deixa tarefa marcada como concluída.");

const recovered = new FakeDB([{ id: 6, title: "AUDITORIA: recuperar tarefa", status: "running", attempt_count: 1, lease_expires_at: "2026-12-20T11:59:00.000Z" }]);
const recoveredOut = await executeStagingTasks(recovered, "2026-12-20T12:00:00.000Z");
assert.equal(recoveredOut[0].status, "completed");
assert.equal(recovered.tasks[0].attempt_count, 2);
assert.equal(recovered.tasks[0].lease_expires_at, null);
console.log("PASS: tarefa com lease expirado foi recuperada sem duplicar histórico.");

const exhausted = new FakeDB([{ id: 7, title: "AUDITORIA: limite atingido", status: "running", attempt_count: 3, lease_expires_at: "2026-12-20T11:00:00.000Z" }]);
const exhaustedOut = await executeStagingTasks(exhausted, "2026-12-20T12:00:00.000Z");
assert.equal(exhaustedOut.length, 0);
assert.equal(exhausted.tasks[0].status, "running");
console.log("PASS: tarefa que atingiu o limite de tentativas não é repetida automaticamente.");

const legacy = new FakeDB([{ id: 8, title: "AUDITORIA: tarefa antiga", status: "running", attempt_count: 0, lease_expires_at: null }]);
const legacyOut = await executeStagingTasks(legacy, "2026-12-20T12:00:00.000Z");
assert.equal(legacyOut[0].status, "completed");
assert.equal(legacy.tasks[0].attempt_count, 1);
console.log("PASS: tarefa antiga sem lease também pode ser recuperada.");
