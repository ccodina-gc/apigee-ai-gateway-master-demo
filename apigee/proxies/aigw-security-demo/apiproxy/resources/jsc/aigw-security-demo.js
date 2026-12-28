/*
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

/*
 * aigw-security-demo.js - Self-contained mock API for the Advanced API Security demo.
 *
 * Deliberately deployed WITHOUT Auth, CORS, Threat Protection, or Quota policies so
 * Apigee Advanced API Security Risk Assessment flags a high-risk posture and Abuse
 * Detection can be tested via scraping, enumeration, flood, and probe attack patterns.
 */
function v(name) {
  var x = context.getVariable(name);
  return (x === null || x === undefined) ? '' : String(x);
}

var path = v('proxy.pathsuffix') || '/';
var verb = v('request.verb') || 'GET';
var secFlag = v('request.header.x-aigw-security-flag') || v('request.header.X-Aigw-Security-Flag') || '';
var ua = v('request.header.user-agent') || '';
var status = 200;
var body;

var CATEGORIES = ['electronica', 'hogar', 'audio', 'computacion', 'accesorios'];

function makeItem(id) {
  var n = parseInt(id, 10);
  if (isNaN(n) || n < 1) { n = 1; }
  return {
    id: n,
    sku: 'SEC-ITEM-' + ('0000' + n).slice(-4),
    name: 'Producto Cymbal #' + n,
    category: CATEGORIES[n % CATEGORIES.length],
    priceUsd: Number((49.9 + (n % 25) * 37.5).toFixed(2)),
    stock: (n * 7) % 120,
    warehouse: ['US-CENTRAL', 'LATAM-SUR', 'LATAM-NORTE'][n % 3],
    description: 'Registro de catalogo sintetico para pruebas de scraping y deteccion de abuso en Apigee Advanced API Security.'
  };
}

if (path === '/health' || path === '/') {
  body = {
    status: 'ok',
    proxy: 'aigw-security-demo',
    postureNote: 'Proxy intencionalmente sin Auth/CORS/ThreatProtection/Quota para demostrar Risk Assessment y Abuse Detection.',
    endpoints: ['/catalog', '/items/{id}', '/search', '/admin']
  };
} else if (path === '/catalog') {
  var items = [];
  for (var i = 1; i <= 40; i++) { items.push(makeItem(i)); }
  body = { total: items.length, generatedAt: new Date().toISOString(), items: items };
} else if (path.indexOf('/items/') === 0) {
  var idStr = path.substring('/items/'.length).split('/')[0];
  var idNum = parseInt(idStr, 10);
  if (isNaN(idNum) || idNum < 1 || idNum > 5000) {
    status = 404;
    body = { error: { code: 'ITEM_NOT_FOUND', message: 'Item no encontrado: ' + idStr } };
  } else {
    body = makeItem(idNum);
  }
} else if (path === '/admin' || path.indexOf('/admin/') === 0) {
  status = 401;
  body = { error: { code: 'UNAUTHORIZED_PROBE', message: 'Acceso administrativo denegado (endpoint de prueba para Brute Guessor / Scanner).' } };
} else if (path === '/search') {
  var q = v('request.queryparam.q') || '';
  if (!q && verb === 'POST') {
    try {
      var parsed = JSON.parse(v('request.content') || '{}');
      q = parsed.q || parsed.query || '';
    } catch (e) { q = ''; }
  }
  body = {
    query: q,
    matches: [makeItem(1), makeItem(2), makeItem(3)],
    note: 'Sin validacion OAS/ThreatProtection activa en este proxy de demostracion.'
  };
} else {
  status = 404;
  body = { error: { code: 'NOT_FOUND', message: 'Ruta no encontrada: ' + path } };
}

context.setVariable('response.status.code', status);
context.setVariable('response.header.Content-Type', 'application/json');
context.setVariable('response.header.x-aigw-demo-ua', ua.substring(0, 80));
if (secFlag) {
  context.setVariable('response.header.x-aigw-security-flag', secFlag);
}
context.setVariable('response.content', JSON.stringify(body));
