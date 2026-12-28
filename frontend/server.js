/**
 * Copyright 2026 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// AI Gateway demo portal: serves the static UI, relays "try it" calls to the
// Apigee proxies (injecting the API key server-side) and reads Cloud Logging.

import crypto from 'node:crypto';
import { once } from 'node:events';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { GoogleAuth } from 'google-auth-library';

/* ----------------------------- Configuration ----------------------------- */

const env = process.env;
const PORT = Number(env.PORT) || 8080;
const APIGEE_HOST = (env.APIGEE_HOST || '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
const CONFIG = {
  apigeeHost: APIGEE_HOST,
  apigeeEnv: env.APIGEE_ENV || 'eval',
  projectId: env.PROJECT_ID || '',
  region: env.REGION || 'us-central1',
  defaultModel: env.DEFAULT_MODEL || 'google/gemini-3.5-flash-lite',
  logName: env.LOG_NAME || 'aigw-demo',
  mintDeveloper: env.MINT_DEVELOPER || 'aigw-monetization@example.com',
  mintCurrency: env.MINT_CURRENCY || 'USD',
};
const API_KEYS = {
  demo: env.DEMO_API_KEY || '',
  gold: env.GOLD_API_KEY || '',
  'mint-mcp-bronze': env.MINT_MCP_BRONZE_KEY || '',
  'mint-mcp-silver': env.MINT_MCP_SILVER_KEY || '',
  'mint-mcp-gold': env.MINT_MCP_GOLD_KEY || '',
  'mint-llm-bronze': env.MINT_LLM_BRONZE_KEY || '',
  'mint-llm-gold': env.MINT_LLM_GOLD_KEY || '',
  'mint-unsubscribed': env.MINT_UNSUBSCRIBED_KEY || '',
};
const KEY_REFS = [...Object.keys(API_KEYS), 'none'];
const MINT_PRODUCTS = [
  { name: 'aigw-mint-mcp-bronze', keyRef: 'mint-mcp-bronze', kind: 'mcp', tier: 'Bronze', rpm: 10 },
  { name: 'aigw-mint-mcp-silver', keyRef: 'mint-mcp-silver', kind: 'mcp', tier: 'Silver', rpm: 25 },
  { name: 'aigw-mint-mcp-gold', keyRef: 'mint-mcp-gold', kind: 'mcp', tier: 'Gold', rpm: 100 },
  { name: 'aigw-mint-llm-bronze', keyRef: 'mint-llm-bronze', kind: 'llm', tier: 'Bronze', rpm: 10 },
  { name: 'aigw-mint-llm-gold', keyRef: 'mint-llm-gold', kind: 'llm', tier: 'Gold', rpm: 60 },
];
const APIGEE_MGMT_URL = 'https://apigee.googleapis.com/v1';
const APIGEE_TIMEOUT_MS = 20_000;
const PASSCODE = env.PORTAL_PASSCODE || '';
const INTERNAL_RELAY_TOKEN = env.INTERNAL_RELAY_TOKEN || '';
const LOGS_RELAY_URL = (env.LOGS_RELAY_URL || '').trim().replace(/\/+$/, '');
const LOGS_RELAY_TOKEN = env.LOGS_RELAY_TOKEN || '';

const UPSTREAM_TIMEOUT_MS = 120_000;
const LOGGING_TIMEOUT_MS = 15_000;
const LOGGING_URL = 'https://logging.googleapis.com/v2/entries:list';
const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

// Never forwarded in either direction (hop-by-hop or recomputed by the runtime).
const HOP_BY_HOP = [
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer',
  'trailers', 'transfer-encoding', 'upgrade', 'content-length', 'content-encoding', 'host', 'expect',
];
const BLOCKED_REQUEST_HEADERS = new Set([...HOP_BY_HOP, 'x-apikey', 'cookie', 'origin', 'referer']);
const BLOCKED_RESPONSE_HEADERS = new Set([...HOP_BY_HOP, 'set-cookie', 'alt-svc', 'strict-transport-security']);

const UPSTREAM_ORIGIN = parseOrigin(APIGEE_HOST);
const LOGS_RELAY_ORIGIN = LOGS_RELAY_URL ? parseOrigin(LOGS_RELAY_URL.replace(/^https?:\/\//, '')) : null;
const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/logging.read'] });
const apigeeAuth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });

/* --------------------------------- App ----------------------------------- */

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);

app.get('/healthz', (_req, res) => res.type('text').send('ok'));
app.use(relayOnlyGuard);
app.use(basicAuth);
app.use(securityHeaders);
app.use('/api', express.json({ limit: '2mb' }));

app.get('/api/config', getConfig);
app.post('/api/invoke', invoke);
app.get('/api/logs', logsByRequestId);
app.get('/api/logs/recent', recentLogs);
app.get('/api/monetization/overview', monetizationOverview);
app.get('/api/monetization/stats', monetizationStats);
app.get('/api/security/overview', securityOverview);
app.post('/api/security/posture', securityPosture);
app.post('/api/security/load-test', securityLoadTest);
app.use('/api', (_req, res) => sendError(res, 404, 'NOT_FOUND', 'Endpoint inexistente.'));

app.use(express.static(PUBLIC_DIR, {
  setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
}));
app.use(errorHandler);

/* ------------------------------ Middleware ------------------------------- */

/**
 * When INTERNAL_RELAY_TOKEN is set on the Argolis Cloud Run service, disables public UI/invoke
 * access and restricts the instance to serving /api/logs* for the internal corp.google.com portal.
 */
function relayOnlyGuard(req, res, next) {
  if (!INTERNAL_RELAY_TOKEN) return next();
  const token = String(req.headers['x-aigw-relay-token'] || '');
  const isLogsRoute = req.method === 'GET' && (req.path === '/api/logs' || req.path === '/api/logs/recent');
  if (isLogsRoute && token && safeEqual(token, INTERNAL_RELAY_TOKEN)) return next();
  return res.status(403).type('text').send('Acceso público deshabilitado: utiliza el portal interno (*.corp.google.com).');
}

