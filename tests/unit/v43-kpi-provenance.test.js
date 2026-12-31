/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Provenance et consommation de Pilotage et de Commerce V43 : hash de chaque statement repris de la référence gelée, transformations bornées (occurrence unique),
 * module servi = module du manifeste, aucune fonction ni donnée du modèle simulé (sample, money à taux de change, myEx, comparatif) déclarée ni appelée, tout identifiant libre fourni par E ;
 * le module rend les valeurs des lecteurs E, un indicateur sans lecture reste « Non certifié » / « Non disponible », jamais un zéro ni une valeur de la maquette.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parse } = require('@babel/parser');
const traverse = require('@babel/traverse').default;

const ROOT = path.join(__dirname, '..', '..');
const V43 = path.join(ROOT, 'public', 'dashboards', 'v43');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const html = fs.readFileSync(path.join(ROOT, 'docs', 'recette', 'v43-r1', 'Komerce_V43_R1_centre_documents_notifications.html'), 'utf8');
const js = html.slice(html.indexOf('</style><script>') + '</style><script>'.length, html.lastIndexOf('</script>'));
const ast = parse(js, { sourceType: 'script' });
const MODULES = [['pilot', 'Pilot', 'pilotV4'], ['commerce', 'Commerce', 'commerceV4']];

