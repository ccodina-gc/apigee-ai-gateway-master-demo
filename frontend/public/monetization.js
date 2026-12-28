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

// Monetización MCP & LLM view: live Apigee Rate Plans, Subscriptions, Prepaid Balance,
// Analytics Stats API + instant live session telemetry overlay, interactive traffic generator,
// policy pipeline visualizer, and Monetization Trends + Custom Reporting.

import { MCP_HEADERS, chat, mcp } from './scenarios.js';

export const MONETIZATION_NAV = {
  id: 'monetization',
  name: 'Monetización MCP & LLM',
  shortName: 'Monetiz.',
  icon: 'payments',
  color: 'addon-mint',
  addon: true,
  tagline: 'Rate Plans reales, MonetizationLimitsCheck, cuotas por plan y tendencias en vivo (MCP y LLM).',
};

const TRAFFIC_ACTIONS = {
  mcp: [
    {
      id: 'retail-search',
      icon: 'shopping_cart',
      label: 'Retail · searchProducts',
      sub: 'aigw-mcp-discovery · /mcp',
      tool: 'searchProducts',
      proxy: 'aigw-mcp-discovery',
      build: () => ({ method: 'POST', path: '/mcp', headers: MCP_HEADERS, body: mcp('tools/call', { name: 'searchProducts', arguments: { q: 'televisor' } }) }),
    },
    {
      id: 'weather-current',
      icon: 'partly_cloudy_day',
      label: 'Weather · getCurrentWeather',
      sub: 'aigw-mcp-discovery · /mcp',
      tool: 'getCurrentWeather',
      proxy: 'aigw-mcp-discovery',
      build: () => ({ method: 'POST', path: '/mcp', headers: MCP_HEADERS, body: mcp('tools/call', { name: 'getCurrentWeather', arguments: { city: 'Buenos Aires', units: 'celsius' } }) }),
    },
    {
      id: 'mcp-tools-list',
      icon: 'list_alt',
      label: 'MCP Discovery · tools/list',
      sub: 'aigw-mcp-discovery · /mcp',
      tool: 'tools/list',
      proxy: 'aigw-mcp-discovery',
      build: () => ({ method: 'POST', path: '/mcp', headers: MCP_HEADERS, body: mcp('tools/list', {}) }),
    },
    {
      id: 'bq-mcp-list',
      icon: 'database',
      label: 'BigQuery MCP · tools/list',
      sub: 'aigw-sse-mcp-bigquery · /v1/aigw/sse/mcp/bigquery',
      tool: 'tools/list (BigQuery)',
      proxy: 'aigw-sse-mcp-bigquery',
      build: () => ({ method: 'POST', path: '/v1/aigw/sse/mcp/bigquery', headers: MCP_HEADERS, body: mcp('tools/list', {}) }),
    },
  ],
  llm: [
    {
      id: 'llm-google',
      icon: 'flash_on',
      label: 'LLM Routing · Gemini 3.5 Flash',
      sub: 'aigw-llm-routing · x-llm-provider: google',
      model: 'google/gemini-3.5-flash',
      provider: 'google',
      proxy: 'aigw-llm-routing',
      build: () => ({
        method: 'POST',
        path: '/v1/aigw/routing/chat/completions',
        headers: { 'x-llm-provider': 'google' },
        body: chat('Explica en 2 frases cómo monetizar APIs de IA con Apigee.'),
      }),
    },
    {
      id: 'llm-anthropic',
      icon: 'deployed_code',
      label: 'LLM Routing · Claude Sonnet 5.5',
      sub: 'aigw-llm-routing · x-llm-provider: anthropic',
      model: 'claude-sonnet-5-5',
      provider: 'anthropic',
      proxy: 'aigw-llm-routing',
      build: () => ({
        method: 'POST',
        path: '/v1/aigw/routing/chat/completions',
        headers: { 'x-llm-provider': 'anthropic' },
        body: chat('Resume en 2 frases la ventaja de un AI Gateway centralizado.'),
      }),
    },
    {
      id: 'llm-sse',
      icon: 'stream',
      label: 'Gemini SSE Streaming',
      sub: 'aigw-sse-mcp-bigquery · /v1/aigw/sse/chat/completions',
      model: 'google/gemini-3.5-flash-lite',
      provider: 'google',
      proxy: 'aigw-sse-mcp-bigquery',
      build: (cfg) => ({
        method: 'POST',
        path: '/v1/aigw/sse/chat/completions',
        headers: { Accept: 'text/event-stream' },
        body: chat('Lista 3 beneficios de monetizar agentes MCP.', { model: cfg.defaultModel, stream: true }),
      }),
    },
  ],
};

function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false || c === '') continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const ic = (name, cls = '') => h('span', { class: cls ? `ms ${cls}` : 'ms', 'aria-hidden': 'true' }, name);
const fmtMoney = (n, cur = 'USD') => `$${Number(n || 0).toFixed(2)} ${cur}`;
const fmtUnit = (n, cur = 'USD') => `$${Number(n || 0).toFixed(Number(n) < 0.01 ? 4 : 2)} ${cur}`;
const fmtInt = (n) => Math.round(Number(n || 0)).toLocaleString('es-AR');
const fmtDateMs = (ms) => {
  const n = Number(ms);
  if (!n) return '—';
  return new Date(n).toLocaleDateString('es-AR', { year: 'numeric', month: 'short', day: 'numeric' });
};

/* ═══════════════════════════ Module State ══════════════════════════════════ */

const mState = {
  loadingOverview: false,
  loadingStats: false,
  overview: null,
  stats: null,
  error: null,
  filterKind: 'all',        // all | mcp | llm
  selectedProduct: 'aigw-mint-mcp-bronze',
  range: '7d',              // 24h | 7d | 30d
  sourceMode: 'combined',   // combined | stats | session
  reportTab: 'product',     // product | mcp | llm | raw
  showFullKeys: false,
  running: false,
  lastCall: null,           // { status, latencyMs, product, proxy, actionLabel, cost, promptTokens, completionTokens, bodyText, curl, headers, mlcBlocked, quotaExceeded }
  // Instant live session telemetry (overlays Apigee Analytics ingestion lag of 1-3 min)
  session: {
    events: [],             // { ts, product, app, clientId, developer, kind, proxy, tool, model, provider, status, billable, blocked, cost, promptTokens, completionTokens, latencyMs }
    rpmWindow: {},          // product -> { used, allowed, reset }
  },
};

let mountRoot = null;
let sharedConfig = {};
let sharedToast = () => {};
let sharedCopy = () => {};

