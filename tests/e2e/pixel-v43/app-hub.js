/** Monte le Hub V43 servi par l'application (/dashboards/v43/hub/) sur une API simulée dérivée du seed de la maquette (tests uniquement). */
'use strict';
const path = require('path');
const { seedToApi } = require('../pixel-v42/api-fixture');
const { capsResponse } = require('../v43-capabilities-fixture');
const V43 = path.join(__dirname, '..', '..', '..', 'public', 'dashboards', 'v43');
const ORIGIN = 'https://komerce.test';

async function mountHub(page, { role, seed, writes = [], market = null, markets = ['CM', 'KM'], onWrite = null, patch = null, reads = [], grants = null, onLabel = null, onSupply = null, onPrint = null, onAnomalies = null }) {
  const api = seedToApi(seed);
  if (patch) patch(api);
  await page.route(ORIGIN + '/**', async r => {
    const u = new URL(r.request().url());
    if (r.request().method() !== 'GET' && onWrite) { const body = r.request().postDataJSON(); writes.push({ method: r.request().method(), path: u.pathname, body }); const o = await onWrite(u.pathname, body, api); return r.fulfill({ status: o.status, json: o.json }); }
    if (r.request().method() === 'GET') reads.push(u.pathname);
    if (r.request().method() !== 'GET') { writes.push(r.request().method() + ' ' + u.pathname); return r.fulfill({ status: 405, body: 'readonly' }); }
    if (u.pathname.startsWith('/dashboards/v43/')) return r.fulfill({ path: path.join(V43, u.pathname.slice('/dashboards/v43/'.length)) });
    if (u.pathname === '/api/market-delegation/session/capabilities') { const c = capsResponse(role, { markets }); return r.fulfill({ status: c.status, json: c.json }); }
    if (u.pathname === '/api/auth/me') return r.fulfill({ json: { id: 'f761a3ed-0000-4000-8000-000000000001', role, full_name: 'Test Session' } });
    if (u.pathname === '/api/hub/administration' && grants) return r.fulfill({ json: { viewer_grants: grants } });
    if(onPrint&&/\/labels\/articles\/[^/]+\/print$/.test(u.pathname)){const o=await onPrint(u,api);return r.fulfill({status:o.status,contentType:'text/html',body:o.body});}
    if(onAnomalies&&/\/api\/purchasing\/po\/[^/]+\/anomalies$/.test(u.pathname)){const o=await onAnomalies(u,api);return r.fulfill({status:o.status,json:o.json});}
    if (onLabel && u.pathname.endsWith('/labels/resolve')) { const o = await onLabel(u, api); return r.fulfill({ status: o.status, json: o.json }); }
    if(onSupply&&/\/supply(?:\/receipt-checks)?$/.test(u.pathname)){const o=await onSupply(u,api);return r.fulfill({status:o.status,json:o.json});}
    if (u.pathname === '/api/hub/board') return r.fulfill({ json: api.board });
    if (u.pathname === '/api/hub/dossier') return r.fulfill({ json: api.dossiers[u.searchParams.get('market')] });
    return r.fulfill({ status: 404, body: '' });
  });
  await page.goto(ORIGIN + '/dashboards/v43/hub/index.html', { waitUntil: 'domcontentloaded' });
  if (market) await page.evaluate(m => window.postMessage({ type: 'km-v43-market', market: m }, '*'), market);
}
module.exports = { mountHub, ORIGIN };