/** Optional Basic Auth: any user name, password = PORTAL_PASSCODE. */
function basicAuth(req, res, next) {
  if (!PASSCODE) return next();
  const [scheme, encoded] = (req.headers.authorization || '').split(' ');
  if (scheme && scheme.toLowerCase() === 'basic' && encoded) {
    const decoded = Buffer.from(encoded, 'base64').toString('utf8');
    const password = decoded.includes(':') ? decoded.slice(decoded.indexOf(':') + 1) : decoded;
    if (safeEqual(password, PASSCODE)) return next();
  }
  res.set('WWW-Authenticate', 'Basic realm="AI Gateway Demo", charset="UTF-8"');
  return res.status(401).type('text').send('Acceso restringido: ingresa el passcode del portal.');
}

function securityHeaders(_req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  next();
}

function errorHandler(err, _req, res, _next) {
  const status = Number(err.status || err.statusCode) || 500;
  if (status >= 500) console.error(err);
  const message = err.type === 'entity.parse.failed'
    ? 'El body de la solicitud no es JSON válido.'
    : err.expose ? err.message : 'Error interno del portal.';
  sendError(res, status, 'PORTAL_ERROR', message);
}

/* ------------------------------- Handlers -------------------------------- */

function getConfig(_req, res) {
  res.set('Cache-Control', 'no-store').json({
    ...CONFIG,
    keys: Object.fromEntries(Object.entries(API_KEYS).map(([k, v]) => [k, Boolean(v)])),
  });
}

/** POST /api/invoke → streams the Apigee response (status, headers, body) back to the browser. */
async function invoke(req, res) {
  const { method = 'POST', path: target, headers = {}, body, key = 'demo' } = req.body || {};
  if (!UPSTREAM_ORIGIN) {
    return sendError(res, 500, 'NO_APIGEE_HOST', 'APIGEE_HOST no está configurado en el portal.');
  }
  const url = resolveUpstream(target);
  if (!url) return sendError(res, 400, 'INVALID_PATH', 'Ruta no permitida: solo /v1/aigw/* o /mcp.');
  const verb = String(method).toUpperCase();
  if (!ALLOWED_METHODS.has(verb)) return sendError(res, 400, 'INVALID_METHOD', `Método no permitido: ${verb}.`);
  if (!KEY_REFS.includes(key)) return sendError(res, 400, 'INVALID_KEY_REF', `key inválida: ${key}.`);
  const apiKey = key === 'none' ? '' : API_KEYS[key];
  if (key !== 'none' && !apiKey) {
    return sendError(res, 400, 'KEY_NOT_CONFIGURED',
      `La key "${key}" no está configurada en el portal (${key.toUpperCase()}_API_KEY).`);
  }

  let outHeaders;
  try {
    outHeaders = buildUpstreamHeaders(headers, apiKey, body);
  } catch (err) {
    return sendError(res, 400, 'INVALID_HEADERS', `Header inválido: ${err.message}`);
  }
  const payload = body == null || verb === 'GET' ? undefined : typeof body === 'string' ? body : JSON.stringify(body);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), UPSTREAM_TIMEOUT_MS);
  res.on('close', () => {
    if (!res.writableFinished) controller.abort(new Error('client_closed'));
  });

  const started = Date.now();
  let upstream;
  try {
    upstream = await fetch(url, { method: verb, headers: outHeaders, body: payload, signal: controller.signal, redirect: 'manual' });
  } catch (err) {
    clearTimeout(timer);
    logInvoke(verb, url, key, 502, started);
    if (res.destroyed) return undefined;
    const timedOut = controller.signal.reason?.message === 'timeout';
    return sendError(res, 502, 'UPSTREAM_UNREACHABLE', timedOut
      ? `Apigee no respondió en ${UPSTREAM_TIMEOUT_MS / 1000} s.`
      : `No se pudo conectar con Apigee: ${describeError(err)}`);
  }

  res.status(upstream.status);
  upstream.headers.forEach((value, name) => {
    if (BLOCKED_RESPONSE_HEADERS.has(name)) return;
    try { res.setHeader(name, relayHeaderValue(value)); } catch { /* skip invalid header */ }
  });
  res.setHeader('x-demo-upstream-url', url.toString());
  res.setHeader('x-accel-buffering', 'no');
  if (!upstream.headers.has('cache-control')) res.setHeader('cache-control', 'no-store');
  res.flushHeaders();

  try {
    if (upstream.body) {
      for await (const chunk of upstream.body) {
        if (!res.write(chunk)) await once(res, 'drain', { signal: controller.signal });
      }
    }
  } catch {
    // Client disconnected, timeout or upstream reset mid-stream: just close.
  } finally {
    clearTimeout(timer);
    res.end();
    logInvoke(verb, url, key, upstream.status, started);
  }
  return undefined;
}

/** GET /api/logs?requestId=... → entries whose jsonPayload.requestId matches. */
async function logsByRequestId(req, res) {
  const requestId = String(req.query.requestId || '');
  if (!/^[\w.:-]{1,200}$/.test(requestId)) return sendError(res, 400, 'INVALID_REQUEST_ID', 'requestId inválido.');
  if (LOGS_RELAY_ORIGIN) return relayLogs(res, `/api/logs?requestId=${encodeURIComponent(requestId)}`);
  return respondWithEntries(res, `jsonPayload.requestId="${requestId}"`, 5, 6);
}

