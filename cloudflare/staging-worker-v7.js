/** SmartCenter AI Worker v7 — authenticated D1 API + deterministic staging task executor.
 * Required Cloudflare configuration:
 *   D1 binding: DB
 *   Secrets: APP_LOGIN_PASSWORD, APP_AUTH_SECRET (32+ random characters)
 *   APP_AUTH_SECRET must never be exposed to the browser or committed.
 * Scheduled execution is limited to deterministic RELATORIO:/AUDITORIA: tasks; no paid AI APIs, external publishing, messaging, or financial actions.
 */
const ALLOWED_ORIGIN = "https://vitorino2024.github.io";
const SESSION_SECONDS = 8 * 60 * 60;
const TABLES = new Set(["products", "tasks", "research_items", "campaigns", "finance_entries"]);
const json = (data, status = 200, origin = "") => {
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "vary": "Origin"
  };
  if (origin === ALLOWED_ORIGIN) {
    headers["access-control-allow-origin"] = ALLOWED_ORIGIN;
    headers["access-control-allow-methods"] = "GET,POST,OPTIONS";
    headers["access-control-allow-headers"] = "content-type,authorization";
    headers["access-control-max-age"] = "86400";
  }
  return new Response(JSON.stringify(data), { status, headers });
};
const enc = value => new TextEncoder().encode(value);
const b64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
async function sign(secret, value) {
  const key = await crypto.subtle.importKey("raw", enc(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc(value)));
}
async function issueToken(env) {
  const payload = b64url(enc(JSON.stringify({
    exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS,
    scope: "dashboard"
  })));
  return payload + "." + await sign(env.APP_AUTH_SECRET, payload);
}
async function authorized(request, env) {
  if (!env.APP_AUTH_SECRET || env.APP_AUTH_SECRET.length < 32) return false;
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const expected = await sign(env.APP_AUTH_SECRET, parts[0]);
  if (expected.length !== parts[1].length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ parts[1].charCodeAt(i);
  if (diff !== 0) return false;
  try {
    const normalized = parts[0].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(normalized + "=".repeat((4 - normalized.length % 4) % 4)));
    return payload.scope === "dashboard" && payload.exp > Math.floor(Date.now() / 1000);
  } catch { return false; }
}
const validText = (value, max = 500) => typeof value === "string" && value.trim().length > 0 && value.length <= max;
const validAmount = value => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100000000;
const validCurrency = value => typeof value === "string" && /^[A-Z]{3}$/.test(value);
const validDate = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && (() => {
  const d = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
})();
const validOptionalUrl = value => value === undefined || value === null || value === "" ||
  (typeof value === "string" && value.length <= 1000 && /^https:\/\/[^\s]+$/i.test(value));


const LOGIN_WINDOW_SECONDS = 15 * 60;
const LOGIN_MAX_ATTEMPTS = 5;
async function consumeLoginAttempt(DB, request, nowSeconds = Math.floor(Date.now() / 1000)) {
  const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";
  const digest = await crypto.subtle.digest("SHA-256", enc(clientIp));
  const ipHash = b64url(digest);
  const row = await DB.prepare(`
    INSERT INTO login_attempts (ip_hash, window_started_at, attempts)
    VALUES (?, ?, 1)
    ON CONFLICT(ip_hash) DO UPDATE SET
      attempts = CASE
        WHEN login_attempts.window_started_at <= excluded.window_started_at - ? THEN 1
        ELSE login_attempts.attempts + 1
      END,
      window_started_at = CASE
        WHEN login_attempts.window_started_at <= excluded.window_started_at - ? THEN excluded.window_started_at
        ELSE login_attempts.window_started_at
      END
    RETURNING attempts
  `).bind(ipHash, nowSeconds, LOGIN_WINDOW_SECONDS, LOGIN_WINDOW_SECONDS).first();
  return { ipHash, allowed: Number(row?.attempts || 0) <= LOGIN_MAX_ATTEMPTS };
}

