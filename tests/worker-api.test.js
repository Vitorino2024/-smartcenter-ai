'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let workerPromise;
async function worker() {
  if (!workerPromise) {
    let source = fs.readFileSync(path.join(__dirname, '..', 'cloudflare', 'worker.js'), 'utf8');
    const executorPath = path.join(__dirname, '..', 'cloudflare', 'task-executor.js');
    const executorSource = fs.readFileSync(executorPath, 'utf8');
    const executorUrl = 'data:text/javascript;base64,' + Buffer.from(executorSource).toString('base64');
    source = source.replace(
      'import { executeStagingTasks } from "./task-executor.js";',
      'const { executeStagingTasks } = await import("' + executorUrl + '");'
    );
    workerPromise = import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  }
  return workerPromise;
}
function makeEnv() {
  const calls = [];
  const records = new Map();
  let nextId = 41;
  const env = {
    APP_LOGIN_PASSWORD: 'test-password',
    APP_AUTH_SECRET: 'test-secret-with-at-least-32-characters-long',
    LOGIN_RATE_LIMITER: {
      attempts: new Map(),
      async limit({key}) {
        const count = (this.attempts.get(key) || 0) + 1;
        this.attempts.set(key, count);
        return {success: count <= 5};
      }
    },
    DB: {
      prepare(sql) {
        const statement = {
          values: [],
          bind(...values) { this.values = values; return this; },
          async first() {
            calls.push({sql, values:this.values, method:'first'});
            if (/WHERE client_id = \?/i.test(sql)) return records.has(this.values[0]) ? {id:records.get(this.values[0])} : null;
            return {count:0, ok:1};
          },
          async all() { calls.push({sql, values:this.values, method:'all'}); return {results:[]}; },
          async run() {
            calls.push({sql, values:this.values, method:'run'});
            if (/ON CONFLICT\(client_id\)/i.test(sql)) {
              const clientId=this.values[this.values.length-1];
              if (clientId && records.has(clientId)) return {meta:{last_row_id:records.get(clientId),changes:0}};
              const id=++nextId;
              if (clientId) records.set(clientId,id);
              return {meta:{last_row_id:id,changes:1}};
            }
            return {meta:{last_row_id:42,changes:1}};
          }
        };
        return statement;
      }
    }
  };
  return {env,calls,records};
}
async function request(handler, pathName, {method='GET',body,token,origin='https://vitorino2024.github.io'}={}) {
  const headers = {};
  if (origin) headers.Origin=origin;
  if (body !== undefined) headers['content-type']='application/json';
  if (token) headers.authorization='Bearer '+token;
  return handler.fetch(new Request('https://worker.example'+pathName,{method,headers,body:body===undefined?undefined:JSON.stringify(body)}), this.env);
}
async function login(handler, env) {
  const response = await handler.fetch(new Request('https://worker.example/api/login',{method:'POST',headers:{Origin:'https://vitorino2024.github.io','cf-connecting-ip':'203.0.113.10','content-type':'application/json'},body:JSON.stringify({password:env.APP_LOGIN_PASSWORD})}),env);
  assert.equal(response.status,200);
  return (await response.json()).token;
}

