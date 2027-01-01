/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const { mount } = require('../../public/dashboards/canonical/js/market-team-mode.js');
const node = doc => ({ ownerDocument: doc, dataset: {}, attrs: {}, children: [], on: {}, textContent: '', append(...n) { this.children.push(...n); }, replaceChildren(...n) { this.children = n; }, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(k, f) { this.on[k] = f; } });
const walk = n => [n, ...n.children.flatMap(walk)];

test('« Seul » se confirme avant de s’ouvrir ; « En équipe » non ; ce qui est fait seul se relit', async () => {
  const doc = { createElement: () => node(doc) }, host = node(doc), asked = [], sent = []; let mode = 'TEAM', yes = false, reviewed = null, broken = false;
  const fetch = async (url, { method, body }) => {
    if (method !== 'GET') sent.push([method, url, JSON.parse(body)]);
    if (broken) return { ok: false, status: 403, json: async () => ({ error: 'Réglage réservé à la direction.' }) };
    if (method === 'PUT') mode = JSON.parse(body).mode; if (method === 'POST') reviewed = '2027-01-01';
    return { ok: true, json: async () => ({ markets: [{ market_code: 'CM', team_mode: mode }, { market_code: 'ZZ', team_mode: 'TEAM' }], operations: [{ kind: 'CASH_REFUND', ref_id: 'x', market_code: 'CM', label: 'CM-1', amount: '5000', currency: 'KMF', actor_name: 'Direction', occurred_at: '2027-01-01', reviewed_at: reviewed }] }) };
  };
  await mount(host, { fetch, confirm: text => { asked.push(text); return yes; }, names: { CM: 'Cameroun' } });
  const texts = () => walk(host).map(n => n.textContent), press = target => walk(host).find(n => n.dataset.teamMode === target).on.click();
  expect(walk(host).filter(n => n.dataset.teamMode).every(n => n.dataset.market === 'CM')).toBe(true);
  await press('TEAM'); await press('SOLO'); expect([asked.length, sent.length]).toEqual([1, 0]); expect(asked[0]).toMatch(/^Cameroun : une seule personne/);
  yes = true; await press('SOLO'); expect(texts()).toContain('Fait par une seule personne · 1 à relire');
  await walk(host).find(n => n.textContent === 'C’est relu').on.click(); expect(texts()).toContain('Tout est relu.');
  await press('TEAM'); expect(asked).toHaveLength(2);
  expect(sent).toEqual([['PUT', '/api/admin/markets/CM/team-mode', { mode: 'SOLO' }], ['POST', '/api/admin/markets/solo-operations/review', { kind: 'CASH_REFUND', ref_id: 'x' }], ['PUT', '/api/admin/markets/CM/team-mode', { mode: 'TEAM' }]]);
  broken = true; await press('SOLO'); expect(texts()).toContain('Réglage réservé à la direction.');
});