const MAX_TASKS_PER_RUN = 5;
const TASK_LEASE_MS = 5 * 60 * 1000;
const MAX_TASK_ATTEMPTS = 3;
async function failExhaustedTasks(DB, now) {
  const exhausted = await DB.prepare(
    "SELECT id, title FROM tasks WHERE status = 'running' AND attempt_count >= ? AND (lease_expires_at IS NULL OR lease_expires_at <= ?) ORDER BY id ASC LIMIT ?"
  ).bind(MAX_TASK_ATTEMPTS, now, MAX_TASKS_PER_RUN).all();
  const results = [];
  for (const task of exhausted.results || []) {
    const reason = "Limite de tentativas automáticas atingido; requer revisão manual.";
    const finalized = await DB.batch([
      DB.prepare("INSERT INTO agent_runs (agent_name,task,status,result,started_at,finished_at,created_at) SELECT 'scheduler', ?, 'failed', ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM tasks WHERE id = ? AND status = 'running' AND attempt_count >= ? AND (lease_expires_at IS NULL OR lease_expires_at <= ?))")
        .bind(task.title, reason, now, now, now, task.id, MAX_TASK_ATTEMPTS, now),
      DB.prepare("UPDATE tasks SET status = 'failed', lease_expires_at = NULL, lease_token = NULL WHERE id = ? AND status = 'running' AND attempt_count >= ? AND (lease_expires_at IS NULL OR lease_expires_at <= ?)")
        .bind(task.id, MAX_TASK_ATTEMPTS, now)
    ]);
    if (finalized?.[1]?.meta?.changes > 0) results.push({ id: task.id, status: "failed", reason });
  }
  return results;
}

async function executeStagingTasks(DB, now = new Date().toISOString(), onlyTaskId = null) {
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
        DB.prepare("INSERT INTO agent_runs (agent_name,task,status,result,started_at,finished_at,created_at) SELECT 'scheduler', ?, 'needs_review', ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM tasks WHERE id = ? AND attempt_count < ? AND (scheduled_at IS NULL OR scheduled_at <= ?) AND (status = 'pending' OR (status = 'running' AND (lease_expires_at IS NULL OR lease_expires_at <= ?))))")
          .bind(title, reason, now, now, now, task.id, MAX_TASK_ATTEMPTS, now, now),
        DB.prepare("UPDATE tasks SET status = 'needs_review', lease_expires_at = NULL, lease_token = NULL WHERE id = ? AND attempt_count < ? AND (scheduled_at IS NULL OR scheduled_at <= ?) AND (status = 'pending' OR (status = 'running' AND (lease_expires_at IS NULL OR lease_expires_at <= ?)))")
          .bind(task.id, MAX_TASK_ATTEMPTS, now, now)
      ]);
      results.push(reviewed?.[1]?.meta?.changes > 0
        ? { id: task.id, status: "needs_review", reason }
        : { id: task.id, status: "skipped", reason: "Tarefa alterada por outra execução; nenhuma mudança aplicada." });
      continue;
    }
    if (!globalThis.crypto?.randomUUID) throw new Error("Secure UUID generation is unavailable.");
    const leaseToken = globalThis.crypto.randomUUID();
    const leaseExpiresAt = new Date(Date.parse(now) + TASK_LEASE_MS).toISOString();
    const claim = await DB.prepare("UPDATE tasks SET status = 'running', attempt_count = attempt_count + 1, lease_expires_at = ?, lease_token = ? WHERE id = ? AND attempt_count < ? AND (scheduled_at IS NULL OR scheduled_at <= ?) AND (status = 'pending' OR (status = 'running' AND (lease_expires_at IS NULL OR lease_expires_at <= ?)))")
      .bind(leaseExpiresAt, leaseToken, task.id, MAX_TASK_ATTEMPTS, now, now).run();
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
      const finalized = await DB.batch([
        DB.prepare("INSERT INTO agent_runs (agent_name,task,status,result,started_at,finished_at,created_at) SELECT ?, ?, 'completed', ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM tasks WHERE id = ? AND status = 'running' AND lease_token = ? AND lease_expires_at > ?)")
          .bind(kind === "audit" ? "auditor" : "reporter", title, result, now, now, now, task.id, leaseToken, now),
        DB.prepare("UPDATE tasks SET status = 'completed', executed_at = ?, lease_expires_at = NULL, lease_token = NULL WHERE id = ? AND status = 'running' AND lease_token = ? AND lease_expires_at > ?")
          .bind(now, task.id, leaseToken, now)
      ]);
      if (!(finalized?.[1]?.meta?.changes > 0)) {
        results.push({ id: task.id, status: "lease_lost", reason: "A execução perdeu a posse da tarefa; o resultado foi descartado." });
        continue;
      }
      results.push({ id: task.id, status: "completed" });
    } catch (error) {
      const message = String(error?.message || "Erro interno").slice(0, 300);
      const retryStatus = (Number(task.attempt_count || 0) + 1) >= MAX_TASK_ATTEMPTS ? "failed" : "pending";
      const failed = await DB.batch([
        DB.prepare("INSERT INTO agent_runs (agent_name,task,status,result,started_at,finished_at,created_at) SELECT ?, ?, 'failed', ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM tasks WHERE id = ? AND status = 'running' AND lease_token = ? AND lease_expires_at > ?)")
          .bind(kind, title, message, now, now, now, task.id, leaseToken, now),
        DB.prepare(`UPDATE tasks SET status = '${retryStatus}', lease_expires_at = NULL, lease_token = NULL WHERE id = ? AND status = 'running' AND lease_token = ? AND lease_expires_at > ?`)
          .bind(task.id, leaseToken, now)
      ]);
      results.push(failed?.[1]?.meta?.changes > 0
        ? { id: task.id, status: retryStatus === "pending" ? "retry_scheduled" : "failed", reason: message }
        : { id: task.id, status: "lease_lost", reason: "A execução perdeu a posse da tarefa após um erro." });
    }
  }
  return results;
}

