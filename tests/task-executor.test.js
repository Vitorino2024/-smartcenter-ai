'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { executeStagingTasks } = require('../cloudflare/task-executor.js');

const NOW = '2027-01-01T12:00:00.000Z';
const counts = { products: 4, tasks: 9, research_items: 3, campaigns: 2, finance_entries: 5 };

class FakeD1 {
  constructor(tasks = [], options = {}) {
    this.tasks = tasks.map(task => ({
      status: 'pending', attempt_count: 0, scheduled_at: null,
      lease_expires_at: null, lease_token: null, executed_at: null,
      ...task
    }));
    this.agentRuns = [];
    this.options = options;
    this.claims = 0;
  }
  prepare(sql) {
    const db = this;
    let values = [];
    return {
      sql,
      values: [],
      bind(...args) { values = args; this.values = args; return this; },
      async all() {
        if (/SELECT id, title FROM tasks WHERE status = 'running'/.test(sql)) {
          const [maxAttempts, now, limit] = values;
          return { results: db.tasks.filter(t => t.status === 'running' &&
            t.attempt_count >= maxAttempts &&
            (!t.lease_expires_at || t.lease_expires_at <= now)).sort((a,b)=>a.id-b.id).slice(0,limit) };
        }
        if (/SELECT id, title, description, attempt_count FROM tasks WHERE/.test(sql)) {
          let rows = db.tasks.filter(t => t.attempt_count < values[0] &&
            (!t.scheduled_at || t.scheduled_at <= values[1]) &&
            (t.status === 'pending' || (t.status === 'running' &&
              (!t.lease_expires_at || t.lease_expires_at <= values[2]))));
          if (/WHERE id = \? AND/.test(sql)) rows = rows.filter(t => t.id === values[0]);
          else rows = rows.sort((a,b)=>a.id-b.id).slice(0, values[3]);
          return { results: rows.map(({id,title,description,attempt_count})=>({id,title,description,attempt_count})) };
        }
        throw new Error('Unexpected all SQL: '+sql);
      },
      async first() {
        const match = sql.match(/FROM (products|tasks|research_items|campaigns|finance_entries)/);
        if (!match) throw new Error('Unexpected first SQL: '+sql);
        if (db.options.failCountTable === match[1]) throw new Error('simulated D1 read failure');
        return { n: counts[match[1]] };
      },
      async run() {
        if (/UPDATE tasks SET status = 'running'/.test(sql)) {
          const [expires, token, id, maxAttempts, now, nowAgain] = values;
          const task = db.tasks.find(t=>t.id===id);
          if (!task || task.attempt_count >= maxAttempts ||
              (task.scheduled_at && task.scheduled_at > now) ||
              !(task.status === 'pending' || (task.status === 'running' &&
                (!task.lease_expires_at || task.lease_expires_at <= nowAgain)))) return {meta:{changes:0}};
          task.status='running'; task.attempt_count++; task.lease_expires_at=expires; task.lease_token=token;
          db.claims++;
          if (db.options.loseLeaseOnClaim) task.lease_token='new-owner-token';
          return {meta:{changes:1}};
        }
        throw new Error('Unexpected run SQL: '+sql);
      }
    };
  }
  async batch(statements) {
    const insert = statements[0], update = statements[1];
    const isExhausted = /attempt_count >= \?/.test(insert.sql);
    const isReview = /SET status = 'needs_review'/.test(update.sql);
    const isFailure = /SET status = '(failed|pending)'/.test(update.sql);
    const taskId = isExhausted ? insert.values[5] : ((isFailure || isReview) ? update.values[0] : update.values[1]);
    const task = this.tasks.find(t=>t.id===taskId);
    const token = isExhausted || isReview ? null : (isFailure ? update.values[1] : update.values[2]);
    const checkTime = isExhausted ? insert.values[7] : (isReview ? update.values[3] : (isFailure ? update.values[2] : update.values[3]));
    const eligible = isExhausted
      ? task?.status==='running' && task.attempt_count>=3 && (!task.lease_expires_at || task.lease_expires_at<=checkTime)
      : isReview
        ? task?.attempt_count<3 && (!task?.scheduled_at || task.scheduled_at<=checkTime) && (task?.status==='pending' || (task?.status==='running' && (!task.lease_expires_at || task.lease_expires_at<=checkTime)))
        : task?.status==='running' && task.lease_token===token && task.lease_expires_at>checkTime;
    if (!eligible) return [{meta:{changes:0}},{meta:{changes:0}}];
    if (isExhausted) {
      this.agentRuns.push({agent_name:'scheduler',task:insert.values[0],status:'failed',result:insert.values[1]});
      task.status='failed'; task.lease_expires_at=null; task.lease_token=null;
    } else if (isReview) {
      this.agentRuns.push({agent_name:'scheduler',task:insert.values[0],status:'needs_review',result:insert.values[1]});
      task.status='needs_review'; task.lease_expires_at=null; task.lease_token=null;
    } else if (isFailure) {
      this.agentRuns.push({agent_name:insert.values[0],task:insert.values[1],status:'failed',result:insert.values[2]});
      task.status = update.sql.includes("SET status = 'pending'") ? 'pending' : 'failed'; task.lease_expires_at=null; task.lease_token=null;
    } else {
      this.agentRuns.push({agent_name:insert.values[0],task:insert.values[1],status:'completed',result:insert.values[2]});
      task.status='completed'; task.executed_at=update.values[0]; task.lease_expires_at=null; task.lease_token=null;
    }
    return [{meta:{changes:1}},{meta:{changes:1}}];
  }
}