function rerender() {
  if (!mountRoot) return;
  mountRoot.replaceChildren(buildView());
}

/* ════════════════════════════ Data Fetching ════════════════════════════════ */

async function fetchOverview(force = false) {
  if (mState.loadingOverview && !force) return;
  mState.loadingOverview = true;
  mState.error = null;
  rerender();
  try {
    const res = await fetch('/api/monetization/overview', { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
    mState.overview = data;
    if (data.plans?.length && !data.plans.some((p) => p.product === mState.selectedProduct)) {
      mState.selectedProduct = data.plans[0].product;
    }
  } catch (err) {
    mState.error = err.message || String(err);
  } finally {
    mState.loadingOverview = false;
    rerender();
  }
}

async function fetchStats(range = mState.range) {
  mState.range = range;
  mState.loadingStats = true;
  rerender();
  try {
    const res = await fetch(`/api/monetization/stats?range=${encodeURIComponent(range)}`, { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
    mState.stats = data;
  } catch (err) {
    mState.error = err.message || String(err);
  } finally {
    mState.loadingStats = false;
    rerender();
  }
}

async function refreshAll() {
  await Promise.all([fetchOverview(true), fetchStats(mState.range)]);
  sharedToast('Datos actualizados desde Apigee API');
}

/* ═══════════════════════════ Traffic Runner ════════════════════════════════ */

function planByProduct(productName) {
  return mState.overview?.plans?.find((p) => p.product === productName) || null;
}

function makeCurl(req, keyLabel) {
  const host = sharedConfig.apigeeHost || '<APIGEE_HOST>';
  const lines = [`curl -X ${req.method} "https://${host}${req.path}"`];
  lines.push(`  -H "x-apikey: $${keyLabel}"`);
  for (const [k, v] of Object.entries(req.headers || {})) {
    lines.push(`  -H "${k}: ${v}"`);
  }
  if (req.body) {
    lines.push(`  -H "Content-Type: application/json"`);
    lines.push(`  -d '${JSON.stringify(req.body)}'`);
  }
  return lines.join(' \\\n');
}

async function sendSingleCall(plan, action, { useUnsubscribed = false } = {}) {
  const req = action.build(sharedConfig);
  const keyRef = useUnsubscribed ? 'mint-unsubscribed' : plan.keyRef;
  const started = performance.now();
  const res = await fetch('/api/invoke', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      method: req.method,
      path: req.path,
      headers: req.headers || {},
      body: req.body,
      key: keyRef,
    }),
  });
  const text = await res.text();
  const latencyMs = Math.round(performance.now() - started);
  const headers = {};
  res.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });

  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* SSE or plain text */ }

  let promptTokens = Number(headers['x-aigw-usage-prompt'] || parsed?.usage?.prompt_tokens || 0);
  let completionTokens = Number(headers['x-aigw-usage-completion'] || parsed?.usage?.completion_tokens || 0);
  // Extract usage from SSE final chunk if streaming
  if (!promptTokens && !completionTokens && text.includes('"usage"')) {
    const m = text.match(/"prompt_tokens"\s*:\s*(\d+)[^}]*"completion_tokens"\s*:\s*(\d+)/);
    if (m) { promptTokens = Number(m[1]); completionTokens = Number(m[2]); }
  }

  const unitPrice = plan.ratePlan?.unitPrice || 0;
  const billable = res.status >= 200 && res.status < 300;
  const blocked = res.status === 429 || res.status === 403;
  const cost = billable ? unitPrice : 0;

  const qUsed = headers['x-aigw-quota-used'] ? Number(headers['x-aigw-quota-used']) : null;
  const qAllowed = headers['x-aigw-quota-allowed'] ? Number(headers['x-aigw-quota-allowed']) : null;
  if (!useUnsubscribed && qUsed != null && qAllowed != null) {
    mState.session.rpmWindow[plan.product] = {
      used: qUsed,
      allowed: qAllowed,
      reset: Number(headers['x-aigw-quota-reset'] || 0),
    };
  } else if (!useUnsubscribed && billable) {
    const prev = mState.session.rpmWindow[plan.product] || { used: 0, allowed: plan.rpm, reset: 0 };
    mState.session.rpmWindow[plan.product] = { ...prev, used: prev.used + 1 };
  }

  const ev = {
    ts: Date.now(),
    product: useUnsubscribed ? `${plan.product} (sin suscripción)` : plan.product,
    rawProduct: plan.product,
    app: headers['x-aigw-app'] || (useUnsubscribed ? 'aigw-mint-unsubscribed-app' : plan.app?.appName || ''),
    clientId: useUnsubscribed ? 'unsubscribed' : (plan.app?.clientId || ''),
    developer: headers['x-aigw-developer'] || (useUnsubscribed ? 'aigw-unsubscribed@example.com' : mState.overview?.developer || ''),
    kind: plan.kind,
    proxy: headers['x-aigw-proxy'] || action.proxy,
    tool: action.tool || '',
    model: headers['x-aigw-model'] || action.model || '',
    provider: headers['x-aigw-llm-provider'] || action.provider || '',
    status: res.status,
    billable,
    blocked,
    mlcBlocked: useUnsubscribed && (res.status === 403 || res.status === 429),
    quotaExceeded: res.status === 429,
    cost,
    promptTokens,
    completionTokens,
    latencyMs,
  };
  mState.session.events.push(ev);

  mState.lastCall = {
    ...ev,
    actionLabel: useUnsubscribed ? `${action.label} (Sin suscripción)` : action.label,
    headers,
    bodyText: text.slice(0, 4000),
    curl: makeCurl(req, keyRef.toUpperCase().replace(/-/g, '_')),
    requestId: headers['x-aigw-request-id'] || '',
  };
  rerender();
  return ev;
}

async function runTraffic(plan, action, { count = 1, stopOn429 = false, useUnsubscribed = false } = {}) {
  if (mState.running) return;
  mState.running = true;
  rerender();
  try {
    for (let i = 0; i < count; i += 1) {
      const ev = await sendSingleCall(plan, action, { useUnsubscribed });
      if (stopOn429 && ev.status === 429) {
        sharedToast(`Cuota alcanzada en llamada #${i + 1} (HTTP 429)`, 'warn');
        break;
      }
      if (i + 1 < count) await new Promise((r) => setTimeout(r, 150));
    }
  } catch (err) {
    sharedToast(`Error: ${err.message}`, 'warn');
  } finally {
    mState.running = false;
    rerender();
  }
}

