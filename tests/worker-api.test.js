'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let workerPromise;
async function worker() {
  if (!workerPromise) {
    const source = fs.readFileSync(path.join(__dirname, '..', 'cloudflare', 'worker.js'), 'utf8');
    workerPromise = import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  }
  return workerPromise;
}
function makeEnv() {
  const calls = [];
  const env = {
    APP_LOGIN_PASSWORD: 'test-password',
    APP_AUTH_SECRET: 'test-secret-with-at-least-32-characters-long',
    DB: {
      prepare(sql) {
        const statement = {
          values: [],
          bind(...values) { this.values = values; return this; },
          async first() { calls.push({sql, values:this.values, method:'first'}); return {count:0, ok:1}; },
          async all() { calls.push({sql, values:this.values, method:'all'}); return {results:[]}; },
          async run() { calls.push({sql, values:this.values, method:'run'}); return {meta:{last_row_id:42}}; }
        };
        return statement;
      }
    }
  };
  return {env,calls};
}
async function request(handler, pathName, {method='GET',body,token,origin='https://vitorino2024.github.io'}={}) {
  const headers = {};
  if (origin) headers.Origin=origin;
  if (body !== undefined) headers['content-type']='application/json';
  if (token) headers.authorization='Bearer '+token;
  return handler.fetch(new Request('https://worker.example'+pathName,{method,headers,body:body===undefined?undefined:JSON.stringify(body)}), this.env);
}
async function login(handler, env) {
  const response = await handler.fetch(new Request('https://worker.example/api/login',{method:'POST',headers:{Origin:'https://vitorino2024.github.io','content-type':'application/json'},body:JSON.stringify({password:env.APP_LOGIN_PASSWORD})}),env);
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
  const bad=await handler.fetch(new Request('https://worker.example/api/login',{method:'POST',headers:{Origin:'https://vitorino2024.github.io','content-type':'application/json'},body:JSON.stringify({password:'wrong'})}),env);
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