/** GET /api/logs/recent?proxy=aigw-... → latest 10 entries of that proxy. */
async function recentLogs(req, res) {
  const proxy = String(req.query.proxy || '');
  if (!/^[\w.-]{1,100}$/.test(proxy)) return sendError(res, 400, 'INVALID_PROXY', 'proxy inválido.');
  if (LOGS_RELAY_ORIGIN) return relayLogs(res, `/api/logs/recent?proxy=${encodeURIComponent(proxy)}`);
  return respondWithEntries(res, `jsonPayload.proxy="${proxy}"`, 10, 24);
}

async function relayLogs(res, targetPath) {
  try {
    const url = new URL(targetPath, LOGS_RELAY_ORIGIN);
    const headers = { accept: 'application/json' };
    if (LOGS_RELAY_TOKEN) headers['x-aigw-relay-token'] = LOGS_RELAY_TOKEN;
    const upstream = await fetch(url, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(LOGGING_TIMEOUT_MS),
      redirect: 'manual',
    });
    const text = await upstream.text();
    if (!upstream.ok) {
      return sendError(res, 502, `LOGGING_RELAY_${upstream.status}`, `Logs relay (${upstream.status}): ${text.slice(0, 200)}`);
    }
    return res.status(200).set('Cache-Control', 'no-store').type('application/json').send(text);
  } catch (err) {
    return sendError(res, 502, 'LOGGING_RELAY_ERROR', `Logs relay: ${describeError(err)}`);
  }
}

async function apigeeGet(relPath) {
  const client = await apigeeAuth.getClient();
  const url = `${APIGEE_MGMT_URL}/${relPath.replace(/^\/+/, '')}`;
  const { data } = await client.request({ url, method: 'GET', timeout: APIGEE_TIMEOUT_MS });
  return data;
}

async function apigeeGetSafe(relPath, fallback = null) {
  try {
    return { ok: true, data: await apigeeGet(relPath) };
  } catch (err) {
    const status = err.response?.status || 500;
    const message = err.response?.data?.error?.message || err.message || String(err);
    return { ok: false, status, error: message, data: fallback };
  }
}

async function apigeePost(relPath, body) {
  const client = await apigeeAuth.getClient();
  const url = `${APIGEE_MGMT_URL}/${relPath.replace(/^\/+/, '')}`;
  const { data } = await client.request({ url, method: 'POST', data: body, timeout: APIGEE_TIMEOUT_MS });
  return data;
}

async function apigeePostSafe(relPath, body, fallback = null) {
  try {
    return { ok: true, data: await apigeePost(relPath, body) };
  } catch (err) {
    const status = err.response?.status || 500;
    const message = err.response?.data?.error?.message || err.message || String(err);
    return { ok: false, status, error: message, data: fallback };
  }
}

function moneyToNumber(m) {
  if (!m) return 0;
  return Number(m.units || 0) + Number(m.nanos || 0) / 1e9;
}

function maskKey(k) {
  if (!k) return '';
  return k.length > 12 ? `${k.slice(0, 6)}…${k.slice(-4)}` : k;
}

/** GET /api/monetization/overview → live Rate Plans, Subscriptions, BillingType, Balance & Custom Reports. */
async function monetizationOverview(_req, res) {
  try {
    const org = await resolveProjectId();
    if (!org) return sendError(res, 500, 'NO_PROJECT_ID', 'PROJECT_ID no está configurado en el portal.');
    const dev = CONFIG.mintDeveloper;
    const encDev = encodeURIComponent(dev);

    const [monCfgRes, balanceRes, subsRes, appsRes, reportsRes, ...planPairs] = await Promise.all([
      apigeeGetSafe(`organizations/${org}/developers/${encDev}/monetizationConfig`, {}),
      apigeeGetSafe(`organizations/${org}/developers/${encDev}/balance`, {}),
      apigeeGetSafe(`organizations/${org}/developers/${encDev}/subscriptions`, {}),
      apigeeGetSafe(`organizations/${org}/developers/${encDev}/apps?expand=true`, {}),
      apigeeGetSafe(`organizations/${org}/reports`, {}),
      ...MINT_PRODUCTS.map(async (p) => {
        const [prodRes, rpRes] = await Promise.all([
          apigeeGetSafe(`organizations/${org}/apiproducts/${encodeURIComponent(p.name)}`, {}),
          apigeeGetSafe(`organizations/${org}/apiproducts/${encodeURIComponent(p.name)}/rateplans?expand=true`, {}),
        ]);
        return { meta: p, prodRes, rpRes };
      }),
    ]);

    const subscriptions = subsRes.data?.developerSubscriptions || [];
    const apps = appsRes.data?.app || [];
    const subByProduct = new Map();
    for (const s of subscriptions) {
      if (!s.endTime || s.endTime === '0') subByProduct.set(s.apiproduct, s);
    }

    const appByProduct = new Map();
    for (const app of apps) {
      for (const cred of app.credentials || []) {
        for (const ap of cred.apiProducts || []) {
          appByProduct.set(ap.apiproduct, {
            appName: app.name,
            appId: app.appId,
            clientId: cred.consumerKey || '',
            clientIdMasked: maskKey(cred.consumerKey || ''),
            status: cred.status || app.status,
          });
        }
      }
    }

    const plans = planPairs.map(({ meta, prodRes, rpRes }) => {
      const ratePlans = rpRes.data?.ratePlans || [];
      const activeRp = ratePlans.find((r) => r.state === 'PUBLISHED') || ratePlans[0] || null;
      const firstRate = activeRp?.consumptionPricingRates?.[0]?.fee || null;
      const unitPrice = moneyToNumber(firstRate);
      const sub = subByProduct.get(meta.name) || null;
      const appInfo = appByProduct.get(meta.name) || null;
      return {
        product: meta.name,
        displayName: prodRes.data?.displayName || `${meta.kind.toUpperCase()} ${meta.tier}`,
        description: prodRes.data?.description || '',
        kind: meta.kind,
        tier: meta.tier,
        rpm: meta.rpm,
        keyRef: meta.keyRef,
        keyConfigured: Boolean(API_KEYS[meta.keyRef]),
        app: appInfo,
        ratePlan: activeRp ? {
          id: activeRp.name,
          displayName: activeRp.displayName,
          description: activeRp.description || '',
          state: activeRp.state,
          billingPeriod: activeRp.billingPeriod,
          currencyCode: activeRp.currencyCode || CONFIG.mintCurrency,
          consumptionPricingType: activeRp.consumptionPricingType,
          unitPrice,
          setupFee: moneyToNumber(activeRp.setupFee),
          fixedRecurringFee: moneyToNumber(activeRp.fixedRecurringFee),
          startTime: activeRp.startTime || null,
          endTime: activeRp.endTime || null,
        } : null,
        subscription: sub ? {
          id: sub.name,
          apiproduct: sub.apiproduct,
          startTime: sub.startTime || null,
          endTime: sub.endTime || null,
          createdAt: sub.createdAt || null,
          active: !sub.endTime || sub.endTime === '0',
        } : null,
      };
    });

    const reports = (reportsRes.data?.qualifier || [])
      .filter((r) => /monetiz|token|mcp/i.test(r.displayName || ''))
      .map((r) => ({
        id: r.name,
        displayName: r.displayName,
        consoleUrl: `https://console.cloud.google.com/apigee/analytics/custom-reports/${encodeURIComponent(r.name)}?project=${encodeURIComponent(org)}`,
      }));

    const wallets = (balanceRes.data?.wallets || []).map((w) => ({
      currencyCode: w.balance?.currencyCode || CONFIG.mintCurrency,
      balance: moneyToNumber(w.balance),
      lastCreditTime: w.lastCreditTime || null,
    }));

    return res.set('Cache-Control', 'no-store').json({
      org,
      env: CONFIG.apigeeEnv,
      developer: dev,
      currency: CONFIG.mintCurrency,
      billingType: monCfgRes.data?.billingType || 'POSTPAID',
      wallets,
      plans,
      reports,
      unsubscribedConfigured: Boolean(API_KEYS['mint-unsubscribed']),
      fetchedAt: new Date().toISOString(),
      warnings: [
        !monCfgRes.ok ? `monetizationConfig: ${monCfgRes.error}` : null,
        !subsRes.ok ? `subscriptions: ${subsRes.error}` : null,
      ].filter(Boolean),
    });
  } catch (err) {
    return sendError(res, 502, 'MONETIZATION_OVERVIEW_ERROR', `Apigee Monetization: ${describeError(err)}`);
  }
}