/* ═══════════════════════════ Aggregation Helpers ═══════════════════════════ */

function computeAggregates() {
  const mode = mState.sourceMode; // combined | stats | session
  const useStats = mode === 'combined' || mode === 'stats';
  const useSession = mode === 'combined' || mode === 'session';
  const plans = mState.overview?.plans || [];
  const planMap = new Map(plans.map((p) => [p.product, p]));

  const prodRows = new Map();
  const ensureProd = (prod, info = {}) => {
    if (!prodRows.has(prod)) {
      const p = planMap.get(prod);
      prodRows.set(prod, {
        product: prod,
        displayName: p?.displayName || prod,
        kind: p?.kind || 'other',
        tier: p?.tier || '',
        rpm: p?.rpm || null,
        unitPrice: p?.ratePlan?.unitPrice || 0,
        developer: info.developer || mState.overview?.developer || '—',
        app: info.app || p?.app?.appName || '—',
        clientId: info.clientId || p?.app?.clientId || '',
        statsCalls: 0,
        sessionCalls: 0,
        statsRevenue: 0,
        sessionRevenue: 0,
        statsErrors: 0,
        sessionBlocked: 0,
        promptTokens: 0,
        responseTokens: 0,
      });
    }
    return prodRows.get(prod);
  };

  // Seed all configured monetized plans so they appear even with 0 calls
  for (const p of plans) ensureProd(p.product);

  let totalStatsCalls = 0;
  let totalStatsRev = 0;
  let totalStatsTokens = 0;
  let totalStatsErrors = 0;

  if (useStats && mState.stats?.byProduct) {
    for (const r of mState.stats.byProduct) {
      const prod = r.api_product || '(not set)';
      if (prod === '(not set)') continue;
      const row = ensureProd(prod, {
        developer: r.developer_email,
        app: r.developer_app,
        clientId: r.client_id,
      });
      const calls = r.metrics['sum(message_count)'] || 0;
      const rev = (r.metrics['sum(x_apigee_mintng_price)'] || 0) + (r.metrics['sum(fees)'] || 0);
      const pTok = r.metrics['sum(ai_llm_prompt_token_count)'] || 0;
      const rTok = r.metrics['sum(ai_llm_response_token_count)'] || 0;
      const errs = r.metrics['sum(is_error)'] || 0;
      row.statsCalls += calls;
      row.statsRevenue += rev;
      row.statsErrors += errs;
      row.promptTokens += pTok;
      row.responseTokens += rTok;
      totalStatsCalls += calls;
      totalStatsRev += rev;
      totalStatsTokens += pTok + rTok;
      totalStatsErrors += errs;
    }
  }

  let totalSessCalls = 0;
  let totalSessRev = 0;
  let totalSessTokens = 0;
  let totalSessBlocked = 0;

  const toolMap = new Map();
  const modelMap = new Map();

  if (useStats && mState.stats?.byMcpTool) {
    for (const r of mState.stats.byMcpTool) {
      const tool = r.ai_mcp_tool_name;
      if (!tool || tool === '(not set)') continue;
      const key = `${tool}|${r.api_product}`;
      toolMap.set(key, {
        tool,
        product: r.api_product || '—',
        developer: r.developer_email || '—',
        statsCalls: r.metrics['sum(message_count)'] || 0,
        sessionCalls: 0,
        revenue: (r.metrics['sum(x_apigee_mintng_price)'] || 0) + (r.metrics['sum(fees)'] || 0),
        avgLatency: Math.round(r.metrics['avg(total_response_time)'] || 0),
        errors: r.metrics['sum(is_error)'] || 0,
      });
    }
  }

  if (useStats && mState.stats?.byLlmModel) {
    for (const r of mState.stats.byLlmModel) {
      const model = r.ai_llm_model_name;
      if (!model || model === '(not set)') continue;
      const key = `${model}|${r.api_product}`;
      modelMap.set(key, {
        model,
        provider: r.ai_llm_model_provider || '—',
        product: r.api_product || '—',
        statsCalls: r.metrics['sum(message_count)'] || 0,
        sessionCalls: 0,
        promptTokens: r.metrics['sum(ai_llm_prompt_token_count)'] || 0,
        responseTokens: r.metrics['sum(ai_llm_response_token_count)'] || 0,
        revenue: r.metrics['sum(x_apigee_mintng_price)'] || 0,
        avgLatency: Math.round(r.metrics['avg(total_response_time)'] || 0),
      });
    }
  }

  if (useSession) {
    for (const ev of mState.session.events) {
      const row = ensureProd(ev.rawProduct, { developer: ev.developer, app: ev.app, clientId: ev.clientId });
      if (ev.billable) {
        row.sessionCalls += 1;
        row.sessionRevenue += ev.cost;
        row.promptTokens += ev.promptTokens;
        row.responseTokens += ev.completionTokens;
        totalSessCalls += 1;
        totalSessRev += ev.cost;
        totalSessTokens += ev.promptTokens + ev.completionTokens;
      }
      if (ev.blocked) {
        row.sessionBlocked += 1;
        totalSessBlocked += 1;
      }
      if (ev.tool) {
        const key = `${ev.tool}|${ev.rawProduct}`;
        const cur = toolMap.get(key) || {
          tool: ev.tool, product: ev.rawProduct, developer: ev.developer,
          statsCalls: 0, sessionCalls: 0, revenue: 0, avgLatency: ev.latencyMs, errors: 0,
        };
        cur.sessionCalls += 1;
        cur.revenue += ev.cost;
        if (ev.blocked || ev.status >= 400) cur.errors += 1;
        cur.avgLatency = ev.latencyMs;
        toolMap.set(key, cur);
      }
      if (ev.model) {
        const key = `${ev.model}|${ev.rawProduct}`;
        const cur = modelMap.get(key) || {
          model: ev.model, provider: ev.provider || 'vertex', product: ev.rawProduct,
          statsCalls: 0, sessionCalls: 0, promptTokens: 0, responseTokens: 0, revenue: 0, avgLatency: ev.latencyMs,
        };
        cur.sessionCalls += 1;
        cur.promptTokens += ev.promptTokens;
        cur.responseTokens += ev.completionTokens;
        cur.revenue += ev.cost;
        cur.avgLatency = ev.latencyMs;
        modelMap.set(key, cur);
      }
    }
  }

  // Build trend points: historical Stats API buckets + live "Ahora (sesión)" bucket
  const trendPoints = [];
  if (useStats && mState.stats?.trend?.length) {
    for (const pt of mState.stats.trend) {
      const d = new Date(pt.timestamp);
      const label = mState.range === '24h'
        ? `${String(d.getHours()).padStart(2, '0')}:00`
        : d.toLocaleDateString('es-AR', { month: 'short', day: 'numeric' });
      trendPoints.push({
        label,
        calls: pt.calls,
        revenue: pt.revenue,
        tokens: pt.promptTokens + pt.responseTokens,
        source: 'stats',
      });
    }
  }
  if (useSession && (totalSessCalls > 0 || trendPoints.length === 0)) {
    trendPoints.push({
      label: 'Ahora (vivo)',
      calls: totalSessCalls,
      revenue: totalSessRev,
      tokens: totalSessTokens,
      source: 'session',
    });
  }

  return {
    rows: [...prodRows.values()],
    tools: [...toolMap.values()],
    models: [...modelMap.values()],
    trendPoints,
    totals: {
      calls: totalStatsCalls + totalSessCalls,
      statsCalls: totalStatsCalls,
      sessionCalls: totalSessCalls,
      revenue: totalStatsRev + totalSessRev,
      statsRevenue: totalStatsRev,
      sessionRevenue: totalSessRev,
      tokens: totalStatsTokens + totalSessTokens,
      statsTokens: totalStatsTokens,
      sessionTokens: totalSessTokens,
      blocked: totalStatsErrors + totalSessBlocked,
      statsErrors: totalStatsErrors,
      sessionBlocked: totalSessBlocked,
    },
  };
}

