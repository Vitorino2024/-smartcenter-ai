import { executeStagingTasks } from "./task-executor.js";
/** SmartCenter AI Worker v6 — authenticated D1 API foundation.
 * Required Cloudflare configuration:
 *   D1 binding: DB
 *   Secrets: APP_LOGIN_PASSWORD, APP_AUTH_SECRET (32+ random characters)
 *   APP_AUTH_SECRET must never be exposed to the browser or committed.
 * Scheduled task execution is fail-closed and requires ENVIRONMENT=staging
 * plus TASK_EXECUTOR_ENABLED=true. Keep it disabled in production.
 * This release deliberately does not call paid AI APIs. AI agents are not yet enabled.
 */
const ALLOWED_ORIGIN = "https://vitorino2024.github.io";
const SESSION_SECONDS = 8 * 60 * 60;
const TABLES = new Set(["products", "tasks", "research_items", "campaigns", "finance_entries", "suppliers"]);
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
const validAmount = value => Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= 100000000;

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
        system: "SmartCenter AI", version: "6.0", status: "online",
        database: "online",
        authConfigured: Boolean(env.APP_LOGIN_PASSWORD && env.APP_AUTH_SECRET && env.APP_AUTH_SECRET.length >= 32),
        aiMode: "disabled-no-paid-api"
      }, 200, origin);
    } catch {
      return json({ system: "SmartCenter AI", version: "6.0", status: "degraded", database: "offline" }, 503, origin);
    }
  }
  if (path === "/api/login" && request.method === "POST") {
    if (!env.APP_LOGIN_PASSWORD || !env.APP_AUTH_SECRET || env.APP_AUTH_SECRET.length < 32)
      return json({ error: "Authentication is not configured" }, 503, origin);
    if (!env.LOGIN_RATE_LIMITER || typeof env.LOGIN_RATE_LIMITER.limit !== "function")
      return json({ error: "Login rate limiting is not configured" }, 503, origin);
    const clientIp = request.headers.get("cf-connecting-ip");
    if (!clientIp) return json({ error: "Login rate limiting is unavailable" }, 503, origin);
    try {
      const digest = await crypto.subtle.digest("SHA-256", enc(clientIp));
      const key = b64url(digest);
      const { success } = await env.LOGIN_RATE_LIMITER.limit({ key });
      if (!success) return json({ error: "Too many login attempts. Try again later." }, 429, origin);
    } catch {
      return json({ error: "Login rate limiting is unavailable" }, 503, origin);
    }
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400, origin); }
    if (typeof body.password !== "string" || body.password.length > 200 || body.password !== env.APP_LOGIN_PASSWORD)
      return json({ error: "Invalid credentials" }, 401, origin);
    return json({ token: await issueToken(env), expiresIn: SESSION_SECONDS }, 200, origin);
  }
  if (path.startsWith("/api/") && !(await authorized(request, env)))
    return json({ error: "Authentication required" }, 401, origin);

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
    const clientId = data.client_id === undefined || data.client_id === null || data.client_id === "" ? null : String(data.client_id);
    if (clientId !== null && !/^[A-Za-z0-9_-]{8,100}$/.test(clientId)) return json({ error: "Invalid client idempotency key" }, 400, origin);
    const now = new Date().toISOString();
    let result;
    if (table === "products") {
      if (!validText(data.name, 180) || !validAmount(data.price))
        return json({ error: "Product name and valid price are required" }, 400, origin);
      const productType = data.product_type === undefined || data.product_type === null || data.product_type === "" ? "Afiliado" : data.product_type;
      if (!["Afiliado", "Loja própria", "Dropshipping"].includes(productType))
        return json({ error: "Unsupported product business model" }, 400, origin);
      const sourceUrl = String(data.source_url || "").slice(0,1000);
      const affiliateUrl = String(data.affiliate_url || "").slice(0,1000);
      const sku = String(data.sku || "").trim().slice(0,80);
      const supplierCountry = String(data.supplier_country || "").trim().slice(0,80);
      const supplierUrl = String(data.supplier_url || "").trim().slice(0,1000);
      const shippingMin = data.shipping_days_min === undefined ? 0 : Number(data.shipping_days_min);
      const shippingMax = data.shipping_days_max === undefined ? 0 : Number(data.shipping_days_max);
      const returnPolicy = String(data.return_policy || "").trim().slice(0,1000);
      const supplierVerified = data.supplier_verified === true || data.supplier_verified === 1 ? 1 : 0;
      const cost = data.cost === undefined || data.cost === null || data.cost === "" ? 0 : Number(data.cost);
      const stock = data.stock === undefined || data.stock === null || data.stock === "" ? 0 : Number(data.stock);
      if (!Number.isFinite(cost) || cost < 0 || cost > 100000000 || !Number.isInteger(stock) || stock < 0 || stock > 2147483647)
        return json({ error: "Invalid own-store cost or stock" }, 400, origin);
      if (productType === "Afiliado" && !(affiliateUrl.toLowerCase().startsWith("https://") || affiliateUrl.toLowerCase().startsWith("http://")))
        return json({ error: "A valid affiliate URL is required" }, 400, origin);
      if (productType === "Dropshipping" && (!validText(data.supplier,180) || !validText(supplierCountry,80) || !/^https:\/\//i.test(supplierUrl) || !Number.isFinite(cost) || cost < 0 || !Number.isInteger(shippingMin) || !Number.isInteger(shippingMax) || shippingMin < 1 || shippingMax < shippingMin || shippingMax > 365 || supplierVerified !== 1))
        return json({ error: "Dropshipping requires a verified supplier, HTTPS supplier URL, origin country, valid cost and delivery window" }, 400, origin);
      result = await env.DB.prepare("INSERT INTO products (name,country,category,product_type,price,source_url,affiliate_url,sku,cost,stock,supplier,supplier_country,supplier_url,shipping_days_min,shipping_days_max,return_policy,supplier_verified,status,created_at,client_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(client_id) DO NOTHING")
        .bind(data.name.trim(), String(data.country || "Global").slice(0,80), String(data.category || productType).slice(0,100),
          productType, Number(data.price), sourceUrl, affiliateUrl, sku, cost, stock,
          String(data.supplier || "").trim().slice(0,180), supplierCountry, supplierUrl, shippingMin, shippingMax, returnPolicy, supplierVerified, "new", now, clientId).run();
    } else if (table === "tasks") {
      if (!validText(data.title, 180)) return json({ error: "Task title is required" }, 400, origin);
      result = await env.DB.prepare("INSERT INTO tasks (title,description,status,scheduled_at,created_at,client_id) VALUES (?,?,?,?,?,?) ON CONFLICT(client_id) DO NOTHING")
        .bind(data.title.trim(), String(data.description || "").slice(0,2000), "pending", data.scheduled_at || null, now, clientId).run();
    } else if (table === "research_items") {
      if (!validText(data.title, 180)) return json({ error: "Research title is required" }, 400, origin);
      result = await env.DB.prepare("INSERT INTO research_items (title,country,category,source_url,details,collected_at) VALUES (?,?,?,?,?,?)")
        .bind(data.title.trim(), String(data.country || "Global").slice(0,80), String(data.category || "General").slice(0,100),
          String(data.source_url || "").slice(0,1000), String(data.details || "").slice(0,4000), now).run();
    } else if (table === "campaigns") {
      if (!validText(data.name, 180)) return json({ error: "Campaign name is required" }, 400, origin);
      result = await env.DB.prepare("INSERT INTO campaigns (name,channel,content,status,created_at) VALUES (?,?,?,?,?)")
        .bind(data.name.trim(), String(data.channel || "draft").slice(0,80), String(data.content || "").slice(0,4000), "draft", now).run();
    } else if (table === "suppliers") {
      const minDays = Number(data.shipping_days_min);
      const maxDays = Number(data.shipping_days_max);
      const rating = data.rating === undefined || data.rating === null || data.rating === "" ? 0 : Number(data.rating);
      const website = String(data.website || "").trim();
      const unitCost = Number(data.unit_cost);
      if (!validText(data.name,180) || !validText(data.category,120) || !validText(data.country,80) || !/^https:\/\//i.test(website) || !Number.isFinite(unitCost) || unitCost < 0 || unitCost > 100000000 || !Number.isInteger(minDays) || !Number.isInteger(maxDays) || minDays < 1 || maxDays < minDays || maxDays > 365 || !Number.isFinite(rating) || rating < 0 || rating > 5)
        return json({ error: "Supplier details, HTTPS website, cost, delivery window or rating are invalid" }, 400, origin);
      result = await env.DB.prepare("INSERT INTO suppliers (name,category,country,website,unit_cost,shipping_days_min,shipping_days_max,rating,notes,user_checked,created_at,client_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(client_id) DO NOTHING")
        .bind(data.name.trim(), data.category.trim(), data.country.trim(), website.slice(0,1000), unitCost, minDays, maxDays, rating, String(data.notes || "").trim().slice(0,1000), data.user_checked === true || data.user_checked === 1 ? 1 : 0, now, clientId).run();
    } else {
      if (!validText(data.type, 40) || !validAmount(data.amount))
        return json({ error: "Finance type and valid amount are required" }, 400, origin);
      result = await env.DB.prepare("INSERT INTO finance_entries (type,description,amount,currency,entry_date,client_id) VALUES (?,?,?,?,?,?) ON CONFLICT(client_id) DO NOTHING")
        .bind(data.type.slice(0,40), String(data.description || "").slice(0,300), Number(data.amount),
          String(data.currency || "EUR").slice(0,3), String(data.entry_date || now.slice(0,10)), clientId).run();
    }
    const saved = clientId ? await env.DB.prepare(`SELECT id FROM ${table} WHERE client_id = ?`).bind(clientId).first() : null;
    if (clientId && (!saved || saved.id === undefined || saved.id === null)) return json({ error: "Idempotent record could not be confirmed" }, 500, origin);
    return json({ ok: true, id: saved?.id ?? result.meta?.last_row_id ?? null, duplicate: Boolean(clientId && result.meta?.changes === 0) }, 201, origin);
  }
  return json({ error: "Not found", routes: ["/health", "POST /api/login", "GET /api/status", "GET /api/data", "POST /api/records"] }, 404, origin);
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
    if (env.ENVIRONMENT !== "staging" || env.TASK_EXECUTOR_ENABLED !== "true") return;
    ctx.waitUntil((async () => {
      const startedAt = new Date(controller.scheduledTime || Date.now()).toISOString();
      const results = await executeStagingTasks(env.DB, startedAt);
      const finishedAt = new Date().toISOString();
      await env.DB.prepare("INSERT INTO agent_runs (agent_name,task,status,result,started_at,finished_at,created_at) VALUES (?,?,?,?,?,?,?)")
        .bind("scheduler", "Ciclo de tarefas determinístico", "completed",
          JSON.stringify({ processed: results.length, results }), startedAt, finishedAt, finishedAt).run();
    })());
  }
};