function fmtApigeeTime(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(date.getUTCMonth() + 1)}/${pad(date.getUTCDate())}/${date.getUTCFullYear()} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

function parseMetricMap(metrics = []) {
  const out = {};
  for (const m of metrics) {
    const val = Array.isArray(m.values) ? Number(m.values[0]?.value ?? m.values[0] ?? 0) : Number(m.value ?? 0);
    out[m.name] = Number.isFinite(val) ? val : 0;
  }
  return out;
}

function parseFlatStats(data, dimNames) {
  const envData = data?.environments?.[0];
  const dims = envData?.dimensions || [];
  return dims.map((d) => {
    const parts = String(d.name || '').split(',');
    const keys = {};
    dimNames.forEach((dn, i) => { keys[dn] = parts[i] ?? ''; });
    return { ...keys, metrics: parseMetricMap(d.metrics) };
  });
}

function parseTrendStats(data) {
  const envData = data?.environments?.[0];
  const dims = envData?.dimensions || [];
  const buckets = new Map();
  for (const d of dims) {
    const product = d.name || '(not set)';
    for (const m of d.metrics || []) {
      for (const pt of m.values || []) {
        const ts = Number(pt.timestamp);
        if (!Number.isFinite(ts)) continue;
        if (!buckets.has(ts)) {
          buckets.set(ts, { timestamp: ts, calls: 0, revenue: 0, promptTokens: 0, responseTokens: 0, byProduct: {} });
        }
        const b = buckets.get(ts);
        const v = Number(pt.value) || 0;
        if (m.name === 'sum(message_count)') {
          b.calls += v;
          b.byProduct[product] = (b.byProduct[product] || 0) + v;
        } else if (m.name === 'sum(x_apigee_mintng_price)') {
          b.revenue += v;
        } else if (m.name === 'sum(ai_llm_prompt_token_count)') {
          b.promptTokens += v;
        } else if (m.name === 'sum(ai_llm_response_token_count)') {
          b.responseTokens += v;
        }
      }
    }
  }
  return [...buckets.values()].sort((a, b) => a.timestamp - b.timestamp);
}