for (const [id, Name, fn] of MODULES) {
  describe(Name + ' V43 : corps de la maquette extrait, modèle simulé remplacé par des lecteurs E', () => {
    const lib = require('../../scripts/lib/v43-' + id + '-reference');
    const prov = JSON.parse(fs.readFileSync(path.join(V43, id, 'provenance.json'), 'utf8'));
    const served = fs.readFileSync(path.join(V43, id, id + '-reference.js'), 'utf8');
    test('provenance : hash de chaque statement (dont ' + fn + '), transformations bornées, module servi = module du manifeste, page consommatrice', () => {
      expect(prov.referenceSha256).toBe(sha(html));
      const regen = lib['extract' + Name + 'Reference'](js, ast);
      expect(regen.manifest.statements).toEqual(prov.statements);
      expect(regen.manifest.transforms).toEqual(prov.transforms);
      expect(regen.manifest.metricsSha256).toBe(prov.metricsSha256);
      expect(prov.statements.map(s => s.selector)).toContain('fn:' + fn);
      expect(Object.values(prov.transforms).every(n => n >= 1)).toBe(true);
      expect(sha(served)).toBe(prov.generatedSha256);
      expect(prov.status).toBe('extracted');
      expect(require('../../scripts/v43-front/reference-coverage.json')[id]).toMatchObject({ render: 'extracted', provenance: id + '/provenance.json' });
      const page = fs.readFileSync(path.join(V43, id, 'index.html'), 'utf8');
      for (const f of ['reader', 'reference', 'views']) expect(page).toContain('/dashboards/v43/' + id + '/' + id + '-' + f + '.js');
    });
    test('aucune fonction ni donnée du modèle simulé n\'est déclarée ni appelée ; tout identifiant libre est fourni par l\'environnement E', () => {
      for (const f of lib.NOT_CARRIED) expect(new RegExp('(?<![.\\w$])' + f + '\\b').test(served)).toBe(false);
      expect(served).not.toMatch(/localStorage|Math\.random|\son\w+="|\(mock\)|exemple|fictive|AJ01|492|655\.957/);
      const parsed = parse(served.replace(/^\/\*.*\*\/\n/, ''), { sourceType: 'script' });
      const free = new Set(); traverse(parsed, { Program(p) { for (const n of Object.keys(p.scope.globals)) free.add(n); } });
      expect([...free].sort()).toEqual(['String', 'globalThis', 'window']);
      const names = ast.program.body.filter(n => n.type === 'FunctionDeclaration' || n.type === 'VariableDeclaration').flatMap(n => n.type === 'FunctionDeclaration' ? [n.id.name] : n.declarations.map(d => d.id.name));
      for (const f of ['sample', 'money', 'myEx']) expect(names).toContain(f);
    });
  });
}

describe('Pilotage V43 : le module rend les lecteurs E ; rentabilité = résultat ECO', () => {
  require(path.join(V43, 'pilot', 'pilot-reference.js'));
  const reader = require('../../scripts/v43-front/pilot-reader.js');
  const h = { esc: x => String(x) };
  const S = { role: 'admin', market: 'KM', period: '30 jours', caps: { destinations: ['pilot', 'eco'] }, scope: { name: 'Comores', currency: 'KMF' }, generatedAt: '2026-11-27T10:40:00.000Z',
    kpis: { paid: { value: '2436000', unit: 'KMF' }, alerts: { value: '2' }, delays: null, result: { value: '300', unit: 'KMF', status: 'PROVISIONAL', month: '2026-11-01', reasons: ['SHIPMENT_CHARGES_PENDING_RECONCILIATION'] } }, cash: null };
  test('valeurs serveur, résultat ECO tel quel, lien vers ECO selon la session, fraîcheur du serveur ; absence = Non disponible / Non certifié', () => {
    const out = globalThis.V43PilotReference(reader.make(S, h, 'Comores')).body().replace(/[\u202f\u00a0]/g, ' ');
    for (const t of ['2 436 000 KMF', '300 KMF', 'Novembre 2026 · provisoire', 'Novembre : provisoire', 'Il manque : des charges d’expédition à rapprocher', '27/11 ', 'data-km-nav="eco"']) expect(out).toContain(t);
    expect(out).toContain('Non certifié'); expect(out).toContain('Non disponible'); expect(out).not.toMatch(/<div class="value[^"]*">0<\/div>|Comparatif|fictive|exemple/);
    expect(globalThis.V43PilotReference(reader.make({ ...S, caps: { destinations: ['pilot'] } }, h, 'Comores')).body()).toContain('Lecture seule');
  });
});
describe('Commerce V43 : le module rend les lecteurs E ; aucun KPI inventé', () => {
  require(path.join(V43, 'commerce', 'commerce-reference.js'));
  const reader = require('../../scripts/v43-front/commerce-reader.js');
  const h = { esc: x => String(x) };
  const S = { role: 'admin', market: 'KM', period: '7 jours', caps: { destinations: ['commerce', 'orders'] }, scope: { name: 'Comores', currency: 'KMF' }, generatedAt: null,
    kpis: { paid: { value: '830000', unit: 'KMF' }, orders: '12' }, buyers: { paid: '4', completeness: 'partial', unidentified: '1' }, products: [{ name: 'Savon', quantity: '32', revenue: { value: '830', unit: 'KMF' } }] };
  test('ventes payées, commandes, acheteurs et assortiment du serveur ; indicateur sans lecture = Non certifié ; décision sans compteur = Non disponible', () => {
    const out = globalThis.V43CommerceReference(reader.make(S, h, 'Comores')).body().replace(/[\u202f\u00a0]/g, ' ');
    for (const t of ['830 000 KMF', '>12<', '>4<', 'Clients identifiés seulement', 'Savon', '830 KMF']) expect(out).toContain(t);
    expect(out).toMatch(/Paiements en attente[\s\S]*?Non certifié/); expect(out).toContain('À vérifier dans le Catalogue'); expect(out).not.toMatch(/Produit A|exemple|fictive/);
    const none = globalThis.V43CommerceReference(reader.make({ ...S, kpis: {}, buyers: null, products: null }, h, 'Comores')).body();
    expect(none).not.toMatch(/<div class="value[^"]*">0<\/div>/); expect(none).toContain('Non disponible');
  });
});

describe('R-B2 : Pilotage et Commerce partagent le format monétaire exact du serveur', () => {
  const pilot = require('../../scripts/v43-front/pilot-reader.js');
  const commerce = require('../../scripts/v43-front/commerce-reader.js');
  const shared = require('../../scripts/v43-front/kpi-money.js');
  const normalized = value => value?.replace(/[\u202f\u00a0]/g, ' ');
  test.each([
    ['1234.56', 'EUR', '1 234,56 EUR'],
    ['12.34', 'ETB', '12,34 ETB'],
    ['1234', 'KMF', '1 234 KMF'],
    ['1234.5', 'XAF', '1 234,5 XAF'],
    ['0', 'EUR', '0,00 EUR'],
    ['-0.125', 'EUR', '-0,125 EUR'],
    ['9007199254740993.99', 'USD', '9 007 199 254 740 993,99 USD'],
  ])('%s %s : aucune perte ni conversion', (value, currency, expected) => {
    expect(pilot.fmt).toBe(shared.fmt);
    expect(commerce.fmt).toBe(shared.fmt);
    expect(normalized(shared.fmt(value, currency))).toBe(expected);
  });
  test.each([[null,'EUR'], ['', 'EUR'], ['12',null], ['NaN','EUR'], ['12','XXX']])('absence ou montant invalide %s %s ne fabrique pas de zéro', (value, unit) => {
    expect(shared.fmt(value, unit)).toBeNull();
  });
});


describe('R-B4 : compteurs partagés, zéro réel et absence distingués', () => {
  const pilot=require('../../scripts/v43-front/pilot-reader.js');
  const commerce=require('../../scripts/v43-front/commerce-reader.js');
  const shared=require('../../scripts/v43-front/kpi-money.js');
  test.each([[0,'0'],['0','0'],['9007199254740993','9007199254740993'],[null,null],[undefined,null],['',null],[false,null],['NaN',null],[-1,null],[1.5,null]])('count(%s) = %s', (value,expected)=>expect(shared.count(value)).toBe(expected));
  test('les deux lecteurs projettent le même contrat de compteur',()=>{
    const h={esc:String}, base={role:'admin',market:'KM',period:'30 jours'};
    const p=pilot.make({...base,kpis:{alerts:{value:0},delays:{value:''}}},h,'Comores');
    expect(p.has('alerts')).toBe(true);
    expect(p.metric('alerts')).toBe('0');
    expect(p.has('delays')).toBe(false);
    expect(p.metric('delays')).toBe('Non disponible');
    const c=commerce.make({...base,kpis:{orders:'0'},buyers:{paid:false},products:[{name:'A',quantity:0},{name:'B',quantity:''}]},h,'Comores');
    expect(c.metric('orders')).toBe('0');
    expect(c.has('buyers')).toBe(false);
    expect(c.assortment()).toEqual([['A','0','Non disponible'],['B','Non disponible','Non disponible']]);
  });
});