test('executes a report and persists a bounded summary in agent_runs', async () => {
  const db = new FakeD1([{id:1,title:'RELATORIO: resumo diário',description:'Hoje'}]);
  const result = await executeStagingTasks(db,NOW);
  assert.equal(result[0].status,'completed');
  assert.equal(db.tasks[0].status,'completed');
  assert.equal(db.tasks[0].lease_token,null);
  assert.equal(db.agentRuns.length,1);
  assert.equal(db.agentRuns[0].agent_name,'reporter');
  const payload=JSON.parse(db.agentRuns[0].result);
  assert.deepEqual(payload.summary,{products:4,research_items:3,campaigns:2,finance_entries:5});
  assert.match(payload.note,/não representa vendas/);
});

test('executes audit tasks with task counts and auditor attribution', async () => {
  const db = new FakeD1([{id:2,title:'AUDITORIA: integridade'}]);
  const result=await executeStagingTasks(db,NOW);
  assert.equal(result[0].status,'completed');
  assert.equal(db.agentRuns[0].agent_name,'auditor');
  assert.equal(JSON.parse(db.agentRuns[0].result).counts.tasks,9);
});

test('moves unsupported commands to needs_review without claiming or retrying them', async () => {
  const db=new FakeD1([{id:3,title:'PUBLICAR CAMPANHA: agora'}]);
  const result=await executeStagingTasks(db,NOW);
  assert.equal(result[0].status,'needs_review');
  assert.equal(db.tasks[0].status,'needs_review');
  assert.equal(db.tasks[0].attempt_count,0);
  assert.equal(db.claims,0);
  assert.equal(db.agentRuns.length,1);
  assert.equal(db.agentRuns[0].status,'needs_review');
  assert.match(db.agentRuns[0].result,/revisão manual/);
  assert.deepEqual(await executeStagingTasks(db,NOW),[]);
  assert.equal(db.agentRuns.length,1);
});

test('does not execute tasks scheduled in the future', async () => {
  const db=new FakeD1([{id:4,title:'RELATORIO: futuro',scheduled_at:'2027-01-01T12:01:00.000Z'}]);
  assert.deepEqual(await executeStagingTasks(db,NOW),[]);
  assert.equal(db.tasks[0].status,'pending');
});

test('caps each scheduler cycle at five tasks', async () => {
  const db=new FakeD1(Array.from({length:8},(_,i)=>({id:i+1,title:'RELATORIO: '+i})));
  const result=await executeStagingTasks(db,NOW);
  assert.equal(result.length,5);
  assert.equal(db.tasks.filter(t=>t.status==='completed').length,5);
  assert.equal(db.tasks.filter(t=>t.status==='pending').length,3);
});

test('does not overwrite a task claimed by a concurrent scheduler', async () => {
  const db=new FakeD1([{id:6,title:'RELATORIO: concorrência'}],{loseLeaseOnClaim:true});
  const result=await executeStagingTasks(db,NOW);
  assert.equal(result[0].status,'lease_lost');
  assert.equal(db.tasks[0].status,'running');
  assert.equal(db.tasks[0].lease_token,'new-owner-token');
  assert.equal(db.agentRuns.length,0);
});

test('moves expired tasks at the attempt ceiling to failed for manual review', async () => {
  const db=new FakeD1([{id:7,title:'RELATORIO: esgotado',status:'running',attempt_count:3,
    lease_expires_at:'2027-01-01T11:59:00.000Z',lease_token:'expired'}]);
  const result=await executeStagingTasks(db,NOW);
  assert.equal(result[0].status,'failed');
  assert.equal(db.tasks[0].status,'failed');
  assert.equal(db.tasks[0].lease_token,null);
  assert.equal(db.agentRuns[0].agent_name,'scheduler');
});

test('records a failed execution and releases its lease after a D1 read error', async () => {
  const db=new FakeD1([{id:8,title:'RELATORIO: falha'}],{failCountTable:'products'});
  const result=await executeStagingTasks(db,NOW);
  assert.equal(result[0].status,'retry_scheduled');
  assert.equal(db.tasks[0].status,'pending');
  assert.equal(db.tasks[0].attempt_count,1);
  assert.equal(db.tasks[0].lease_token,null);
  assert.equal(db.agentRuns[0].status,'failed');
});

test('stops retrying after the third failed execution attempt', async () => {
  const db=new FakeD1([{id:9,title:'RELATORIO: falha final',attempt_count:2}],{failCountTable:'products'});
  const result=await executeStagingTasks(db,NOW);
  assert.equal(result[0].status,'failed');
  assert.equal(db.tasks[0].status,'failed');
  assert.equal(db.tasks[0].attempt_count,3);
  assert.equal(db.tasks[0].lease_token,null);
  assert.equal(db.agentRuns[0].status,'failed');
});