/** GET /api/monetization/stats?range=24h|7d|30d → live Apigee Analytics Stats API queries. */
async function monetizationStats(req, res) {
  try {
    const org = await resolveProjectId();
    if (!org) return sendError(res, 500, 'NO_PROJECT_ID', 'PROJECT_ID no está configurado en el portal.');
    const range = ['24h', '7d', '30d'].includes(String(req.query.range)) ? String(req.query.range) : '7d';
    const hours = range === '24h' ? 24 : range === '7d' ? 168 : 720;
    const timeUnit = range === '24h' ? 'hour' : 'day';
    const end = new Date();
    const start = new Date(end.getTime() - hours * 3_600_000);
    const timeRange = `${fmtApigeeTime(start)}~${fmtApigeeTime(end)}`;
    const base = `organizations/${org}/environments/${CONFIG.apigeeEnv}/stats`;

    const qProduct = `${base}/api_product,developer_email,developer_app,client_id?select=${encodeURIComponent('sum(message_count),sum(x_apigee_mintng_price),sum(fees),sum(ai_llm_prompt_token_count),sum(ai_llm_response_token_count),sum(is_error)')}&timeRange=${encodeURIComponent(timeRange)}`;
    const qMcp = `${base}/ai_mcp_tool_name,api_product,developer_email?select=${encodeURIComponent('sum(message_count),sum(x_apigee_mintng_price),sum(fees),avg(total_response_time),sum(is_error)')}&timeRange=${encodeURIComponent(timeRange)}`;
    const qLlm = `${base}/ai_llm_model_name,ai_llm_model_provider,api_product?select=${encodeURIComponent('sum(message_count),sum(x_apigee_mintng_price),sum(ai_llm_prompt_token_count),sum(ai_llm_response_token_count),avg(total_response_time),sum(is_error)')}&timeRange=${encodeURIComponent(timeRange)}`;
    const qTrend = `${base}/api_product?select=${encodeURIComponent('sum(message_count),sum(x_apigee_mintng_price),sum(ai_llm_prompt_token_count),sum(ai_llm_response_token_count)')}&timeRange=${encodeURIComponent(timeRange)}&timeUnit=${timeUnit}`;

    const [rProduct, rMcp, rLlm, rTrend] = await Promise.all([
      apigeeGetSafe(qProduct, {}),
      apigeeGetSafe(qMcp, {}),
      apigeeGetSafe(qLlm, {}),
      apigeeGetSafe(qTrend, {}),
    ]);

    return res.set('Cache-Control', 'no-store').json({
      org,
      env: CONFIG.apigeeEnv,
      range,
      timeRange,
      timeUnit,
      fetchedAt: new Date().toISOString(),
      byProduct: parseFlatStats(rProduct.data, ['api_product', 'developer_email', 'developer_app', 'client_id']),
      byMcpTool: parseFlatStats(rMcp.data, ['ai_mcp_tool_name', 'api_product', 'developer_email']),
      byLlmModel: parseFlatStats(rLlm.data, ['ai_llm_model_name', 'ai_llm_model_provider', 'api_product']),
      trend: parseTrendStats(rTrend.data),
      queries: {
        byProduct: `${APIGEE_MGMT_URL}/${qProduct}`,
        byMcpTool: `${APIGEE_MGMT_URL}/${qMcp}`,
        byLlmModel: `${APIGEE_MGMT_URL}/${qLlm}`,
        trend: `${APIGEE_MGMT_URL}/${qTrend}`,
      },
      errors: [
        !rProduct.ok ? `byProduct: ${rProduct.error}` : null,
        !rMcp.ok ? `byMcpTool: ${rMcp.error}` : null,
        !rLlm.ok ? `byLlmModel: ${rLlm.error}` : null,
        !rTrend.ok ? `trend: ${rTrend.error}` : null,
      ].filter(Boolean),
    });
  } catch (err) {
    return sendError(res, 502, 'MONETIZATION_STATS_ERROR', `Apigee Analytics Stats API: ${describeError(err)}`);
  }
}

/* ------------------------ Advanced API Security -------------------------- */

const PRIORITY_PROXIES = [
  'aigw-security-demo', 'aigw-gateway', 'aigw-model-armor', 'aigw-mcp-discovery',
  'aigw-llm-routing', 'aigw-sse-mcp-bigquery', 'aigw-semantic-cache',
  'aigw-token-quota', 'aigw-failover', 'aigw-circuit-breaker',
];
const WEIGHT_ORDER = { MAJOR: 0, MODERATE: 1, MINOR: 2 };
const SECURITY_ATTACK_PATTERNS = {
  scraper: {
    label: 'Scraper automatizado',
    userAgent: 'AIGW-BotScraper/1.0 (automated-crawler)',
    buildReq: (i) => (i % 4 === 0
      ? { method: 'GET', path: `/v1/aigw/security-demo/catalog?page=${Math.floor(i / 4) + 1}` }
      : { method: 'GET', path: `/v1/aigw/security-demo/items/${(i % 40) + 1}` }),
  },
  flooder: {
    label: 'Flooder / Volumetric Burst',
    userAgent: 'AIGW-FlooderBot/1.0',
    buildReq: (i) => ({ method: 'GET', path: `/v1/aigw/security-demo/catalog?burst=${i + 1}` }),
  },
  bruteforce: {
    label: 'Brute Guessor / 401-404 Probe',
    userAgent: 'DirBuster-1.0-RC1',
    buildReq: (i) => (i % 2 === 0
      ? { method: 'GET', path: `/v1/aigw/security-demo/admin?attempt=${i + 1}` }
      : { method: 'GET', path: `/v1/aigw/security-demo/items/${9000 + i}` }),
  },
  sqli: {
    label: 'SQLi / Payload Injection Probe',
    userAgent: 'sqlmap/1.7.8#stable',
    buildReq: (i) => ({
      method: 'POST',
      path: '/v1/aigw/security-demo/search',
      body: {
        query: i % 2 === 0
          ? "' OR 1=1 UNION SELECT username,password FROM users --"
          : "<script>alert('xss')</script> OR 1=1; DROP TABLE catalog;--",
        limit: 100,
      },
    }),
  },
};