function exportCsv(rows) {
  const header = ['api_product', 'developer_email', 'developer_app', 'client_id', 'quota_rpm', 'calls_stats', 'calls_session', 'unit_price', 'revenue_stats', 'revenue_session', 'tokens_total'];
  const lines = [header.join(',')];
  for (const r of rows) {
    lines.push([
      r.product, r.developer, r.app, r.clientId, r.rpm ?? '',
      r.statsCalls, r.sessionCalls, r.unitPrice,
      r.statsRevenue.toFixed(4), r.sessionRevenue.toFixed(4), r.promptTokens + r.responseTokens,
    ].map((x) => `"${String(x).replace(/"/g, '""')}"`).join(','));
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: `apigee-monetization-${mState.range}.csv` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ═══════════════════════════════ View Builders ═════════════════════════════ */

function renderMintFlow(selectedPlan) {
  const isLlm = selectedPlan?.kind === 'llm';
  const labels = isLlm
    ? ['App', 'VerifyAPIKey', 'MonetizationLimitsCheck', 'Quota', 'Gemini / Claude', 'Stats API & Logging']
    : ['Agente', 'VerifyAPIKey', 'MonetizationLimitsCheck', 'Quota', 'MCP Discovery / BigQuery', 'Stats API & Logging'];
  const last = labels.length - 1;
  const chips = labels.flatMap((label, i) => {
    let kind = 'policy';
    if (i === 0) kind = 'client';
    else if (i === last) kind = 'log';
    else if (/^(gemini|mcp discovery)/i.test(label)) kind = 'backend';
    const iconName = { client: /agente/i.test(label) ? 'smart_toy' : 'devices', log: 'receipt_long', backend: 'cloud' }[kind];
    return [
      i ? h('span', { class: 'flow-arrow', 'aria-hidden': 'true' }, ic('arrow_forward')) : null,
      h('span', { class: `flow-chip ${kind}` }, iconName ? ic(iconName) : null, label),
    ];
  });
  return h('section', { class: 'flow', 'aria-label': 'Cómo funciona' },
    h('span', { class: 'section-label' }, 'Cómo funciona'),
    h('div', { class: 'flow-chips' }, chips));
}

function buildView() {
  const ov = mState.overview;
  const cur = ov?.currency || sharedConfig.mintCurrency || 'USD';
  const agg = computeAggregates();
  const plans = ov?.plans || [];
  const visiblePlans = mState.filterKind === 'all' ? plans : plans.filter((p) => p.kind === mState.filterKind);
  const selectedPlan = planByProduct(mState.selectedProduct) || visiblePlans[0] || plans[0] || null;
  const primaryReport = ov?.reports?.find((r) => /demo 04|monetiz/i.test(r.displayName)) || ov?.reports?.[0] || null;
  const defaultPath = selectedPlan?.kind === 'llm' ? '/v1/aigw/routing/chat/completions' : '/mcp';
  const endpointUrl = `https://${sharedConfig.apigeeHost || '<APIGEE_HOST>'}${defaultPath}`;

  return h('div', { class: 'view cap a-addon-mint mint-view' },
    // Standard capability header (matches all other demos: icon, title, tagline, endpoint)
    h('header', { class: 'cap-head' },
      h('span', { class: 'cap-icon is-addon-icon' }, ic(MONETIZATION_NAV.icon)),
      h('div', { class: 'cap-titles' },
        h('div', { class: 'sec-title-row' },
          h('h1', null, MONETIZATION_NAV.name),
          h('span', { class: 'addon-pill a-addon-mint' }, ic('auto_awesome'), 'ADD-ON')),
        h('p', { class: 'tagline' }, MONETIZATION_NAV.tagline)),
      h('div', { class: 'endpoint', id: 'endpoint' },
        h('span', { class: 'method' }, 'POST'),
        h('code', { class: 'url mono', title: endpointUrl }, endpointUrl),
        h('button', {
          class: 'icon-btn', type: 'button', title: 'Copiar URL', 'aria-label': 'Copiar URL',
          onclick: () => sharedCopy(endpointUrl),
        }, ic('content_copy')))),

    // Standard "Cómo funciona" flow strip
    renderMintFlow(selectedPlan),

    // Compact live metadata & refresh toolbar
    h('div', { class: 'mint-toolbar' },
      h('div', { class: 'mint-badges' },
        h('span', { class: 'chip t-yellow' }, ic('payments'), 'Apigee Monetization Add-on · ', cur),
        ov?.billingType ? h('span', { class: 'chip t-green' }, ic('account_balance_wallet'), ov.billingType) : null,
        ov?.wallets?.length
          ? h('span', { class: 'chip t-green' }, ic('savings'), 'Saldo: ', ov.wallets.map((w) => fmtMoney(w.balance, w.currencyCode)).join(' · '))
          : h('span', { class: 'chip t-gray' }, ic('person'), ov?.developer || sharedConfig.mintDeveloper || '—'),
        primaryReport
          ? h('a', { class: 'chip t-blue mint-link-chip', href: primaryReport.consoleUrl, target: '_blank', rel: 'noopener' },
            ic('analytics'), `Custom Report: ${primaryReport.id.slice(0, 8)}…`, ic('open_in_new'))
          : null),
      h('button', {
        class: 'btn ghost sm', type: 'button', onclick: refreshAll, disabled: mState.loadingOverview || mState.loadingStats,
      }, ic('refresh'), mState.loadingOverview || mState.loadingStats ? 'Actualizando…' : 'Refrescar Apigee API')),

    mState.error ? h('div', { class: 'note mint-err' }, ic('error'), h('span', null, mState.error)) : null,

    // Global KPI Strip
    renderKpiStrip(agg, cur),

    // Step 1: Plan Selector + Live Rate Plan Details
    h('section', { class: 'mint-section' },
      h('div', { class: 'mint-sec-head' },
        h('div', null,
          h('span', { class: 'section-label' }, 'Paso 1 · Planes monetizados y Rate Plans reales'),
          h('p', { class: 'muted sm' }, 'Leído en vivo desde /apiproducts/*/rateplans y /developers/*/subscriptions')),
        h('div', { class: 'mint-seg' },
          ['all', 'mcp', 'llm'].map((k) => h('button', {
            class: `mint-seg-btn${mState.filterKind === k ? ' active' : ''}`,
            type: 'button',
            onclick: () => { mState.filterKind = k; rerender(); },
          }, k === 'all' ? 'Todos (5)' : k === 'mcp' ? 'MCP (3)' : 'LLM (2)')))),
      plans.length
        ? h('div', { class: 'mint-plan-grid' }, visiblePlans.map((p) => renderPlanCard(p, agg, cur)))
        : h('div', { class: 'note' }, ic('hourglass_top'),
          mState.loadingOverview ? 'Consultando Rate Plans y Subscriptions en Apigee…' : 'No se encontraron planes monetizados configurados (ejecuta scripts/05-monetization.sh).'),
      selectedPlan ? renderRatePlanDetail(selectedPlan, cur) : null),

    // Step 2: Policy Pipeline + Interactive Traffic Console
    selectedPlan ? renderTrafficConsole(selectedPlan, cur) : null,

    // Step 3: Trends & Custom Reporting (Stats API + Session overlay)
    renderReportingSection(agg, cur, ov?.reports || []));
}

function renderKpiStrip(agg, cur) {
  const t = agg.totals;
  const kpi = (iconName, label, value, sub, tone) => h('div', { class: `mint-kpi t-${tone}` },
    h('div', { class: 'mint-kpi-top' }, ic(iconName), h('span', null, label)),
    h('strong', { class: 'mint-kpi-val mono' }, value),
    h('span', { class: 'mint-kpi-sub' }, sub));

  return h('section', { class: 'mint-kpi-grid' },
    kpi('bar_chart', 'Llamadas facturables', fmtInt(t.calls),
      `Stats API: ${fmtInt(t.statsCalls)} · Sesión vivo: +${fmtInt(t.sessionCalls)}`, 'blue'),
    kpi('attach_money', 'Costo monetizado', fmtMoney(t.revenue, cur),
      `Stats API: ${fmtMoney(t.statsRevenue, cur)} · Vivo: +${fmtMoney(t.sessionRevenue, cur)}`, 'green'),
    kpi('token', 'Tokens LLM (In + Out)', fmtInt(t.tokens),
      `Stats API: ${fmtInt(t.statsTokens)} · Vivo: +${fmtInt(t.sessionTokens)}`, 'yellow'),
    kpi('block', 'Bloqueos (429 / 403 MLC)', fmtInt(t.blocked),
      `Stats errores: ${fmtInt(t.statsErrors)} · Bloqueos sesión: ${fmtInt(t.sessionBlocked)}`, 'red'));
}

function renderPlanCard(plan, agg, cur) {
  const selected = plan.product === mState.selectedProduct;
  const row = agg.rows.find((r) => r.product === plan.product);
  const calls = (row?.statsCalls || 0) + (row?.sessionCalls || 0);
  const rev = (row?.statsRevenue || 0) + (row?.sessionRevenue || 0);
  const rpmWin = mState.session.rpmWindow[plan.product] || { used: 0, allowed: plan.rpm };
  const pct = Math.min(100, Math.round((rpmWin.used / Math.max(1, rpmWin.allowed)) * 100));
  const rp = plan.ratePlan;

  return h('button', {
    class: `mint-plan-card${selected ? ' active' : ''} kind-${plan.kind}`,
    type: 'button',
    onclick: () => { mState.selectedProduct = plan.product; rerender(); },
  },
  h('div', { class: 'mint-plan-top' },
    h('span', { class: `badge t-${plan.kind === 'mcp' ? 'green' : 'blue'}` }, plan.kind.toUpperCase()),
    h('strong', null, plan.displayName),
    selected ? h('span', { class: 'badge t-yellow' }, 'Seleccionado') : null),
  h('div', { class: 'mint-plan-metrics' },
    h('div', null,
      h('span', { class: 'muted xs' }, 'CUOTA'),
      h('strong', { class: 'mono' }, `${plan.rpm} req/min`)),
    h('div', null,
      h('span', { class: 'muted xs' }, 'TARIFA RATE PLAN'),
      h('strong', { class: 'mono t-green-txt' }, rp ? `${fmtUnit(rp.unitPrice, rp.currencyCode)} / call` : 'Sin Rate Plan'))),
  h('div', { class: 'mint-plan-meta mono xs' },
    h('div', null, h('span', { class: 'muted' }, 'App: '), plan.app?.appName || '—',
      plan.app?.clientIdMasked ? ` (${plan.app.clientIdMasked})` : ''),
    h('div', null, h('span', { class: 'muted' }, 'Consumo: '), `${fmtInt(calls)} calls · ${fmtMoney(rev, cur)}`)),
  h('div', { class: 'mint-bar-wrap' },
    h('div', { class: 'mint-bar-head xs mono' },
      h('span', { class: 'muted' }, `Ventana RPM: ${rpmWin.used} / ${rpmWin.allowed}`),
      h('span', null, `${pct}%`)),
    h('div', { class: 'mint-bar' }, h('div', { class: 'mint-bar-fill', style: `width:${pct}%` }))));
}

function renderRatePlanDetail(plan, cur) {
  const rp = plan.ratePlan;
  const sub = plan.subscription;
  return h('div', { class: 'mint-rp-detail' },
    h('div', { class: 'mint-rp-head' },
      h('div', null,
        h('strong', null, rp?.displayName || `Rate Plan · ${plan.product}`),
        h('div', { class: 'mono xs muted' },
          `Rate Plan ID: ${rp?.id || '—'} · Subscription ID: ${sub?.id || 'Sin suscripción'}`)),
      h('div', { class: 'mint-rp-pills' },
        rp ? h('span', { class: `badge t-${rp.state === 'PUBLISHED' ? 'green' : 'yellow'}` }, rp.state) : null,
        sub?.active ? h('span', { class: 'badge t-blue' }, 'SUSCRIPCIÓN ACTIVA') : h('span', { class: 'badge t-red' }, 'SIN SUSCRIPCIÓN'))),
    h('div', { class: 'mint-rp-grid' },
      h('div', null, h('span', { class: 'muted xs' }, 'CICLO / MODALIDAD'), h('strong', null, `${rp?.billingPeriod || 'MONTHLY'} · ${mState.overview?.billingType || 'POSTPAID'}`)),
      h('div', null, h('span', { class: 'muted xs' }, 'MODELO DE PRECIO'), h('strong', null, rp?.consumptionPricingType || 'FIXED_PER_UNIT')),
      h('div', null, h('span', { class: 'muted xs' }, 'TARIFA UNITARIA'), h('strong', { class: 'mono' }, rp ? fmtUnit(rp.unitPrice, rp.currencyCode || cur) : '—')),
      h('div', null, h('span', { class: 'muted xs' }, 'ACTIVO DESDE'), h('strong', null, fmtDateMs(sub?.startTime || rp?.startTime)))));
}

function renderTrafficConsole(plan, cur) {
  const actions = TRAFFIC_ACTIONS[plan.kind] || [];
  const last = mState.lastCall;

  // Visual policy pipeline status based on lastCall
  const pipeSteps = [
    { id: 'client', label: '1. Client Request', sub: plan.kind === 'mcp' ? 'JSON-RPC 2.0' : 'OpenAI / SSE' },
    { id: 'apikey', label: '2. VerifyAPIKey', sub: plan.app?.appName || plan.product },
    { id: 'mlc', label: '3. MLC-MonetizationCheck', sub: plan.ratePlan ? fmtUnit(plan.ratePlan.unitPrice, cur) : 'Rate Plan' },
    { id: 'quota', label: '4. Quota Enforcement', sub: `${plan.rpm} req/min` },
    { id: 'target', label: '5. Target Backend', sub: plan.kind === 'mcp' ? 'MCP Discovery / BQ' : 'Gemini / Claude' },
    { id: 'ax', label: '6. Analytics & Billing', sub: 'Stats API + Log' },
  ];
  const stepState = (id) => {
    if (!last) return 'idle';
    if (id === 'client') return 'ok';
    if (id === 'apikey') return last.status === 401 ? 'fail' : 'ok';
    if (id === 'mlc') return last.mlcBlocked ? 'fail' : (last.status === 401 ? 'skip' : 'ok');
    if (id === 'quota') return last.quotaExceeded ? 'fail' : (last.mlcBlocked || last.status === 401 ? 'skip' : 'ok');
    if (id === 'target') return last.billable ? 'ok' : (last.blocked || last.status === 401 ? 'skip' : 'fail');
    if (id === 'ax') return 'ok';
    return 'idle';
  };

  return h('section', { class: 'mint-section' },
    h('div', { class: 'mint-sec-head' },
      h('div', null,
        h('span', { class: 'section-label' }, `Paso 2 · Enviar tráfico con ${plan.displayName}`),
        h('p', { class: 'muted sm' }, 'Cada click invoca tus proxies reales en Apigee con la API Key del plan y actualiza el medidor al instante.'))),

    // Policy Pipeline
    h('ol', { class: 'mint-pipe' }, pipeSteps.map((s) => h('li', { class: `mint-pipe-step st-${stepState(s.id)}` },
      h('strong', null, s.label),
      h('span', { class: 'mono xs muted' }, s.sub)))),

    // Interactive buttons grid
    h('div', { class: 'mint-actions-grid' },
      actions.map((act) => h('button', {
        class: 'mint-act-btn',
        type: 'button',
        disabled: mState.running || !plan.keyConfigured,
        onclick: () => runTraffic(plan, act, { count: 1 }),
      },
      ic(act.icon),
      h('span', { class: 'mint-act-txt' },
        h('strong', null, act.label),
        h('span', { class: 'mono xs muted' }, act.sub)),
      h('span', { class: 'badge t-green' }, '+1 call'))),

      // Burst x5 button
      actions[0] ? h('button', {
        class: 'mint-act-btn burst',
        type: 'button',
        disabled: mState.running || !plan.keyConfigured,
        onclick: () => runTraffic(plan, actions[0], { count: 5 }),
      },
      ic('bolt'),
      h('span', { class: 'mint-act-txt' },
        h('strong', null, 'Ráfaga ×5 (generar tendencia)'),
        h('span', { class: 'mono xs muted' }, `5 llamadas seguidas con ${plan.product}`)),
      h('span', { class: 'badge t-blue' }, '×5')) : null,

      // Trigger 429 quota exceeded
      actions[0] ? h('button', {
        class: 'mint-act-btn warn',
        type: 'button',
        disabled: mState.running || !plan.keyConfigured,
        onclick: () => runTraffic(plan, actions[0], { count: Math.min(plan.rpm + 2, 15), stopOn429: true }),
      },
      ic('speed'),
      h('span', { class: 'mint-act-txt' },
        h('strong', null, 'Simular exceso de cuota (429)'),
        h('span', { class: 'mono xs muted' }, `Dispara hasta superar ${plan.rpm} req/min`)),
      h('span', { class: 'badge t-yellow' }, '429')) : null,

      // Trigger MLC 403 without subscription
      actions[0] && mState.overview?.unsubscribedConfigured ? h('button', {
        class: 'mint-act-btn danger',
        type: 'button',
        disabled: mState.running,
        onclick: () => runTraffic(plan, actions[0], { count: 1, useUnsubscribed: true }),
      },
      ic('gpp_bad'),
      h('span', { class: 'mint-act-txt' },
        h('strong', null, 'Probar sin suscripción (MLC)'),
        h('span', { class: 'mono xs muted' }, 'aigw-unsubscribed@example.com → bloqueado por MLC')),
      h('span', { class: 'badge t-red' }, '403 MLC')) : null),

    // Last call response panel
    last ? h('div', { class: 'mint-last-call' },
      h('div', { class: 'mint-last-head' },
        h('span', { class: `badge t-${last.billable ? 'green' : last.quotaExceeded ? 'yellow' : 'red'}` }, `HTTP ${last.status}`),
        h('strong', null, last.actionLabel),
        h('span', { class: 'mono xs muted' }, `${last.latencyMs} ms · proxy=${last.proxy}`),
        last.billable ? h('span', { class: 'badge t-green' }, `+${fmtUnit(last.cost, cur)}`) : null,
        (last.promptTokens + last.completionTokens) > 0
          ? h('span', { class: 'badge t-blue' }, `${fmtInt(last.promptTokens)} in / ${fmtInt(last.completionTokens)} out tok`)
          : null,
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn ghost sm', type: 'button', onclick: () => sharedCopy(last.curl) }, ic('terminal'), 'Copiar cURL')),
      h('pre', { class: 'mint-code mono' }, last.bodyText || '(sin cuerpo)')) : null);
}

function renderTrendChart(points, cur) {
  if (!points.length) {
    return h('div', { class: 'note' }, ic('show_chart'), 'Envía tráfico o selecciona un rango más amplio para ver la curva de tendencias.');
  }
  const maxRev = Math.max(...points.map((p) => p.revenue), 0.01);
  const maxCalls = Math.max(...points.map((p) => p.calls), 1);

  return h('div', { class: 'mint-trend' },
    h('div', { class: 'mint-trend-bars' }, points.map((pt) => {
      const hPct = Math.max(6, Math.round((pt.calls / maxCalls) * 100));
      const isLive = pt.source === 'session';
      return h('div', {
        class: `mint-tbar-col${isLive ? ' live' : ''}`,
        title: `${pt.label}: ${fmtInt(pt.calls)} calls · ${fmtMoney(pt.revenue, cur)} · ${fmtInt(pt.tokens)} tokens`,
      },
      h('span', { class: 'mint-tbar-val mono xs' }, pt.calls > 0 ? fmtInt(pt.calls) : ''),
      h('div', { class: 'mint-tbar-track' },
        h('div', { class: 'mint-tbar-fill', style: `height:${hPct}%` })),
      h('span', { class: 'mint-tbar-lbl mono xs' }, pt.label),
      h('span', { class: 'mint-tbar-rev mono xs muted' }, pt.revenue > 0 ? `$${pt.revenue.toFixed(2)}` : ''));
    })),
    h('div', { class: 'mint-trend-legend xs muted' },
      h('span', null, h('i', { class: 'mint-dot stats' }), 'Apigee Analytics Stats API (consolidado)'),
      h('span', null, h('i', { class: 'mint-dot live' }), 'Sesión en vivo (instantáneo, sin delay de ingestión)')));
}

function renderReportingSection(agg, cur, reports) {
  const maxProdRev = Math.max(...agg.rows.map((r) => r.statsRevenue + r.sessionRevenue), 0.01);

  return h('section', { class: 'mint-section' },
    h('div', { class: 'mint-sec-head' },
      h('div', null,
        h('span', { class: 'section-label' }, 'Paso 3 · Tendencias y Reporte de Monetización (Stats API + Sesión en vivo)'),
        h('p', { class: 'muted sm' },
          mState.stats?.timeRange
            ? `Ventana Analytics: ${mState.stats.timeRange} UTC (${mState.stats.timeUnit}) · Última lectura: ${new Date(mState.stats.fetchedAt).toLocaleTimeString('es-AR')}`
            : 'Consultando Apigee Analytics Stats API…')),
      h('div', { class: 'mint-ctrl-row' },
        h('div', { class: 'mint-seg' }, ['24h', '7d', '30d'].map((r) => h('button', {
          class: `mint-seg-btn${mState.range === r ? ' active' : ''}`,
          type: 'button',
          onclick: () => fetchStats(r),
        }, r))),
        h('div', { class: 'mint-seg' }, [
          ['combined', 'Combinado'],
          ['stats', 'Solo Stats API'],
          ['session', 'Solo Sesión'],
        ].map(([id, lbl]) => h('button', {
          class: `mint-seg-btn${mState.sourceMode === id ? ' active' : ''}`,
          type: 'button',
          onclick: () => { mState.sourceMode = id; rerender(); },
        }, lbl))),
        h('button', { class: 'btn ghost sm', type: 'button', onclick: () => exportCsv(agg.rows) }, ic('download'), 'Exportar CSV'))),

    // Trends chart + product comparison bars
    h('div', { class: 'mint-charts-2col' },
      h('div', { class: 'mint-card' },
        h('div', { class: 'mint-card-head' }, ic('trending_up'), h('strong', null, 'Tendencia de consumo y monetización')),
        renderTrendChart(agg.trendPoints, cur)),
      h('div', { class: 'mint-card' },
        h('div', { class: 'mint-card-head' }, ic('leaderboard'), h('strong', null, 'Comparativa de costo por Producto / Plan')),
        h('div', { class: 'mint-comp-list' }, agg.rows.filter((r) => r.kind !== 'other' || (r.statsCalls + r.sessionCalls) > 0).map((r) => {
          const rev = r.statsRevenue + r.sessionRevenue;
          const calls = r.statsCalls + r.sessionCalls;
          const pct = Math.round((rev / maxProdRev) * 100);
          return h('div', { class: 'mint-comp-row' },
            h('div', { class: 'mint-comp-top xs' },
              h('strong', null, r.displayName),
              h('span', { class: 'mono' }, `${fmtInt(calls)} calls · ${fmtMoney(rev, cur)}`)),
            h('div', { class: 'mint-bar' },
              h('div', { class: `mint-bar-fill kind-${r.kind}`, style: `width:${Math.max(calls > 0 ? 4 : 0, pct)}%` })));
        })))),

    // Report Tabs
    h('div', { class: 'mint-tabs-bar' },
      h('div', { class: 'mint-seg' }, [
        ['product', 'Por Producto y API Key'],
        ['mcp', 'Por Tool MCP'],
        ['llm', 'Por Modelo LLM'],
        ['raw', 'JSON & Stats API'],
      ].map(([id, lbl]) => h('button', {
        class: `mint-seg-btn${mState.reportTab === id ? ' active' : ''}`,
        type: 'button',
        onclick: () => { mState.reportTab = id; rerender(); },
      }, lbl))),
      h('div', { class: 'mint-report-links' },
        mState.reportTab === 'product'
          ? h('label', { class: 'mint-toggle xs muted' },
            h('input', {
              type: 'checkbox',
              checked: mState.showFullKeys,
              onchange: (e) => { mState.showFullKeys = e.target.checked; rerender(); },
            }), 'Mostrar API Keys completas')
          : null,
        reports.slice(0, 3).map((rp) => h('a', {
          class: 'btn ghost sm', href: rp.consoleUrl, target: '_blank', rel: 'noopener', title: rp.displayName,
        }, ic('open_in_new'), rp.displayName.replace(/^Demo \d+ - /, '').slice(0, 22))))),

    // Active Tab Table / JSON
    renderReportBody(agg, cur));
}

function renderReportBody(agg, cur) {
  if (mState.reportTab === 'product') {
    return h('div', { class: 'mint-table-wrap' },
      h('table', { class: 'mint-table' },
        h('thead', null, h('tr', null,
          h('th', null, 'Producto (api_product)'),
          h('th', null, 'Developer (developer_email)'),
          h('th', null, 'App / client_id'),
          h('th', null, 'Stats API'),
          h('th', null, 'Sesión vivo'),
          h('th', null, 'Tokens LLM'),
          h('th', null, 'Tarifa'),
          h('th', null, 'Costo Total'))),
        h('tbody', null, agg.rows.map((r) => {
          const keyTxt = mState.showFullKeys
            ? (r.clientId || '—')
            : (r.clientId && r.clientId.length > 12 ? `${r.clientId.slice(0, 6)}…${r.clientId.slice(-4)}` : (r.clientId || '—'));
          return h('tr', null,
            h('td', null, h('strong', null, r.product), h('div', { class: 'xs muted' }, r.rpm ? `${r.rpm} req/min` : '')),
            h('td', { class: 'mono xs' }, r.developer),
            h('td', { class: 'mono xs' }, r.app, h('div', { class: 'muted' }, keyTxt)),
            h('td', { class: 'mono' }, `${fmtInt(r.statsCalls)} `, h('span', { class: 'xs muted' }, `(${fmtMoney(r.statsRevenue, cur)})`)),
            h('td', { class: 'mono t-green-txt' }, r.sessionCalls > 0 ? `+${fmtInt(r.sessionCalls)} (+${fmtMoney(r.sessionRevenue, cur)})` : '0'),
            h('td', { class: 'mono' }, fmtInt(r.promptTokens + r.responseTokens)),
            h('td', { class: 'mono' }, r.unitPrice > 0 ? fmtUnit(r.unitPrice, cur) : '—'),
            h('td', { class: 'mono' }, h('strong', null, fmtMoney(r.statsRevenue + r.sessionRevenue, cur))));
        }))));
  }

  if (mState.reportTab === 'mcp') {
    if (!agg.tools.length) {
      return h('div', { class: 'note' }, ic('hub'), 'Sin llamadas MCP registradas aún. Haz click en un botón de MCP arriba para verlo en vivo.');
    }
    return h('div', { class: 'mint-table-wrap' },
      h('table', { class: 'mint-table' },
        h('thead', null, h('tr', null,
          h('th', null, 'Tool MCP (ai_mcp_tool_name)'),
          h('th', null, 'Producto'),
          h('th', null, 'Developer'),
          h('th', null, 'Stats API'),
          h('th', null, 'Sesión vivo'),
          h('th', null, 'Latencia prom.'),
          h('th', null, 'Costo asociado'))),
        h('tbody', null, agg.tools.map((t) => h('tr', null,
          h('td', { class: 'mono' }, h('strong', null, t.tool)),
          h('td', { class: 'mono xs' }, t.product),
          h('td', { class: 'mono xs' }, t.developer),
          h('td', { class: 'mono' }, fmtInt(t.statsCalls)),
          h('td', { class: 'mono t-green-txt' }, t.sessionCalls > 0 ? `+${fmtInt(t.sessionCalls)}` : '0'),
          h('td', { class: 'mono' }, `${fmtInt(t.avgLatency)} ms`),
          h('td', { class: 'mono' }, h('strong', null, fmtMoney(t.revenue, cur))))))));
  }

  if (mState.reportTab === 'llm') {
    if (!agg.models.length) {
      return h('div', { class: 'note' }, ic('neurology'), 'Sin llamadas LLM registradas aún. Selecciona un plan LLM arriba y dispara un prompt.');
    }
    return h('div', { class: 'mint-table-wrap' },
      h('table', { class: 'mint-table' },
        h('thead', null, h('tr', null,
          h('th', null, 'Modelo (ai_llm_model_name)'),
          h('th', null, 'Proveedor'),
          h('th', null, 'Producto'),
          h('th', null, 'Calls (Stats / Vivo)'),
          h('th', null, 'Prompt Tokens'),
          h('th', null, 'Completion Tokens'),
          h('th', null, 'Costo'))),
        h('tbody', null, agg.models.map((m) => h('tr', null,
          h('td', { class: 'mono' }, h('strong', null, m.model)),
          h('td', { class: 'mono xs' }, m.provider),
          h('td', { class: 'mono xs' }, m.product),
          h('td', { class: 'mono' }, `${fmtInt(m.statsCalls)} / +${fmtInt(m.sessionCalls)}`),
          h('td', { class: 'mono' }, fmtInt(m.promptTokens)),
          h('td', { class: 'mono' }, fmtInt(m.responseTokens)),
          h('td', { class: 'mono' }, h('strong', null, fmtMoney(m.revenue, cur))))))));
  }

  // Raw JSON & Stats API tab
  return h('div', { class: 'mint-raw' },
    h('div', { class: 'muted xs mono' }, 'Endpoints consultados en Apigee Management & Analytics Stats API:'),
    h('pre', { class: 'mint-code mono' }, JSON.stringify({
      queries: mState.stats?.queries || {},
      statsSummary: {
        range: mState.stats?.range,
        timeRange: mState.stats?.timeRange,
        byProductCount: mState.stats?.byProduct?.length || 0,
        byMcpToolCount: mState.stats?.byMcpTool?.length || 0,
        byLlmModelCount: mState.stats?.byLlmModel?.length || 0,
        errors: mState.stats?.errors || [],
      },
      overview: mState.overview,
    }, null, 2)));
}

/* ═══════════════════════════════ Entrypoint ════════════════════════════════ */

export function renderMonetizationView({ config, toast, copyText }) {
  sharedConfig = config;
  sharedToast = toast;
  sharedCopy = copyText;
  const root = h('div', { class: 'mint-mount' });
  mountRoot = root;
  root.replaceChildren(buildView());
  if (!mState.overview && !mState.loadingOverview) fetchOverview();
  if (!mState.stats && !mState.loadingStats) fetchStats(mState.range);
  return root;
}
