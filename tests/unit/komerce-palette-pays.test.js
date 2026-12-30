/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { warm, warmText, paletteCss, PALETTE } = require('../../scripts/lib/komerce-palette');
const { rewrite } = require('../../scripts/v43-front/pays');
const adapter = require('../../scripts/v43-front/action-adapter');
const views = require('../../scripts/v43-front/action-views');

global.V43ActionReference = global.V43ActionReference || (require('../../public/dashboards/v43/action/action-reference.js'), globalThis.V43ActionReference) || require('../../public/dashboards/v43/action/action-reference.js');
const read = file => fs.readFileSync(path.join(__dirname, '../..', file), 'utf8');

test('palette : les couleurs froides deviennent Komerce, les couleurs d’état ne bougent pas', () => {
  expect(['#1d4ed8', '#126957', '#102143', '#64748b', '#dfe5ec', '#f4f6f9', '#d97706'].map(warm)).toEqual([PALETTE.green, PALETTE.green, PALETTE.ink, PALETTE.muted, PALETTE.line, PALETTE.soft, PALETTE.coral]);
  for (const state of ['#9d2f2b', '#fbe9e8', '#8a4f00', '#fdf0d5', '#14693a', '#e3f4ea', '#ffffff']) expect(warm(state)).toBe(state);
  expect(warmText('a{color:#1D4ED8;border:1px solid #abc}')).toBe('a{color:' + PALETTE.green + ';border:1px solid #abc}');
});
test('la feuille servie est celle du générateur : fond blanc, cadres crème, police hébergée ici', () => {
  const css = read('public/dashboards/v43/komerce-palette.css');
  expect(css).toBe(paletteCss(read('public/dashboards/v43/v43-tokens.css')));
  expect(css).toContain('--km-color-canvas: #ffffff;'); expect(css).toContain('--km-color-surface: #fdfaf5;');
  for (const [, url] of css.matchAll(/url\("([^"]+)"\)/g)) expect(fs.existsSync(path.join(__dirname, '../../public', url))).toBe(true);
});
test('aucun bleu écrit en dur dans les feuilles du back-office V44', () => {
  for (const file of ['public/dashboards/v44/bridge/transaction-forms.css', 'scripts/v43-front/compact.css', 'scripts/v43-front/canon-navigation.css']) expect([file, warmText(read(file)) === read(file)]).toEqual([file, true]);
});
test('un pays : son nom une seule fois, sans code ni emoji ; une référence n’est jamais touchée', () => {
  expect(['CG', 'Marché CG', 'KM · KMF', 'Cameroun · CM', 'Historique · Marché KM', '🇨🇬 CG · Congo · XAF', 'Hub central · CM · maison'].map(t => rewrite(t)))
    .toEqual(['Congo', 'Congo', 'Comores · KMF', 'Cameroun', 'Historique · Comores', 'Congo · XAF', 'Hub central · Cameroun · maison']);
  expect(['CG-CG01-BE62M00', 'RM5712 Responsable KM', 'AT · XAF', 'Congo · XAF'].map(t => rewrite(t))).toEqual([null, null, null, null]);
  expect(rewrite('CG · XAF', 'Congo')).toBe('XAF'); expect(rewrite('Nova · 2 PO / CG · CM')).toBe('Nova · 2 PO / Congo · Cameroun');
});
test('alertes de tous les pays : une seule liste, chaque alerte garde son pays, un pays illisible est nommé', async () => {
  const caps = { role: 'admin', destinations: ['action'], markets: [{ market_code: 'KM' }, { market_code: 'CG' }, { market_code: 'CM' }] };
  const fetchJson = jest.fn(async url => {
    if (url.endsWith('/capabilities')) return caps;
    const code = /market\/([A-Z]{2})/.exec(url)[1];
    if (code === 'CM') throw Object.assign(Error('refus'), { status: 403 });
    const rows = url.includes('resolved') ? [] : [{ signal_ref: 'S-' + code, severity: 'urgent', title: 'T', status: 'open', created_at: code === 'CG' ? '2026-12-30T10:00:00Z' : '2026-12-29T10:00:00Z', actions: [] }];
    return { scope: { market: { code } }, signals: rows, pagination: { total: rows.length } };
  });
  const state = await adapter.load(fetchJson, { market: 'ALL' });
  expect(state).toMatchObject({ market: 'ALL', active: { total: 2 }, unread: ['CM'] });
  expect(state.active.rows.map(r => [r.ref, r.market])).toEqual([['S-CG', 'CG'], ['S-KM', 'KM']]);
  expect(fetchJson.mock.calls.filter(([url]) => url.endsWith('/capabilities'))).toHaveLength(1);
  const el = { innerHTML: '', querySelector: () => null }; views.render(el, state, '');
  expect(el.innerHTML).toContain('Tous les pays'); expect(el.innerHTML).toContain('Alertes non lues pour : Cameroun'); expect(el.innerHTML).not.toMatch(/Affiché :|CG 0/);
});