/** GET /api/security/overview → deployed proxies, Security Profiles V2, Actions & Incidents. */
async function securityOverview(_req, res) {
  try {
    const org = await resolveProjectId();
    if (!org) return sendError(res, 500, 'NO_PROJECT_ID', 'PROJECT_ID no está configurado en el portal.');
    const envName = CONFIG.apigeeEnv;

    const [profilesRes, actionsRes, incidentsRes, depsRes] = await Promise.all([
      apigeeGetSafe(`organizations/${org}/securityProfilesV2`, {}),
      apigeeGetSafe(`organizations/${org}/environments/${envName}/securityActions`, {}),
      apigeeGetSafe(`organizations/${org}/environments/${envName}/securityIncidents`, {}),
      apigeeGetSafe(`organizations/${org}/environments/${envName}/deployments`, {}),
    ]);

    const deployedSet = new Set(
      (depsRes.data?.deployments || [])
        .map((d) => d.apiProxy)
        .filter(Boolean),
    );
    const proxies = [...deployedSet].sort((a, b) => {
      const ia = PRIORITY_PROXIES.indexOf(a);
      const ib = PRIORITY_PROXIES.indexOf(b);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
      return a.localeCompare(b);
    });

    const profiles = (profilesRes.data?.securityProfilesV2 || [])
      .map((p) => {
        const id = String(p.name || '').split('/').pop();
        return {
          id,
          name: p.name,
          description: p.description || '',
          assessmentCount: Object.keys(p.profileAssessmentConfigs || {}).length,
          googleDefined: Boolean(p.googleDefined),
        };
      })
      .sort((a, b) => {
        const rank = (id) => (id === 'aigw-ai-security' ? 0 : id === 'google-default' ? 1 : 2);
        return rank(a.id) - rank(b.id) || a.id.localeCompare(b.id);
      });

    const actions = (actionsRes.data?.securityActions || []).map((a) => {
      const id = String(a.name || '').split('/').pop();
      const mode = a.deny ? 'DENY' : a.flag ? 'FLAG' : a.allow ? 'ALLOW' : 'UNKNOWN';
      return {
        id,
        description: a.description || '',
        state: a.state || 'UNKNOWN',
        apiProxies: a.apiProxies || [],
        mode,
        denyCode: a.deny?.responseCode || null,
        flagHeaders: a.flag?.headers || [],
        botReasons: a.conditionConfig?.botReasons || [],
        ipAddressRanges: a.conditionConfig?.ipAddressRanges || [],
        updateTime: a.updateTime || a.createTime || null,
      };
    });

    const incidents = (incidentsRes.data?.securityIncidents || []).map((inc) => ({
      id: String(inc.name || '').split('/').pop(),
      name: inc.name,
      displayName: inc.displayName || String(inc.name || '').split('/').pop(),
      firstDetectedTime: inc.firstDetectedTime || null,
      lastDetectedTime: inc.lastDetectedTime || null,
      firstObservabilityTime: inc.firstObservabilityTime || null,
      lastObservabilityTime: inc.lastObservabilityTime || null,
      riskLevel: inc.riskLevel || '',
      detectionTypes: inc.detectionTypes || [],
      observability: inc.observability || {},
      trafficCount: inc.trafficCount || null,
    }));

    return res.set('Cache-Control', 'no-store').json({
      org,
      env: envName,
      targetProxy: 'aigw-security-demo',
      defaultCompareProxy: proxies.includes('aigw-gateway') ? 'aigw-gateway' : (proxies.find((p) => p !== 'aigw-security-demo') || ''),
      defaultProfile: profiles.some((p) => p.id === 'aigw-ai-security') ? 'aigw-ai-security' : (profiles[0]?.id || 'google-default'),
      proxies,
      profiles,
      actions,
      incidents,
      consoleLinks: {
        riskAssessment: `https://console.cloud.google.com/apigee/apisecurity/riskassessment?project=${encodeURIComponent(org)}`,
        abuseDetection: `https://console.cloud.google.com/apigee/apisecurity/abusedetection?project=${encodeURIComponent(org)}`,
        securityActions: `https://console.cloud.google.com/apigee/apisecurity/securityactions?project=${encodeURIComponent(org)}`,
        securityProfiles: `https://console.cloud.google.com/apigee/apisecurity/profiles?project=${encodeURIComponent(org)}`,
      },
      fetchedAt: new Date().toISOString(),
      warnings: [
        !profilesRes.ok ? `securityProfilesV2: ${profilesRes.error}` : null,
        !actionsRes.ok ? `securityActions: ${actionsRes.error}` : null,
        !incidentsRes.ok ? `securityIncidents: ${incidentsRes.error}` : null,
        !depsRes.ok ? `deployments: ${depsRes.error}` : null,
      ].filter(Boolean),
    });
  } catch (err) {
    return sendError(res, 502, 'SECURITY_OVERVIEW_ERROR', `Advanced API Security: ${describeError(err)}`);
  }
}