test('health checks the database and reports online without exposing secrets', async () => {
  const {env}=makeEnv(); const {default:handler}=await worker();
  const response=await handler.fetch(new Request('https://worker.example/health',{headers:{Origin:'https://vitorino2024.github.io'}}),env);
  const data=await response.json();
  assert.equal(response.status,200);
  assert.equal(data.status,'online');
  assert.equal(data.database,'online');
  assert.equal(JSON.stringify(data).includes(env.APP_AUTH_SECRET),false);
});
test('login rejects a wrong password and issues a token for the right password', async () => {
  const {env}=makeEnv(); const {default:handler}=await worker();
  const bad=await handler.fetch(new Request('https://worker.example/api/login',{method:'POST',headers:{Origin:'https://vitorino2024.github.io','cf-connecting-ip':'203.0.113.10','content-type':'application/json'},body:JSON.stringify({password:'wrong'})}),env);
  assert.equal(bad.status,401);
  const token=await login(handler,env);
  assert.equal(typeof token,'string');
  assert.ok(token.length>20);
});
test('data endpoints reject requests without a valid token', async () => {
  const {env}=makeEnv(); const {default:handler}=await worker();
  const response=await handler.fetch(new Request('https://worker.example/api/data',{headers:{Origin:'https://vitorino2024.github.io'}}),env);
  assert.equal(response.status,401);
});
test('API rejects unapproved browser origins', async () => {
  const {env}=makeEnv(); const {default:handler}=await worker();
  const response=await handler.fetch(new Request('https://worker.example/api/data',{headers:{Origin:'https://evil.example'}}),env);
  assert.equal(response.status,403);
});
test('API rejects unknown product models without writing to D1', async () => {
  const {env,calls}=makeEnv(); const {default:handler}=await worker(); const token=await login(handler,env);
  const response=await handler.fetch(new Request('https://worker.example/api/records',{method:'POST',headers:{Origin:'https://vitorino2024.github.io','content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({table:'products',data:{name:'Test',price:10,product_type:'unknown'}})}),env);
  assert.equal(response.status,400);
  assert.equal(calls.filter(x=>x.method==='run').length,0);
});
test('API accepts valid dropshipping data and writes the expected record', async () => {
  const {env,calls}=makeEnv(); const {default:handler}=await worker(); const token=await login(handler,env);
  const response=await handler.fetch(new Request('https://worker.example/api/records',{method:'POST',headers:{Origin:'https://vitorino2024.github.io','content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({table:'products',data:{name:'Product',price:29.9,product_type:'Dropshipping',supplier:'Supplier',supplier_country:'Germany',supplier_url:'https://supplier.example',cost:10,shipping_days_min:3,shipping_days_max:8,supplier_verified:1}})}),env);
  assert.equal(response.status,201);
  assert.equal((await response.json()).id,42);
  assert.equal(calls.filter(x=>x.method==='run').length,1);
});
test('API rejects dropshipping without supplier confirmation', async () => {
  const {env,calls}=makeEnv(); const {default:handler}=await worker(); const token=await login(handler,env);
  const response=await handler.fetch(new Request('https://worker.example/api/records',{method:'POST',headers:{Origin:'https://vitorino2024.github.io','content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({table:'products',data:{name:'Product',price:29.9,product_type:'Dropshipping',supplier:'Supplier',supplier_country:'Germany',supplier_url:'https://supplier.example',cost:10,shipping_days_min:3,shipping_days_max:8,supplier_verified:0}})}),env);
  assert.equal(response.status,400);
  assert.equal(calls.filter(x=>x.method==='run').length,0);
});

test('API persists affiliate products with the affiliate URL in the correct column', async () => {
  const {env,calls}=makeEnv(); const {default:handler}=await worker(); const token=await login(handler,env);
  const response=await handler.fetch(new Request('https://worker.example/api/records',{method:'POST',headers:{Origin:'https://vitorino2024.github.io','content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({table:'products',data:{name:'Affiliate item',price:19.9,product_type:'Afiliado',affiliate_url:'https://shop.example/item'}})}),env);
  assert.equal(response.status,201);
  const write=calls.find(x=>x.method==='run');
  assert.match(write.sql,/affiliate_url/);
  assert.equal(write.values[3],'Afiliado');
  assert.equal(write.values[6],'https://shop.example/item');
});

test('API persists own-store SKU, cost, stock and supplier fields', async () => {
  const {env,calls}=makeEnv(); const {default:handler}=await worker(); const token=await login(handler,env);
  const response=await handler.fetch(new Request('https://worker.example/api/records',{method:'POST',headers:{Origin:'https://vitorino2024.github.io','content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({table:'products',data:{name:'Stock item',price:39,product_type:'Loja própria',sku:'SKU-42',cost:12,stock:7,supplier:'Local supplier'}})}),env);
  assert.equal(response.status,201);
  const write=calls.find(x=>x.method==='run');
  assert.equal(write.values[3],'Loja própria');
  assert.equal(write.values[7],'SKU-42');
  assert.equal(write.values[8],12);
  assert.equal(write.values[9],7);
  assert.equal(write.values[10],'Local supplier');
});

test('API persists supplier directory records and rejects invalid supplier URLs', async () => {
  const {env,calls}=makeEnv(); const {default:handler}=await worker(); const token=await login(handler,env);
  const valid=await handler.fetch(new Request('https://worker.example/api/records',{method:'POST',headers:{Origin:'https://vitorino2024.github.io','content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({table:'suppliers',data:{name:'EU Supplier',category:'Electronics',country:'Germany',website:'https://supplier.example',unit_cost:8.5,shipping_days_min:2,shipping_days_max:6,rating:4.5,user_checked:1}})}),env);
  assert.equal(valid.status,201);
  const write=calls.find(x=>x.method==='run');
  assert.match(write.sql,/INSERT INTO suppliers/);
  assert.equal(write.values[0],'EU Supplier');
  const invalid=await handler.fetch(new Request('https://worker.example/api/records',{method:'POST',headers:{Origin:'https://vitorino2024.github.io','content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({table:'suppliers',data:{name:'Bad supplier',category:'Electronics',country:'Germany',website:'http://insecure.example',unit_cost:8.5,shipping_days_min:2,shipping_days_max:6}})}),env);
  assert.equal(invalid.status,400);
  assert.equal(calls.filter(x=>x.method==='run').length,1);
});

test('API rejects affiliate products without an HTTP(S) affiliate URL', async () => {
  const {env,calls}=makeEnv(); const {default:handler}=await worker(); const token=await login(handler,env);
  const response=await handler.fetch(new Request('https://worker.example/api/records',{method:'POST',headers:{Origin:'https://vitorino2024.github.io','content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({table:'products',data:{name:'Missing link',price:10,product_type:'Afiliado',affiliate_url:'javascript:alert(1)'}})}),env);
  assert.equal(response.status,400);
  assert.equal(calls.filter(x=>x.method==='run').length,0);
});

test('API returns the same record id when a pending client key is retried', async () => {
  const {env,calls,records}=makeEnv(); const {default:handler}=await worker(); const token=await login(handler,env);
  const payload={table:'tasks',data:{client_id:'sync-key-0001',title:'Retry-safe task',description:'Do not duplicate'}};
  const send=()=>handler.fetch(new Request('https://worker.example/api/records',{method:'POST',headers:{Origin:'https://vitorino2024.github.io','content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(payload)}),env);
  const first=await send(); const firstBody=await first.json();
  const second=await send(); const secondBody=await second.json();
  assert.equal(first.status,201);
  assert.equal(second.status,201);
  assert.equal(firstBody.id,secondBody.id);
  assert.equal(records.size,1);
  assert.equal(calls.filter(x=>x.method==='run'&&/INSERT INTO tasks/.test(x.sql)).length,2);
  assert.equal(calls.filter(x=>x.method==='first'&&/WHERE client_id/.test(x.sql)).length,2);
});

test('API rejects malformed client idempotency keys before writing', async () => {
  const {env,calls}=makeEnv(); const {default:handler}=await worker(); const token=await login(handler,env);
  const response=await handler.fetch(new Request('https://worker.example/api/records',{method:'POST',headers:{Origin:'https://vitorino2024.github.io','content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({table:'tasks',data:{client_id:'bad key',title:'Invalid key'}})}),env);
  assert.equal(response.status,400);
  assert.equal(calls.filter(x=>x.method==='run').length,0);
});

test('API idempotency works for products, finance entries and suppliers', async () => {
  const {env,records}=makeEnv(); const {default:handler}=await worker(); const token=await login(handler,env);
  const cases=[
    {table:'products',data:{client_id:'sync-product-0001',name:'Idempotent product',price:19.9,product_type:'Afiliado',affiliate_url:'https://shop.example/item'}},
    {table:'finance_entries',data:{client_id:'sync-finance-0001',type:'expense',amount:3.5,description:'Idempotent expense',currency:'EUR'}},
    {table:'suppliers',data:{client_id:'sync-supplier-0001',name:'Idempotent supplier',category:'General',country:'Italy',website:'https://supplier.example',unit_cost:3,shipping_days_min:2,shipping_days_max:5,rating:4}}
  ];
  for (const payload of cases) {
    const send=()=>handler.fetch(new Request('https://worker.example/api/records',{method:'POST',headers:{Origin:'https://vitorino2024.github.io','content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(payload)}),env);
    const first=await send(); const firstBody=await first.json();
    const second=await send(); const secondBody=await second.json();
    assert.equal(first.status,201,payload.table);
    assert.equal(second.status,201,payload.table);
    assert.equal(firstBody.id,secondBody.id,payload.table);
    assert.ok(records.has(payload.data.client_id),payload.table);
  }
  assert.equal(records.size,3);
});

test('login fails closed when authentication secrets are missing or too short', async () => {
  const {env}=makeEnv(); const {default:handler}=await worker();
  env.APP_AUTH_SECRET='too-short';
  const short=await handler.fetch(new Request('https://worker.example/api/login',{method:'POST',headers:{Origin:'https://vitorino2024.github.io','cf-connecting-ip':'203.0.113.10','content-type':'application/json'},body:JSON.stringify({password:env.APP_LOGIN_PASSWORD})}),env);
  assert.equal(short.status,503);
  delete env.APP_LOGIN_PASSWORD;
  const missing=await handler.fetch(new Request('https://worker.example/api/login',{method:'POST',headers:{Origin:'https://vitorino2024.github.io','cf-connecting-ip':'203.0.113.10','content-type':'application/json'},body:JSON.stringify({password:'anything'})}),env);
  assert.equal(missing.status,503);
});
test('login rejects malformed JSON and oversized password values', async () => {
  const {env}=makeEnv(); const {default:handler}=await worker();
  const malformed=await handler.fetch(new Request('https://worker.example/api/login',{method:'POST',headers:{Origin:'https://vitorino2024.github.io','cf-connecting-ip':'203.0.113.10','content-type':'application/json'},body:'{'}),env);
  assert.equal(malformed.status,400);
  const oversized=await handler.fetch(new Request('https://worker.example/api/login',{method:'POST',headers:{Origin:'https://vitorino2024.github.io','cf-connecting-ip':'203.0.113.10','content-type':'application/json'},body:JSON.stringify({password:'x'.repeat(201)})}),env);
  assert.equal(oversized.status,401);
});
test('expired signed tokens are rejected by protected endpoints', async () => {
  const {env}=makeEnv(); const {default:handler}=await worker();
  const payload=Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)-60,scope:'dashboard'})).toString('base64url');
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(env.APP_AUTH_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const signature=Buffer.from(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(payload))).toString('base64url');
  const response=await handler.fetch(new Request('https://worker.example/api/data',{headers:{Origin:'https://vitorino2024.github.io',authorization:'Bearer '+payload+'.'+signature}}),env);
  assert.equal(response.status,401);
});


test('login rejects requests when the rate limiting binding is missing', async () => {
  const {env}=makeEnv(); const {default:handler}=await worker();
  delete env.LOGIN_RATE_LIMITER;
  const response=await handler.fetch(new Request('https://worker.example/api/login',{method:'POST',headers:{Origin:'https://vitorino2024.github.io','cf-connecting-ip':'203.0.113.10','content-type':'application/json'},body:JSON.stringify({password:env.APP_LOGIN_PASSWORD})}),env);
  assert.equal(response.status,503);
});

test('login rate limits repeated attempts and hashes the client IP key', async () => {
  const {env}=makeEnv(); const {default:handler}=await worker();
  const ip='203.0.113.77';
  const send=()=>handler.fetch(new Request('https://worker.example/api/login',{method:'POST',headers:{Origin:'https://vitorino2024.github.io','cf-connecting-ip':ip,'content-type':'application/json'},body:JSON.stringify({password:'wrong'})}),env);
  for (let i=0;i<5;i++) assert.equal((await send()).status,401);
  assert.equal((await send()).status,429);
  const keys=[...env.LOGIN_RATE_LIMITER.attempts.keys()];
  assert.equal(keys.length,1);
  assert.notEqual(keys[0],ip);
});

test('login fails closed when the rate limiting service errors', async () => {
  const {env}=makeEnv(); const {default:handler}=await worker();
  env.LOGIN_RATE_LIMITER={async limit(){throw new Error('unavailable')}};
  const response=await handler.fetch(new Request('https://worker.example/api/login',{method:'POST',headers:{Origin:'https://vitorino2024.github.io','cf-connecting-ip':'203.0.113.10','content-type':'application/json'},body:JSON.stringify({password:env.APP_LOGIN_PASSWORD})}),env);
  assert.equal(response.status,503);
});

function makeSchedulerEnv() {
  const calls = [];
  const env = {
    DB: {
      prepare(sql) {
        let values = [];
        return {
          bind(...args) { values = args; return this; },
          async all() { calls.push({ sql, values, method: "all" }); return { results: [] }; },
          async run() { calls.push({ sql, values, method: "run" }); return { meta: { changes: 1 } }; }
        };
      }
    }
  };
  return { env, calls };
}

async function invokeScheduled(handler, env) {
  const pending = [];
  const ctx = { waitUntil(promise) { pending.push(promise); } };
  await handler.scheduled({ scheduledTime: Date.parse("2027-01-01T12:00:00.000Z") }, env, ctx);
  await Promise.all(pending);
}

test("main Worker scheduled handler is disabled unless staging execution is explicitly enabled", async () => {
  const { env, calls } = makeSchedulerEnv();
  const { default: handler } = await worker();
  await invokeScheduled(handler, env);
  assert.equal(calls.length, 0);
});

test("main Worker scheduled handler invokes the tested executor only with staging opt-in", async () => {
  const { env, calls } = makeSchedulerEnv();
  env.ENVIRONMENT = "staging";
  env.TASK_EXECUTOR_ENABLED = "true";
  const { default: handler } = await worker();
  await invokeScheduled(handler, env);
  assert.ok(calls.some(x => x.method === "all" && x.sql.includes("SELECT id, title, description, attempt_count FROM tasks")));
  assert.ok(calls.some(x => x.method === "run" && x.sql.includes("INSERT INTO agent_runs") && x.values[0] === "scheduler"));
});

test("standalone staging Worker scheduled handler invokes its aligned executor", async () => {
  const { env, calls } = makeSchedulerEnv();
  const source = fs.readFileSync(path.join(__dirname, "..", "cloudflare", "staging-worker-v7.js"), "utf8");
  const { default: handler } = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
  await invokeScheduled(handler, env);
  assert.ok(calls.some(x => x.method === "all" && x.sql.includes("SELECT id, title, description, attempt_count FROM tasks")));
  assert.ok(calls.some(x => x.method === "run" && x.sql.includes("INSERT INTO agent_runs") && x.values[0] === "scheduler"));
});

function makeExecutingSchedulerEnv() {
  const calls = [];
  const task = { id: 77, title: "AUDITORIA: teste agendado", description: "", status: "pending",
    scheduled_at: null, attempt_count: 0, lease_expires_at: null, lease_token: null };
  const runs = [];
  const env = {
    DB: {
      prepare(sql) {
        let values = [];
        return {
          bind(...args) { values = args; return this; },
          async all() {
            calls.push({ sql, values, method: "all" });
            if (sql.includes("SELECT id, title FROM tasks WHERE status = 'running'")) return { results: [] };
            if (sql.includes("SELECT id, title, description, attempt_count FROM tasks")) {
              const eligible = task.status === "pending" && task.attempt_count < values[0] &&
                (task.scheduled_at === null || task.scheduled_at <= values[1]);
              return { results: eligible ? [{ ...task }] : [] };
            }
            throw new Error("Unexpected scheduler query: " + sql);
          },
          async first() { calls.push({ sql, values, method: "first" }); return { n: 1 }; },
          async run() {
            calls.push({ sql, values, method: "run" });
            if (sql.startsWith("UPDATE tasks SET status = 'running'")) {
              if (task.status !== "pending" || task.attempt_count >= values[3]) return { meta: { changes: 0 } };
              task.status = "running"; task.attempt_count += 1;
              task.lease_expires_at = values[0]; task.lease_token = values[1];
              return { meta: { changes: 1 } };
            }
            if (sql.includes("INSERT INTO agent_runs")) {
              runs.push({
                agent_name: values[0], task: values[1],
                status: sql.includes("'completed'") ? "completed" : sql.includes("'failed'") ? "failed" : values[2],
                result: sql.includes("SELECT ?, ?,") ? values[2] : values[3]
              });
              return { meta: { changes: 1 } };
            }
            if (sql.startsWith("UPDATE tasks SET status = 'completed'")) {
              const ok = task.status === "running" && task.id === values[1] &&
                task.lease_token === values[2] && task.lease_expires_at > values[3];
              if (ok) { task.status = "completed"; task.lease_expires_at = null; task.lease_token = null; }
              return { meta: { changes: ok ? 1 : 0 } };
            }
            return { meta: { changes: 1 } };
          }
        };
      },
      async batch(statements) {
        const beforeTask = { ...task };
        const beforeRuns = runs.length;
        try {
          const results = [];
          for (const statement of statements) results.push(await statement.run());
          return results;
        } catch (error) {
          Object.assign(task, beforeTask);
          runs.length = beforeRuns;
          throw error;
        }
      }
    }
  };
  return { env, calls, task, runs };
}

test("standalone staging Worker executes an eligible audit task through scheduled()", async () => {
  const { env, calls, task, runs } = makeExecutingSchedulerEnv();
  const source = fs.readFileSync(path.join(__dirname, "..", "cloudflare", "staging-worker-v7.js"), "utf8");
  const { default: handler } = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
  await invokeScheduled(handler, env);
  assert.equal(task.status, "completed");
  assert.equal(task.attempt_count, 1);
  assert.equal(task.lease_token, null);
  assert.ok(runs.some(run => run.agent_name === "auditor" && run.status === "completed"), JSON.stringify({ task, runs, calls: calls.map(call => ({ method: call.method, sql: call.sql, values: call.values })) }));
  assert.ok(calls.some(call => call.method === "run" && call.sql.includes("INSERT INTO agent_runs") && call.values[1] === "Ciclo de tarefas de homologação"));
});