async function handle(request, env) {
  const origin = request.headers.get("Origin") || "";
  if (origin && origin !== ALLOWED_ORIGIN) return json({ error: "Origin not allowed" }, 403);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: {
    "access-control-allow-origin": ALLOWED_ORIGIN,
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type,authorization",
    "access-control-max-age": "86400",
    "vary": "Origin"
  }});
  const path = new URL(request.url).pathname;
  if (path === "/health" && request.method === "GET") {
    try {
      await env.DB.prepare("SELECT 1").first();
      return json({
        system: "SmartCenter AI", version: "staging-2.2-observability", status: "online", environment: "testing",
        database: "online",
        authConfigured: Boolean(env.APP_LOGIN_PASSWORD && env.APP_AUTH_SECRET && env.APP_AUTH_SECRET.length >= 32),
        aiMode: "disabled-no-paid-api"
      }, 200, origin);
    } catch {
      return json({ system: "SmartCenter AI", version: "staging-2.2-observability", status: "degraded", environment: "testing", database: "offline" }, 503, origin);
    }
  }
  if (path === "/api/login" && request.method === "POST") {
    if (!env.APP_LOGIN_PASSWORD || !env.APP_AUTH_SECRET || env.APP_AUTH_SECRET.length < 32)
      return json({ error: "Authentication is not configured" }, 503, origin);
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400, origin); }
    if (typeof body.password !== "string" || body.password.length > 200)
      return json({ error: "Invalid credentials" }, 401, origin);
    const attempt = await consumeLoginAttempt(env.DB, request);
    if (!attempt.allowed) return json({ error: "Too many login attempts. Try again in 15 minutes." }, 429, origin);
    if (body.password !== env.APP_LOGIN_PASSWORD)
      return json({ error: "Invalid credentials" }, 401, origin);
    await env.DB.prepare("DELETE FROM login_attempts WHERE ip_hash = ?").bind(attempt.ipHash).run();
    return json({ token: await issueToken(env), expiresIn: SESSION_SECONDS }, 200, origin);
  }
  if (path.startsWith("/api/") && !(await authorized(request, env)))
    return json({ error: "Authentication required" }, 401, origin);

  if (path === "/api/ai/status" && request.method === "GET") {
    const budget = Number(env.AI_MONTHLY_BUDGET_USD || 0);
    const inputRate = Number(env.AI_INPUT_USD_PER_1M);
    const outputRate = Number(env.AI_OUTPUT_USD_PER_1M);
    const configured = Boolean(
      env.OPENAI_API_KEY &&
      env.OPENAI_MODEL &&
      Number.isFinite(budget) && budget > 0 &&
      Number.isFinite(inputRate) && inputRate > 0 &&
      Number.isFinite(outputRate) && outputRate > 0
    );
    return json({
      provider: "openai",
      enabled: env.AI_ENABLED === "true" && configured,
      ready: configured,
      keyConfigured: Boolean(env.OPENAI_API_KEY),
      modelConfigured: Boolean(env.OPENAI_MODEL),
      budgetConfigured: Number.isFinite(budget) && budget > 0,
      pricingConfigured: Number.isFinite(inputRate) && inputRate > 0 && Number.isFinite(outputRate) && outputRate > 0,
      monthlyBudgetUsd: Number.isFinite(budget) && budget > 0 ? budget : 0,
      spending: "not_connected",
      note: "Status only. No OpenAI request is made and no credits are consumed."
    }, 200, origin);
  }
  if (path === "/api/run-audit-once" && request.method === "POST") {
    const now = new Date().toISOString();
    const task = await env.DB.prepare("SELECT id FROM tasks WHERE upper(title) LIKE 'AUDITORIA:%' AND attempt_count < ? AND (scheduled_at IS NULL OR scheduled_at <= ?) AND (status = 'pending' OR (status = 'running' AND (lease_expires_at IS NULL OR lease_expires_at <= ?))) ORDER BY id ASC LIMIT 1").bind(MAX_TASK_ATTEMPTS, now, now).first();
    if (!task) return json({ ok: false, message: "Nenhuma tarefa AUDITORIA vencida e elegível encontrada." }, 404, origin);
    const results = await executeStagingTasks(env.DB, now, task.id);
    const result = results.find(item => item.id === task.id) || { id: task.id, status: "not_processed" };
    return json({ ok: result.status === "completed", task: result }, result.status === "completed" ? 200 : 409, origin);
  }
  if (path === "/api/agent-runs" && request.method === "GET") {
    const requested = Number(new URL(request.url).searchParams.get("limit") || 10);
    const limit = Number.isFinite(requested) ? Math.min(20, Math.max(1, Math.floor(requested))) : 10;
    const rows = await env.DB.prepare(
      "SELECT id, agent_name, task, status, result, started_at, finished_at, created_at FROM agent_runs ORDER BY id DESC LIMIT ?"
    ).bind(limit).all();
    return json({ runs: (rows.results || []).map(row => ({
      id: row.id,
      agent_name: String(row.agent_name || "").slice(0, 80),
      task: String(row.task || "").slice(0, 180),
      status: String(row.status || "").slice(0, 30),
      result: String(row.result || "").slice(0, 2000),
      started_at: row.started_at || null,
      finished_at: row.finished_at || null,
      created_at: row.created_at || null
    })) }, 200, origin);
  }
  if (path === "/api/status" && request.method === "GET") {
    const counts = {};
    for (const table of [...TABLES, "agent_runs"]) {
      const row = await env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first();
      counts[table] = row?.count ?? 0;
    }
    return json({ status: "online", counts }, 200, origin);
  }
  if (path === "/api/data" && request.method === "GET") {
    const data = {};
    for (const table of TABLES) {
      const rows = await env.DB.prepare(`SELECT * FROM ${table} ORDER BY id DESC LIMIT 200`).all();
      data[table] = rows.results || [];
    }
    return json(data, 200, origin);
  }
  if (path === "/api/records" && request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400, origin); }
    const table = body.table;
    if (!TABLES.has(table)) return json({ error: "Unsupported table" }, 400, origin);
    const data = body.data;
    if (!data || typeof data !== "object" || Array.isArray(data)) return json({ error: "Invalid record" }, 400, origin);
    const now = new Date().toISOString();
    let result;
    if (table === "products") {
      if (!validText(data.name, 180) || !validAmount(data.price) || !validOptionalUrl(data.source_url) || !validOptionalUrl(data.affiliate_url))
        return json({ error: "Product name and valid price are required" }, 400, origin);
      result = await env.DB.prepare("INSERT INTO products (name,country,category,price,source_url,affiliate_url,status,created_at) VALUES (?,?,?,?,?,?,?,?)")
        .bind(data.name.trim(), String(data.country || "Global").slice(0,80), String(data.category || "General").slice(0,100),
          Number(data.price), String(data.source_url || "").slice(0,1000), String(data.affiliate_url || "").slice(0,1000), "new", now).run();
    } else if (table === "tasks") {
      if (!validText(data.title, 180) || (data.scheduled_at != null && (typeof data.scheduled_at !== "string" || !Number.isFinite(Date.parse(data.scheduled_at))))) return json({ error: "Task title or scheduled date is invalid" }, 400, origin);
      const scheduledAt = data.scheduled_at == null ? null : new Date(data.scheduled_at).toISOString();
      result = await env.DB.prepare("INSERT INTO tasks (title,description,status,scheduled_at,created_at) VALUES (?,?,?,?,?)")
        .bind(data.title.trim(), String(data.description || "").slice(0,2000), "pending", scheduledAt, now).run();
    } else if (table === "research_items") {
      if (!validText(data.title, 180) || !validOptionalUrl(data.source_url)) return json({ error: "Research title or source URL is invalid" }, 400, origin);
      result = await env.DB.prepare("INSERT INTO research_items (title,country,category,source_url,details,collected_at) VALUES (?,?,?,?,?,?)")
        .bind(data.title.trim(), String(data.country || "Global").slice(0,80), String(data.category || "General").slice(0,100),
          String(data.source_url || "").slice(0,1000), String(data.details || "").slice(0,4000), now).run();
    } else if (table === "campaigns") {
      if (!validText(data.name, 180)) return json({ error: "Campaign name is required" }, 400, origin);
      result = await env.DB.prepare("INSERT INTO campaigns (name,channel,content,status,created_at) VALUES (?,?,?,?,?)")
        .bind(data.name.trim(), String(data.channel || "draft").slice(0,80), String(data.content || "").slice(0,4000), "draft", now).run();
    } else {
      if (!validText(data.type, 40) || !validAmount(data.amount) || !validCurrency(data.currency || "EUR") || (data.entry_date != null && !validDate(data.entry_date)))
        return json({ error: "Finance type and valid amount are required" }, 400, origin);
      result = await env.DB.prepare("INSERT INTO finance_entries (type,description,amount,currency,entry_date) VALUES (?,?,?,?,?)")
        .bind(data.type.slice(0,40), String(data.description || "").slice(0,300), Number(data.amount),
          data.currency || "EUR", data.entry_date || now.slice(0,10)).run();
    }
    return json({ ok: true, id: result.meta?.last_row_id ?? null }, 201, origin);
  }
  return json({ error: "Not found", routes: ["/health", "POST /api/login", "GET /api/status", "GET /api/agent-runs", "GET /api/data", "POST /api/records"] }, 404, origin);
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch {
      return json({ error: "Internal server error" }, 500, request.headers.get("Origin") || "");
    }
  },
  async scheduled(controller, env, ctx) {
    ctx.waitUntil((async () => {
      const now = new Date(controller.scheduledTime || Date.now()).toISOString();
      const results = await executeStagingTasks(env.DB, now);
      await env.DB.prepare("INSERT INTO agent_runs (agent_name,task,status,result,started_at,finished_at,created_at) VALUES (?,?,?,?,?,?,?)")
        .bind("scheduler", "Ciclo de tarefas de homologação", "completed",
          JSON.stringify({ processed: results.length, results }), now, new Date().toISOString(), new Date().toISOString()).run();
    })());
  }
};