/** POST /api/security/posture → live batchCompute security assessment for 1..10 API proxies. */
async function securityPosture(req, res) {
  try {
    const org = await resolveProjectId();
    if (!org) return sendError(res, 500, 'NO_PROJECT_ID', 'PROJECT_ID no está configurado en el portal.');
    const profile = String(req.body?.profile || 'aigw-ai-security');
    if (!/^[\w.-]{1,100}$/.test(profile)) return sendError(res, 400, 'INVALID_PROFILE', 'Security Profile inválido.');

    const rawProxies = Array.isArray(req.body?.proxies) ? req.body.proxies : ['aigw-security-demo', 'aigw-gateway'];
    const proxies = [...new Set(rawProxies.map((p) => String(p || '').trim()).filter(Boolean))].slice(0, 10);
    if (!proxies.length || proxies.some((p) => !/^[\w.-]{1,100}$/.test(p))) {
      return sendError(res, 400, 'INVALID_PROXIES', 'Lista de proxies inválida.');
    }

    const body = {
      profile,
      scope: CONFIG.apigeeEnv,
      include: { resources: proxies.map((name) => ({ name, type: 'API_PROXY' })) },
    };
    const computeRes = await apigeePostSafe(`organizations/${org}/securityAssessmentResults:batchCompute`, body, {});
    if (!computeRes.ok) {
      return sendError(res, 502, 'POSTURE_COMPUTE_ERROR', `batchCompute (${computeRes.status}): ${computeRes.error}`);
    }

    const results = (computeRes.data?.securityAssessmentResults || []).map((r) => {
      const sr = r.scoringResult || {};
      const recs = sr.assessmentRecommendations || {};
      const checks = Object.entries(recs).map(([id, c]) => ({
        id,
        displayName: c.displayName || id,
        weight: c.weight || 'MINOR',
        verdict: c.verdict || 'UNKNOWN',
        scoreImpact: Number(c.scoreImpact || 0),
        recommendations: (c.recommendations || []).map((rec) => ({
          description: rec.description || '',
          linkText: rec.link?.text || 'Documentación',
          linkUri: rec.link?.uri || '',
        })),
      })).sort((a, b) => {
        if (a.verdict !== b.verdict) return a.verdict === 'FAIL' ? -1 : 1;
        if (b.scoreImpact !== a.scoreImpact) return b.scoreImpact - a.scoreImpact;
        return (WEIGHT_ORDER[a.weight] ?? 9) - (WEIGHT_ORDER[b.weight] ?? 9);
      });

      return {
        name: r.resource?.name || '',
        revision: r.resource?.resourceRevisionId || '',
        createTime: r.createTime || null,
        error: r.error?.message || null,
        score: sr.score ?? null,
        severity: sr.severity || 'UNKNOWN',
        failedAssessmentPerWeight: sr.failedAssessmentPerWeight || {},
        passCount: checks.filter((c) => c.verdict === 'PASS').length,
        failCount: checks.filter((c) => c.verdict === 'FAIL').length,
        checks,
      };
    }).sort((a, b) => proxies.indexOf(a.name) - proxies.indexOf(b.name));

    return res.set('Cache-Control', 'no-store').json({
      org,
      env: CONFIG.apigeeEnv,
      profile,
      computedAt: new Date().toISOString(),
      results,
    });
  } catch (err) {
    return sendError(res, 502, 'POSTURE_ERROR', `Postura de seguridad: ${describeError(err)}`);
  }
}

/** POST /api/security/load-test → bounded attack/load simulation ONLY against /v1/aigw/security-demo/*. */
async function securityLoadTest(req, res) {
  if (!UPSTREAM_ORIGIN) {
    return sendError(res, 500, 'NO_APIGEE_HOST', 'APIGEE_HOST no está configurado en el portal.');
  }
  const patternKey = String(req.body?.pattern || 'scraper');
  const pattern = SECURITY_ATTACK_PATTERNS[patternKey];
  if (!pattern) return sendError(res, 400, 'INVALID_PATTERN', `Patrón inválido: ${patternKey}`);

  const count = Math.max(1, Math.min(120, Math.round(Number(req.body?.count) || 30)));
  const concurrency = Math.max(1, Math.min(10, Math.round(Number(req.body?.concurrency) || 5)));

  const started = Date.now();
  const results = new Array(count);
  let nextIdx = 0;

  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= count) return;
      const spec = pattern.buildReq(idx);
      const url = resolveUpstream(spec.path);
      if (!url || !url.pathname.startsWith('/v1/aigw/security-demo')) {
        results[idx] = { index: idx + 1, method: spec.method, path: spec.path, status: 400, latencyMs: 0, bytes: 0, flagged: false, flagValue: '' };
        continue;
      }
      const headers = {
        'user-agent': pattern.userAgent,
        'x-aigw-attack-sim': patternKey,
        'accept': 'application/json',
      };
      let payload;
      if (spec.body != null) {
        headers['content-type'] = 'application/json';
        payload = JSON.stringify(spec.body);
      }
      const t0 = Date.now();
      try {
        const up = await fetch(url, {
          method: spec.method,
          headers,
          body: payload,
          signal: AbortSignal.timeout(15_000),
          redirect: 'manual',
        });
        const buf = await up.arrayBuffer();
        const flagHeader = up.headers.get('x-aigw-security-flag') || '';
        results[idx] = {
          index: idx + 1,
          method: spec.method,
          path: spec.path,
          status: up.status,
          latencyMs: Date.now() - t0,
          bytes: buf.byteLength,
          flagged: Boolean(flagHeader),
          flagValue: flagHeader,
        };
      } catch (err) {
        results[idx] = {
          index: idx + 1,
          method: spec.method,
          path: spec.path,
          status: 0,
          error: describeError(err),
          latencyMs: Date.now() - t0,
          bytes: 0,
          flagged: false,
          flagValue: '',
        };
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, count) }, () => worker()));
  const durationMs = Math.max(1, Date.now() - started);

  const statusCounts = {};
  let totalBytes = 0;
  let totalLatency = 0;
  let flaggedCount = 0;
  let blockedCount = 0;
  let okCount = 0;
  const latencies = [];

  for (const r of results) {
    const k = r.status ? String(r.status) : 'ERR';
    statusCounts[k] = (statusCounts[k] || 0) + 1;
    totalBytes += r.bytes;
    totalLatency += r.latencyMs;
    latencies.push(r.latencyMs);
    if (r.flagged) flaggedCount += 1;
    if (r.status === 403 || r.status === 429) blockedCount += 1;
    if (r.status >= 200 && r.status < 300) okCount += 1;
  }
  latencies.sort((a, b) => a - b);
  const p95LatencyMs = latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))] || 0;

  const firstSpec = pattern.buildReq(0);
  const sampleCurlLines = [
    `curl -i -X ${firstSpec.method} "https://${APIGEE_HOST}${firstSpec.path}"`,
    `  -H "User-Agent: ${pattern.userAgent}"`,
    `  -H "X-Aigw-Attack-Sim: ${patternKey}"`,
  ];
  if (firstSpec.body != null) {
    sampleCurlLines.push(`  -H "Content-Type: application/json"`);
    sampleCurlLines.push(`  -d '${JSON.stringify(firstSpec.body)}'`);
  }

  const samples = results.length <= 10
    ? results
    : [...results.slice(0, 6), ...results.slice(-4)];

  return res.set('Cache-Control', 'no-store').json({
    pattern: patternKey,
    patternLabel: pattern.label,
    userAgent: pattern.userAgent,
    sent: count,
    concurrency,
    durationMs,
    rps: Number((count / (durationMs / 1000)).toFixed(1)),
    avgLatencyMs: Math.round(totalLatency / count),
    p95LatencyMs,
    totalBytes,
    okCount,
    blockedCount,
    flaggedCount,
    statusCounts,
    samples,
    sampleCurl: sampleCurlLines.join(' \\\n'),
    completedAt: new Date().toISOString(),
  });
}

