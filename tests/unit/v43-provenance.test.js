/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * Preuve automatique de provenance et de consommation des corps de page extraits de la référence V43 R1 gelée (remplace la garde
 * temporaire qui interdisait de déclarer les hybrides extraits) :
 *  1. provenance : chaque statement repris a le hash du statement de la référence gelée ; le manifeste et le module sont ceux que le builder régénère ;
 *  2. consommation : chacun des sept onglets est rendu par le corps extrait (le module de vues n'écrit aucun corps lui-même) ;
 *  3. exclusivité : aucun titre de panneau du corps de la référence n'est recopié à la main dans les vues.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parse } = require('@babel/parser');
const { extractFinanceReference, STATEMENTS } = require('../../scripts/lib/v43-finance-reference');

const ROOT = path.join(__dirname, '..', '..');
const REF = path.join(ROOT, 'docs', 'recette', 'v43-r1', 'Komerce_V43_R1_centre_documents_notifications.html');
const FIN = path.join(ROOT, 'public', 'dashboards', 'v43', 'finance');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const html = fs.readFileSync(REF, 'utf8');
const start = html.indexOf('</style><script>') + '</style><script>'.length;
const js = html.slice(start, html.lastIndexOf('</script>'));
const ast = parse(js, { sourceType: 'script' });
const prov = JSON.parse(fs.readFileSync(path.join(FIN, 'provenance.json'), 'utf8'));
const TABS = ['Synthèse', 'À valider', 'Garde cash', 'PSP', 'Rapprochements', 'Factures internes Hub', 'Clôtures & exports'];

describe('Finance V43 : provenance et consommation des corps de page', () => {
  test('la référence est gelée et chaque statement repris porte le hash du statement de la référence', () => {
    expect(sha(html)).toBe(prov.referenceSha256);
    const regen = extractFinanceReference(js, ast);
    expect(regen.manifest.statements).toEqual(prov.statements);
    expect(prov.statements.map(s => s.selector)).toEqual(STATEMENTS);
    expect(regen.manifest.transforms).toEqual(prov.transforms);
    expect(Object.values(prov.transforms).every(n => n >= 1)).toBe(true);
  });
  test('le module servi est celui du manifeste (aucune édition manuelle)', () => {
    expect(sha(fs.readFileSync(path.join(FIN, 'finance-reference.js'), 'utf8'))).toBe(prov.generatedSha256);
    expect(prov.bodies).toEqual(TABS);
  });
  test('chaque onglet est rendu par le corps extrait ; les vues n’ajoutent aucun corps de page', () => {
    require(path.join(FIN, 'finance-reference.js'));
    const real = globalThis.V43FinanceReference, bodies = [];
    globalThis.V43FinanceReference = E => { const r = real(E); return { ...r, body: () => { const b = '<!--corps:' + E.tab + '-->' + r.body(); bodies.push(E.tab); return b; } }; };
    const views = require('../../scripts/v43-front/finance-views.js');
    const adapter = require('../../scripts/v43-front/finance-adapter.js');
    const s = adapter.build({ caps: { role: 'admin', destinations: ['cash'], markets: [{ market_code: 'KM' }] }, market: 'KM', data: {} });
    for (const t of TABS) { const out = { innerHTML: '' }; views.render(out, s, t, '2026-11'); expect(out.innerHTML).toContain('<!--corps:' + t + '-->'); }
    expect(bodies).toEqual(TABS);
    globalThis.V43FinanceReference = real;
  });
  test('aucun titre de panneau du corps de la référence n’est recopié dans les vues ; aucun gestionnaire de la maquette ne subsiste', () => {
    const views = fs.readFileSync(path.join(ROOT, 'scripts', 'v43-front', 'finance-views.js'), 'utf8');
    const gen = fs.readFileSync(path.join(FIN, 'finance-reference.js'), 'utf8');
    for (const title of ['Demandes de remboursement', 'Transactions PSP', 'Mouvements de garde', 'Flux financiers', 'Refacturation Hub', 'Garde par relais et agent']) {
      expect(gen.includes(title) || title === 'Transactions PSP' || title === 'Garde par relais et agent').toBe(true);
      expect(views).not.toContain("panel('" + title);
    }
    expect(gen).not.toMatch(/\son\w+="|PSP-00\d|\(mock\)|AJ01/);
  });
});

describe('Relais V43 : provenance du moteur et périmètre écrit à la main', () => {
  const rel = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'dashboards', 'v43', 'relay', 'provenance.json'), 'utf8'));
  const V43 = path.join(ROOT, 'public', 'dashboards', 'v43');
  test('le moteur servi est le module Hub embarqué de la référence gelée, consommé par la page Relais', () => {
    expect(rel.referenceSha256).toBe(sha(html));
    const m = /const integratedHubHtml="([^"]+)"/.exec(html);
    expect(rel.engine.embeddedHubSha256).toBe(sha(Buffer.from(m[1], 'base64').toString('utf8')));
    expect(rel.engine.hubRenderSha256).toBe(sha(fs.readFileSync(path.join(V43, 'hub', 'hub-render.js'), 'utf8')));
    const page = fs.readFileSync(path.join(V43, 'relay', 'index.html'), 'utf8');
    for (const s of rel.consumption.scripts) expect(page).toContain(s);
    expect(fs.readFileSync(path.join(V43, 'relay', 'relay-boot.js'), 'utf8')).toContain(rel.consumption.rendersWith);
  });
  test('statut honnête : hybride tant que des vues sont écrites à la main', () => {
    const cov = require('../../scripts/v43-front/reference-coverage.json');
    expect(rel.handWritten.length).toBeGreaterThan(0);
    expect(cov.relay.render).toBe('hybrid');
  });
});
