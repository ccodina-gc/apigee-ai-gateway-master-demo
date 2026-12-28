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

// Advanced API Security view: live Risk Assessment posture (batchCompute),
// bounded load/attack simulator against self-contained proxy aigw-security-demo,
// active Security Actions and real Abuse Detection securityIncidents.

export const SECURITY_NAV = {
  id: 'security',
  name: 'Advanced API Security',
  shortName: 'Security',
  icon: 'admin_panel_settings',
  color: 'addon-sec',
  addon: true,
  tagline: 'Postura de seguridad en vivo, prueba de carga/ataque contra un proxy dedicado, Security Actions e incidentes de Abuse Detection.',
};

const ATTACK_PATTERNS = [
  {
    id: 'scraper',
    icon: 'pest_control',
    title: 'Scraper automatizado',
    badge: 'Static / API Scraper',
    tone: 'red',
    desc: 'Descarga masiva de /catalog e iteración secuencial de /items/{1..N} con User-Agent de bot.',
  },
  {
    id: 'flooder',
    icon: 'bolt',
    title: 'Flooder / Volumetric Burst',
    badge: 'Flooder',
    tone: 'yellow',
    desc: 'Ráfaga de alta frecuencia contra /catalog sin API Key ni Quota para disparar alertas volumétricas.',
  },
  {
    id: 'bruteforce',
    icon: 'lock_open',
    title: 'Brute Guessor (401 / 404)',
    badge: 'Brute Guessor',
    tone: 'red',
    desc: 'Escaneo automatizado de /admin (401) e IDs inexistentes (404) simulando fuerza bruta / enumeración.',
  },
  {
    id: 'sqli',
    icon: 'bug_report',
    title: 'SQLi / XSS Payload Probe',
    badge: 'Threat Probe',
    tone: 'red',
    desc: 'Envía payloads SQLi/XSS a POST /search sobre un proxy sin RegularExpressionProtection ni OASValidation.',
  },
];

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
const fmtInt = (n) => Math.round(Number(n || 0)).toLocaleString('es-AR');
const fmtBytes = (b) => {
  const n = Number(b || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
};
const fmtDate = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('es-AR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

function severityTone(sev, score) {
  const s = String(sev || '').toUpperCase();
  if (s === 'HIGH' || s === 'CRITICAL') return 'red';
  if (s === 'MEDIUM') return 'yellow';
  if (s === 'LOW') return 'green';
  if (typeof score === 'number') return score < 50 ? 'red' : score < 80 ? 'yellow' : 'green';
  return 'gray';
}

/* ═══════════════════════════ Module State ══════════════════════════════════ */

const sState = {
  loadingOverview: false,
  loadingPosture: false,
  runningAttack: false,
  overview: null,
  posture: null,
  error: null,
  targetProxy: 'aigw-security-demo',
  compareProxy: 'aigw-gateway',
  profile: 'aigw-ai-security',
  pattern: 'scraper',
  count: 40,
  concurrency: 5,
  lastRun: null,
  sessionTotalSent: 0,
  sessionTotalFlagged: 0,
  sessionTotalBlocked: 0,
  sessionRuns: 0,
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
  if (sState.loadingOverview && !force) return;
  sState.loadingOverview = true;
  sState.error = null;
  rerender();
  try {
    const res = await fetch('/api/security/overview', { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
    sState.overview = data;
    if (data.defaultProfile && !data.profiles?.some((p) => p.id === sState.profile)) {
      sState.profile = data.defaultProfile;
    }
    if (data.proxies?.length) {
      if (!data.proxies.includes(sState.targetProxy)) sState.targetProxy = data.proxies[0];
      if (sState.compareProxy && !data.proxies.includes(sState.compareProxy)) {
        sState.compareProxy = data.defaultCompareProxy || '';
      }
    }
  } catch (err) {
    sState.error = err.message || String(err);
  } finally {
    sState.loadingOverview = false;
    rerender();
  }
}

async function fetchPosture() {
  sState.loadingPosture = true;
  sState.error = null;
  rerender();
  try {
    const proxies = [sState.targetProxy, sState.compareProxy].filter((p, i, arr) => p && arr.indexOf(p) === i);
    const res = await fetch('/api/security/posture', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile: sState.profile, proxies }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
    sState.posture = data;
  } catch (err) {
    sState.error = err.message || String(err);
  } finally {
    sState.loadingPosture = false;
    rerender();
  }
}

async function refreshAll() {
  await fetchOverview(true);
  await fetchPosture();
  sharedToast('Postura, Security Actions e incidentes actualizados');
}

async function runAttack() {
  if (sState.runningAttack) return;
  sState.runningAttack = true;
  sState.error = null;
  rerender();
  try {
    const res = await fetch('/api/security/load-test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pattern: sState.pattern,
        count: sState.count,
        concurrency: sState.concurrency,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
    sState.lastRun = data;
    sState.sessionRuns += 1;
    sState.sessionTotalSent += data.sent || 0;
    sState.sessionTotalFlagged += data.flaggedCount || 0;
    sState.sessionTotalBlocked += data.blockedCount || 0;
    sharedToast(`Prueba completada: ${data.sent} requests en ${(data.durationMs / 1000).toFixed(1)}s (${data.rps} req/s)`);
  } catch (err) {
    sState.error = err.message || String(err);
    sharedToast(`Error: ${sState.error}`, 'warn');
  } finally {
    sState.runningAttack = false;
    rerender();
  }
}

/* ═══════════════════════════════ View Builders ═════════════════════════════ */

function renderSecFlow() {
  const steps = [
    { label: 'Atacante / Bot', kind: 'client', icon: 'pest_control' },
    { label: 'Security Actions (Flag/Deny)', kind: 'policy' },
    { label: 'aigw-security-demo', kind: 'backend', icon: 'dns' },
    { label: 'Abuse Detection ML', kind: 'policy' },
    { label: 'Risk Assessment & Incidents', kind: 'log', icon: 'admin_panel_settings' },
  ];
  const chips = steps.flatMap((s, i) => [
    i ? h('span', { class: 'flow-arrow', 'aria-hidden': 'true' }, ic('arrow_forward')) : null,
    h('span', { class: `flow-chip ${s.kind}` }, s.icon ? ic(s.icon) : null, s.label),
  ]);
  return h('section', { class: 'flow', 'aria-label': 'Cómo funciona' },
    h('span', { class: 'section-label' }, 'Cómo funciona'),
    h('div', { class: 'flow-chips' }, chips));
}

function buildView() {
  const ov = sState.overview;
  const endpointUrl = `https://${sharedConfig.apigeeHost || '<APIGEE_HOST>'}/v1/aigw/security-demo/catalog`;
  const links = ov?.consoleLinks || {};

  return h('div', { class: 'view cap a-addon-sec sec-view' },
    // Standard capability header
    h('header', { class: 'cap-head' },
      h('span', { class: 'cap-icon is-addon-icon' }, ic(SECURITY_NAV.icon)),
      h('div', { class: 'cap-titles' },
        h('div', { class: 'sec-title-row' },
          h('h1', null, SECURITY_NAV.name),
          h('span', { class: 'addon-pill a-addon-sec' }, ic('auto_awesome'), 'ADD-ON')),
        h('p', { class: 'tagline' }, SECURITY_NAV.tagline)),
      h('div', { class: 'endpoint', id: 'endpoint' },
        h('span', { class: 'method' }, 'GET'),
        h('code', { class: 'url mono', title: endpointUrl }, endpointUrl),
        h('button', {
          class: 'icon-btn', type: 'button', title: 'Copiar URL', 'aria-label': 'Copiar URL',
          onclick: () => sharedCopy(endpointUrl),
        }, ic('content_copy')))),

    renderSecFlow(),

    // Compact live metadata & Console links toolbar
    h('div', { class: 'mint-toolbar' },
      h('div', { class: 'mint-badges' },
        h('span', { class: 'chip t-purple' }, ic('admin_panel_settings'), 'Apigee Advanced API Security Add-on'),
        h('span', { class: 'chip t-gray' }, ic('shield'), `Perfil: ${sState.profile}`),
        links.riskAssessment
          ? h('a', { class: 'chip t-blue mint-link-chip', href: links.riskAssessment, target: '_blank', rel: 'noopener' },
            ic('assessment'), 'Risk Assessment', ic('open_in_new'))
          : null,
        links.abuseDetection
          ? h('a', { class: 'chip t-blue mint-link-chip', href: links.abuseDetection, target: '_blank', rel: 'noopener' },
            ic('gpp_bad'), 'Abuse Detection', ic('open_in_new'))
          : null,
        links.securityActions
          ? h('a', { class: 'chip t-blue mint-link-chip', href: links.securityActions, target: '_blank', rel: 'noopener' },
            ic('policy'), 'Security Actions', ic('open_in_new'))
          : null),
      h('button', {
        class: 'btn ghost sm', type: 'button', onclick: refreshAll,
        disabled: sState.loadingOverview || sState.loadingPosture,
      }, ic('refresh'), sState.loadingOverview || sState.loadingPosture ? 'Actualizando…' : 'Refrescar Apigee API')),

    sState.error ? h('div', { class: 'note mint-err' }, ic('error'), h('span', null, sState.error)) : null,

    // Step 1: Live Security Posture (Risk Assessment V2)
    renderPostureSection(),

    // Step 2: Attack & Load Test Simulator
    renderLoadTestSection(),

    // Step 3: Active Security Actions & Abuse Detection Incidents
    renderActionsAndIncidents());
}

function renderPostureSection() {
  const ov = sState.overview;
  const proxies = ov?.proxies || ['aigw-security-demo', 'aigw-gateway'];
  const profiles = ov?.profiles || [{ id: 'aigw-ai-security', description: '' }, { id: 'google-default', description: '' }];
  const results = sState.posture?.results || [];

  const targetSel = h('select', {
    'aria-label': 'Proxy objetivo',
    onchange: (e) => { sState.targetProxy = e.target.value; fetchPosture(); },
  }, proxies.map((p) => h('option', { value: p, selected: p === sState.targetProxy }, p)));

  const compareSel = h('select', {
    'aria-label': 'Proxy comparativo',
    onchange: (e) => { sState.compareProxy = e.target.value; fetchPosture(); },
  }, [
    h('option', { value: '', selected: !sState.compareProxy }, '— Sin comparativa —'),
    ...proxies.map((p) => h('option', { value: p, selected: p === sState.compareProxy }, p)),
  ]);

  const profileSel = h('select', {
    'aria-label': 'Security Profile',
    onchange: (e) => { sState.profile = e.target.value; fetchPosture(); },
  }, profiles.map((p) => h('option', { value: p.id, selected: p.id === sState.profile },
    p.id === 'aigw-ai-security' ? `${p.id} (AI + Core)` : p.id)));

  return h('section', { class: 'mint-section' },
    h('div', { class: 'mint-sec-head' },
      h('div', null,
        h('span', { class: 'section-label' }, 'Paso 1 · Postura de seguridad del API Proxy (en vivo)'),
        h('p', { class: 'muted sm' },
          'Calculado en tiempo real vía Apigee securityAssessmentResults:batchCompute comparando un proxy expuesto vs. uno protegido.')),
      h('div', { class: 'sec-controls' },
        h('label', { class: 'sec-field' }, h('span', { class: 'xs muted' }, 'Proxy objetivo'), targetSel),
        h('label', { class: 'sec-field' }, h('span', { class: 'xs muted' }, 'Comparar contra'), compareSel),
        h('label', { class: 'sec-field' }, h('span', { class: 'xs muted' }, 'Security Profile'), profileSel),
        h('button', {
          class: 'btn primary sm', type: 'button', onclick: fetchPosture, disabled: sState.loadingPosture,
        }, ic('verified_user'), sState.loadingPosture ? 'Evaluando…' : 'Evaluar postura'))),

    results.length
      ? h('div', { class: `sec-posture-grid${results.length === 1 ? ' single' : ''}` },
        results.map((r) => renderPostureCard(r)))
      : h('div', { class: 'note' }, ic('hourglass_top'),
        sState.loadingPosture ? 'Calculando postura de seguridad con Apigee Risk Assessment V2…' : 'Haz clic en «Evaluar postura» para inspeccionar el score del proxy.'));
}

function renderPostureCard(res) {
  const score = res.score ?? 0;
  const tone = severityTone(res.severity, res.score);
  const failed = res.failedAssessmentPerWeight || {};
  const isTarget = res.name === 'aigw-security-demo';

  return h('div', { class: `sec-posture-card t-${tone}` },
    h('div', { class: 'sec-posture-top' },
      h('div', {
        class: `sec-gauge t-${tone}`,
        style: `--pct:${Math.max(0, Math.min(100, score))}%`,
        title: `Score ${score}/100`,
      },
      h('div', { class: 'sec-gauge-inner' },
        h('strong', { class: 'mono' }, res.score == null ? '—' : String(score)),
        h('span', { class: 'xs muted' }, '/100'))),
      h('div', { class: 'sec-posture-meta' },
        h('div', { class: 'sec-posture-name-row' },
          h('strong', { class: 'mono' }, res.name),
          res.revision ? h('span', { class: 'badge t-gray' }, `rev ${res.revision}`) : null,
          isTarget ? h('span', { class: 'badge t-red' }, 'Expuesto (demo)') : h('span', { class: 'badge t-green' }, 'Referencia')),
        h('div', { class: 'sec-posture-sev' },
          h('span', { class: `badge t-${tone}` }, `Riesgo: ${res.severity}`),
          h('span', { class: 'xs muted' }, `${res.passCount} PASS · ${res.failCount} FAIL`)),
        h('div', { class: 'sec-weight-pills' },
          failed.MAJOR ? h('span', { class: 'chip t-red' }, `${failed.MAJOR} MAJOR`) : null,
          failed.MODERATE ? h('span', { class: 'chip t-yellow' }, `${failed.MODERATE} MODERATE`) : null,
          failed.MINOR ? h('span', { class: 'chip t-gray' }, `${failed.MINOR} MINOR`) : null,
          !res.failCount ? h('span', { class: 'chip t-green' }, ic('check_circle'), 'Sin hallazgos') : null))),

    res.error ? h('div', { class: 'note mint-err' }, ic('error'), h('span', null, res.error)) : null,

    h('div', { class: 'mint-table-wrap' },
      h('table', { class: 'mint-table' },
        h('thead', null, h('tr', null,
          h('th', null, 'Assessment'),
          h('th', null, 'Peso'),
          h('th', null, 'Estado'),
          h('th', null, 'Impacto / Remediación'))),
        h('tbody', null, res.checks.map((c) => {
          const isFail = c.verdict === 'FAIL';
          const firstRec = c.recommendations?.[0] || null;
          return h('tr', { class: isFail ? 'sec-row-fail' : '' },
            h('td', null, h('strong', null, c.displayName), h('div', { class: 'mono xs muted' }, c.id)),
            h('td', null, h('span', {
              class: `badge t-${c.weight === 'MAJOR' ? 'red' : c.weight === 'MODERATE' ? 'yellow' : 'gray'}`,
            }, c.weight)),
            h('td', null, h('span', { class: `badge t-${isFail ? 'red' : 'green'}` },
              ic(isFail ? 'close' : 'check'), c.verdict)),
            h('td', null,
              isFail && c.scoreImpact ? h('span', { class: 'mono xs sec-impact' }, `-${c.scoreImpact} pts `) : null,
              firstRec ? h('span', { class: 'xs muted' }, firstRec.description) : h('span', { class: 'xs muted' }, 'Política configurada correctamente'),
              firstRec?.linkUri
                ? h('a', { class: 'sec-doc-link xs', href: firstRec.linkUri, target: '_blank', rel: 'noopener' },
                  ' ', firstRec.linkText, ic('open_in_new'))
                : null));
        })))));
}

function renderLoadTestSection() {
  const run = sState.lastRun;
  const counts = [20, 40, 80, 120];
  const concOpts = [2, 5, 10];

  return h('section', { class: 'mint-section' },
    h('div', { class: 'mint-sec-head' },
      h('div', null,
        h('span', { class: 'section-label' }, 'Paso 2 · Prueba de carga y simulación de ataque (aigw-security-demo)'),
        h('p', { class: 'muted sm' },
          'Genera tráfico abusivo real contra el proxy autocontenido para disparar Abuse Detection y probar Security Actions.')),
      sState.sessionTotalSent > 0
        ? h('span', { class: 'chip t-purple' }, ic('bolt'),
          `Sesión: ${fmtInt(sState.sessionTotalSent)} reqs en ${sState.sessionRuns} prueba(s)`)
        : null),

    // Pattern selector cards
    h('div', { class: 'sec-pattern-grid' }, ATTACK_PATTERNS.map((p) => {
      const active = sState.pattern === p.id;
      return h('button', {
        class: `sec-pattern-card${active ? ' active' : ''}`,
        type: 'button',
        onclick: () => { sState.pattern = p.id; rerender(); },
      },
      h('div', { class: 'sec-pattern-top' },
        ic(p.icon),
        h('strong', null, p.title),
        h('span', { class: `badge t-${p.tone}` }, p.badge)),
      h('p', { class: 'xs muted' }, p.desc));
    })),

    // Volume + Concurrency + Launch bar
    h('div', { class: 'sec-launch-bar' },
      h('div', { class: 'sec-launch-group' },
        h('span', { class: 'xs muted' }, 'Volumen:'),
        h('div', { class: 'mint-seg' }, counts.map((n) => h('button', {
          class: `mint-seg-btn${sState.count === n ? ' active' : ''}`,
          type: 'button',
          onclick: () => { sState.count = n; rerender(); },
        }, `${n} reqs`)))),
      h('div', { class: 'sec-launch-group' },
        h('span', { class: 'xs muted' }, 'Concurrencia:'),
        h('div', { class: 'mint-seg' }, concOpts.map((c) => h('button', {
          class: `mint-seg-btn${sState.concurrency === c ? ' active' : ''}`,
          type: 'button',
          onclick: () => { sState.concurrency = c; rerender(); },
        }, `${c}×`)))),
      h('span', { class: 'spacer' }),
      run?.sampleCurl ? h('button', {
        class: 'btn ghost sm', type: 'button', onclick: () => sharedCopy(run.sampleCurl),
      }, ic('terminal'), 'Copiar cURL') : null,
      h('button', {
        class: 'btn primary', type: 'button', onclick: runAttack, disabled: sState.runningAttack,
      },
      sState.runningAttack ? h('span', { class: 'spinner sm' }) : ic('rocket_launch'),
      sState.runningAttack ? `Enviando ${sState.count} requests…` : `Lanzar ataque (${sState.count} reqs)`)),

    // Results panel
    run ? renderLoadTestResult(run) : null);
}

function renderLoadTestResult(run) {
  const statusPills = Object.entries(run.statusCounts || {}).map(([code, n]) => {
    const num = Number(code);
    const tone = num >= 200 && num < 300 ? 'green' : num === 401 || num === 404 ? 'yellow' : 'red';
    return h('span', { class: `badge t-${tone} mono` }, `HTTP ${code}: ${n}`);
  });

  return h('div', { class: 'sec-result' },
    h('div', { class: 'mint-kpi-grid' },
      secKpi('send', 'Requests enviadas', fmtInt(run.sent), `${(run.durationMs / 1000).toFixed(2)}s · ${run.concurrency} workers`, 'purple'),
      secKpi('speed', 'Throughput / Latencia', `${run.rps} req/s`, `avg ${run.avgLatencyMs} ms · p95 ${run.p95LatencyMs} ms`, 'blue'),
      secKpi('download', 'Datos extraídos', fmtBytes(run.totalBytes), `UA: ${run.userAgent}`, 'yellow'),
      secKpi('flag', 'Flagged / Bloqueadas', `${run.flaggedCount} / ${run.blockedCount}`,
        run.flaggedCount > 0 ? 'Header X-Aigw-Security-Flag activo!' : 'Sin bloqueo en tiempo real (ver Abuse Detection)', run.flaggedCount || run.blockedCount ? 'red' : 'green')),

    h('div', { class: 'sec-status-strip' },
      h('span', { class: 'xs muted' }, 'Distribución HTTP:'),
      statusPills),

    h('div', { class: 'mint-table-wrap' },
      h('table', { class: 'mint-table' },
        h('thead', null, h('tr', null,
          h('th', null, '#'),
          h('th', null, 'Request'),
          h('th', null, 'Status'),
          h('th', null, 'Latencia'),
          h('th', null, 'Tamaño'),
          h('th', null, 'Security Action Flag'))),
        h('tbody', null, (run.samples || []).map((s) => h('tr', null,
          h('td', { class: 'mono muted' }, `#${s.index}`),
          h('td', { class: 'mono' }, `${s.method} ${s.path}`),
          h('td', null, h('span', {
            class: `badge t-${s.status >= 200 && s.status < 300 ? 'green' : s.status === 401 || s.status === 404 ? 'yellow' : 'red'} mono`,
          }, s.status || 'ERR')),
          h('td', { class: 'mono' }, `${s.latencyMs} ms`),
          h('td', { class: 'mono' }, fmtBytes(s.bytes)),
          h('td', null, s.flagged
            ? h('span', { class: 'badge t-red mono' }, ic('flag'), s.flagValue)
            : h('span', { class: 'xs muted' }, '—'))))))));
}

function secKpi(iconName, label, value, sub, tone) {
  return h('div', { class: `mint-kpi t-${tone}` },
    h('div', { class: 'mint-kpi-top' }, ic(iconName), h('span', null, label)),
    h('strong', { class: 'mint-kpi-val mono' }, value),
    h('span', { class: 'mint-kpi-sub' }, sub));
}

function renderActionsAndIncidents() {
  const ov = sState.overview;
  const actions = ov?.actions || [];
  const incidents = ov?.incidents || [];
  const links = ov?.consoleLinks || {};

  return h('div', { class: 'sec-bottom-grid' },
    // Security Actions card
    h('section', { class: 'mint-section' },
      h('div', { class: 'mint-sec-head' },
        h('div', null,
          h('span', { class: 'section-label' }, `Paso 3A · Security Actions activas (${actions.length})`),
          h('p', { class: 'muted sm' }, 'Reglas de mitigación automática (Flag / Deny) configuradas en el entorno eval.')),
        links.securityActions ? h('a', {
          class: 'btn ghost sm', href: links.securityActions, target: '_blank', rel: 'noopener',
        }, ic('open_in_new'), 'Abrir en Console') : null),
      actions.length
        ? h('div', { class: 'mint-table-wrap' },
          h('table', { class: 'mint-table' },
            h('thead', null, h('tr', null,
              h('th', null, 'Action'),
              h('th', null, 'Estado'),
              h('th', null, 'Alcance'),
              h('th', null, 'Condición → Acción'))),
            h('tbody', null, actions.map((a) => h('tr', null,
              h('td', null, h('strong', { class: 'mono' }, a.id), h('div', { class: 'xs muted' }, a.description)),
              h('td', null, h('span', { class: `badge t-${a.state === 'ENABLED' ? 'green' : 'gray'}` }, a.state)),
              h('td', { class: 'mono xs' }, a.apiProxies.length ? a.apiProxies.join(', ') : 'Todos los proxies'),
              h('td', null,
                a.botReasons.length ? h('div', { class: 'xs' }, 'Bots: ', h('span', { class: 'mono' }, a.botReasons.join(', '))) : null,
                a.ipAddressRanges.length ? h('div', { class: 'xs' }, 'IPs: ', h('span', { class: 'mono' }, a.ipAddressRanges.join(', '))) : null,
                h('div', { class: 'sec-action-mode' },
                  h('span', { class: `badge t-${a.mode === 'DENY' ? 'red' : 'yellow'}` },
                    a.mode === 'DENY' ? `DENY (${a.denyCode || 403})`
                      : a.mode === 'FLAG' ? `FLAG ${a.flagHeaders.map((f) => `${f.name}=${f.value}`).join(', ')}`
                        : a.mode))))))))
        : h('div', { class: 'note' }, ic('info'), 'No se encontraron Security Actions en este entorno.')),

    // Abuse Detection Incidents card
    h('section', { class: 'mint-section' },
      h('div', { class: 'mint-sec-head' },
        h('div', null,
          h('span', { class: 'section-label' }, `Paso 3B · Incidentes de Abuse Detection (${incidents.length})`),
          h('p', { class: 'muted sm' }, 'Leído en vivo desde /environments/eval/securityIncidents.')),
        h('div', { class: 'mint-ctrl-row' },
          h('button', {
            class: 'btn ghost sm', type: 'button', onclick: () => fetchOverview(true), disabled: sState.loadingOverview,
          }, ic('refresh'), 'Refrescar'),
          links.abuseDetection ? h('a', {
            class: 'btn ghost sm', href: links.abuseDetection, target: '_blank', rel: 'noopener',
          }, ic('open_in_new'), 'Console') : null)),
      h('div', { class: 'note' }, ic('schedule'),
        h('span', null,
          'Nota de demo: el motor de Abuse Detection de Apigee analiza tráfico en ventanas de ',
          h('strong', null, '15–20 minutos'),
          ' (reglas heurísticas como Flooder / Scraper) y ~30+ min para modelos ML. Lanza la prueba de carga antes de la demo o revisa aquí los incidentes ya detectados.')),
      incidents.length
        ? h('div', { class: 'mint-table-wrap' },
          h('table', { class: 'mint-table' },
            h('thead', null, h('tr', null,
              h('th', null, 'Incidente'),
              h('th', null, 'Detección'),
              h('th', null, 'Riesgo'),
              h('th', null, 'Última actividad'))),
            h('tbody', null, incidents.map((inc) => h('tr', null,
              h('td', null, h('strong', null, inc.displayName), h('div', { class: 'mono xs muted' }, inc.id)),
              h('td', null, (inc.detectionTypes || []).map((dt) => h('span', { class: 'badge t-red' }, dt))),
              h('td', null, h('span', { class: `badge t-${severityTone(inc.riskLevel)}` }, inc.riskLevel || 'DETECTED')),
              h('td', { class: 'mono xs' }, fmtDate(inc.lastDetectedTime || inc.firstDetectedTime)))))))
        : h('div', { class: 'sec-empty' },
          ic('verified_user'),
          h('strong', null, 'Sin incidentes activos aún en eval'),
          h('span', { class: 'xs muted' },
            'Ejecuta una ráfaga de 80–120 requests en el Paso 2 y vuelve a refrescar en ~15–20 min para ver el incidente clasificado por Apigee Abuse Detection.'))));
}

/* ════════════════════════════════ Public API ═══════════════════════════════ */

export function renderSecurityView({ config, toast, copyText }) {
  sharedConfig = config || {};
  sharedToast = toast || (() => {});
  sharedCopy = copyText || (() => {});

  mountRoot = h('div', { class: 'mint-mount' });
  mountRoot.replaceChildren(buildView());

  if (!sState.overview && !sState.loadingOverview) {
    fetchOverview().then(() => {
      if (!sState.posture && !sState.loadingPosture) fetchPosture();
    });
  } else if (!sState.posture && !sState.loadingPosture) {
    fetchPosture();
  }
  return mountRoot;
}