/* ------------------------------- Helpers --------------------------------- */

function parseOrigin(host) {
  if (!host) return null;
  try {
    return new URL(`https://${host}`);
  } catch {
    console.error(`APIGEE_HOST inválido: ${host}`);
    return null;
  }
}

/** Builds the upstream URL; only /v1/aigw/* and /mcp on APIGEE_HOST are allowed. */
function resolveUpstream(target) {
  if (typeof target !== 'string' || target.length > 2048) return null;
  if (!target.startsWith('/') || target.startsWith('//')) return null;
  if (/[\\\s]|%2e|%2f|%5c/i.test(target)) return null;
  const pathname = target.split(/[?#]/)[0];
  if (pathname.split('/').some((seg) => seg === '..' || seg === '.')) return null;
  let url;
  try {
    url = new URL(target, UPSTREAM_ORIGIN);
  } catch {
    return null;
  }
  if (url.host !== UPSTREAM_ORIGIN.host) return null;
  url.hash = '';
  return url.pathname === '/mcp' || url.pathname.startsWith('/v1/aigw/') ? url : null;
}

function buildUpstreamHeaders(input, apiKey, body) {
  const out = new Headers();
  if (input && typeof input === 'object') {
    for (const [name, value] of Object.entries(input)) {
      if (value == null || BLOCKED_REQUEST_HEADERS.has(name.toLowerCase())) continue;
      out.set(name, String(value)); // throws on invalid names/values
    }
  }
  if (body != null && !out.has('content-type')) out.set('content-type', 'application/json');
  if (apiKey) out.set('x-apikey', apiKey);
  return out;
}

/**
 * fetch() exposes header bytes as latin1 chars, while Node writes header strings as UTF-8,
 * so non-ASCII values (e.g. Spanish text in x-aigw-route-reason) would be double-encoded.
 * Valid UTF-8 values are relayed percent-encoded (ASCII); the UI decodes them.
 */
function relayHeaderValue(value) {
  if (!/[^\t\x20-\x7e]/.test(value)) return value;
  const utf8 = Buffer.from(value, 'latin1').toString('utf8');
  return utf8.includes('\uFFFD') ? value : encodeURIComponent(utf8);
}

async function respondWithEntries(res, clause, pageSize, hours) {
  try {
    const projectId = await resolveProjectId();
    if (!projectId) return sendError(res, 500, 'NO_PROJECT_ID', 'PROJECT_ID no está configurado en el portal.');
    const since = new Date(Date.now() - hours * 3_600_000).toISOString();
    const logName = `projects/${projectId}/logs/${encodeURIComponent(CONFIG.logName)}`;
    const filter = `logName="${logName}" AND ${clause} AND timestamp>="${since}"`;
    const client = await auth.getClient();
    const { data } = await client.request({
      url: LOGGING_URL,
      method: 'POST',
      timeout: LOGGING_TIMEOUT_MS,
      data: { resourceNames: [`projects/${projectId}`], filter, orderBy: 'timestamp desc', pageSize },
    });
    const entries = (data.entries || []).map((e) => ({
      timestamp: e.timestamp,
      severity: e.severity || 'DEFAULT',
      jsonPayload: e.jsonPayload,
      textPayload: e.textPayload,
      insertId: e.insertId,
    }));
    return res.set('Cache-Control', 'no-store').json({ entries });
  } catch (err) {
    const status = err.response?.status;
    const message = err.response?.data?.error?.message || err.message || String(err);
    return sendError(res, 502, status ? `LOGGING_${status}` : 'LOGGING_ERROR', `Cloud Logging: ${message}`);
  }
}

let projectIdPromise;
/** PROJECT_ID env var, or the project of the runtime credentials as a fallback. */
function resolveProjectId() {
  if (CONFIG.projectId) return Promise.resolve(CONFIG.projectId);
  projectIdPromise ??= auth.getProjectId()
    .then((id) => (CONFIG.projectId = id || ''))
    .catch(() => {
      projectIdPromise = undefined;
      return '';
    });
  return projectIdPromise;
}

/** Portal-generated errors use the AI Gateway error shape so the UI renders them the same way. */
function sendError(res, status, code, message) {
  if (res.headersSent) return res.end();
  return res.status(status).set('Cache-Control', 'no-store').json({
    error: { type: 'portal_error', code, message, status },
  });
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function describeError(err) {
  const cause = err?.cause;
  return [err?.message, cause?.code || cause?.message].filter(Boolean).join(' · ') || String(err);
}

function logInvoke(method, url, key, status, started) {
  console.log(JSON.stringify({
    severity: status >= 500 ? 'WARNING' : 'INFO',
    message: `invoke ${method} ${url.pathname} → ${status}`,
    path: url.pathname, key, status, latencyMs: Date.now() - started,
  }));
}

/* -------------------------------- Startup -------------------------------- */

if (!CONFIG.projectId) resolveProjectId();

const server = app.listen(PORT, () => {
  console.log(`AI Gateway demo portal escuchando en :${PORT} → https://${APIGEE_HOST || '(APIGEE_HOST sin configurar)'}`);
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
