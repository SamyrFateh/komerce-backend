'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const fs=require('fs');
const path=require('path');
const source=fs.readFileSync(path.join(__dirname,'..','..','public','dashboards','canonical','js','shipping-customs-workspace.js'),'utf8');

test('Expéditions & Douane garde seulement Hero + décisions + Transit + Douane',()=>{
  expect(source).toContain("data-workspace-kind', 'shipping-customs");
  expect(source).toContain("'EXPÉDITIONS & DOUANE'");
  expect(source).toContain("'Flux international'");
  const start=source.indexOf('function renderPayload');
  const renderSource=source.slice(start);
  expect(renderSource).not.toContain('renderSignals(rootNode');
  expect(renderSource).not.toContain('renderHistory(rootNode');
  expect(renderSource).toContain('renderTransit(rootNode');
  expect(renderSource).toContain('renderCustoms(rootNode');
});

test('l\'en-tête du workspace porte le rôle hero (cadre et illustration communs aux overviews)', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'public/dashboards/canonical/js/shipping-customs-workspace.js'), 'utf8');
  expect(src).toContain("header.setAttribute('data-dashboard-role', 'hero')");
});

test('la déclaration douane passe par un formulaire intégré (ni prompt ni confirm natif) et propose la correction', () => {
  const start = source.indexOf('function renderCustoms');
  const customs = source.slice(start, source.indexOf('function renderHistory'));
  expect(customs).toContain("openCustomsForm(context, doc, formHost, row, 'declare')");
  expect(customs).toContain("openCustomsForm(context, doc, formHost, row, 'correct')");
  expect(customs).not.toMatch(/Montant douane payé pour/);
  const formSource = source.slice(source.indexOf('function openCustomsForm'), start);
  expect(formSource).not.toMatch(/\b(prompt|confirm)\(/);
  expect(formSource).toContain('customs/shipments/${ref}/declare');
  expect(formSource).toContain('customs/shipments/${ref}/update');
});

test('le formulaire douane est stylé dans canonical-legacy-theme-v1.css (unité, erreur, boutons distincts, mobile)', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'dashboards', 'canonical', 'css', 'canonical-legacy-theme-v1.css'), 'utf8');
  ['.kmc-customs-form {', '.kmc-customs-unit', '.kmc-customs-form-error', '.kmc-customs-form-actions', 'tr.is-highlighted'].forEach(sel => expect(css).toContain(sel));
  expect(css).toMatch(/@media \(max-width: 680px\)\s*\{\s*\.kmc-customs-form/);
});

test('Expéditions & Douane : la colonne Commande ouvre la fiche 360 avec retour, réservée aux rôles autorisés', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'public/dashboards/canonical/js/shipping-customs-workspace.js'), 'utf8');
  expect(src).toContain('nav.canOpenEntity360(context.user)');
  expect(src).toContain("nav.withEntityReturnTo(`/admin/orders/${encodeURIComponent(value)}`, nav.currentReturnTarget(null), 'Retour aux expéditions')");
});

test('création/réactivation douane : aucune présélection des colis éligibles, confirmation avec le nombre de colis',()=>{
  expect(source).not.toMatch(/promptFn\([^\n]*suggested/);
  expect(source).not.toMatch(/candidateRefs\(payload\)\.join/);
  expect(source).toContain("parcelSelectionConfirm('Créer le dossier'");
  const ws=require('../../public/dashboards/canonical/js/shipping-customs-workspace.js');
  expect(ws._test.parseParcelRefs('')).toEqual([]);
  expect(ws._test.parseParcelRefs(' A, B ,A,')).toEqual(['A','B']);
  expect(ws._test.parcelSelectionConfirm('Créer le dossier','D1',['A','B'])).toContain('2 colis');
  expect(ws._test.parcelSelectionConfirm('Créer le dossier','D1',[])).toContain('0 colis');
});
test('dossier lié à une expédition : « Déclarer »/« Corriger » ancienne voie masqués, voie customs-amount indiquée',()=>{
  expect(source).toContain('row.journey_reference && row.is_active');
  expect(source).toContain('data-customs-journey-linked');
  expect(source).toMatch(/row\.status === 'declared' && row\.is_active && !row\.journey_reference/);
});

test('rechargement concurrent : une réponse ancienne est ignorée avant toute projection ou rendu',async()=>{
  const workspace=require('../../public/dashboards/canonical/js/shipping-customs-workspace');
  let firstResolve;
  const first=new Promise(resolve=>{firstResolve=resolve;});
  let refresh;
  const previous=globalThis.KomerceDashboardFreshness;
  globalThis.KomerceDashboardFreshness={watch:opts=>{refresh=opts.refresh;}};
  try{
    const fetch=jest.fn().mockReturnValueOnce(first).mockResolvedValueOnce({ok:false,status:403,json:async()=>({error:'refus'})});
    const notice={setAttribute:jest.fn()};
    const root={replaceChildren:jest.fn(),appendChild:jest.fn(),removeAttribute:jest.fn()};
    const mounting=workspace.mount({root,document:{createElement:()=>notice},ui:{},fetch,
      contextContract:{resolveMarketView:()=>({marketCode:'CM'})},user:{role:'admin'}});
    await expect(refresh()).rejects.toMatchObject({status:403});
    firstResolve({ok:true,json:async()=>({})});
    await expect(mounting).resolves.toEqual({stale:true});
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(root.replaceChildren).toHaveBeenCalledTimes(1);
    expect(root.appendChild).toHaveBeenCalledWith(notice);
  }finally{globalThis.KomerceDashboardFreshness=previous;}
});

test('le workspace capture avant le remplacement DOM et restaure après le rendu du panneau',()=>{
  const body=source.slice(source.indexOf('function renderPayload'),source.indexOf('async function mount'));
  expect(body).toMatch(/panel\?\.capture[\s\S]+rootNode\.replaceChildren\(\)[\s\S]+panel\.render\([\s\S]+panel\.restore\(section, tasks\)/);
});

test('V42 : le poste Transitaire monte l\'en-tête unique de parcours (phase Expédition) via la primitive partagée', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../../public/dashboards/canonical/js/shipping-customs-workspace.js'), 'utf8');
  expect(src).toContain("const journeyHeader=globalThis.KomerceHubPhaseHeader");
  expect(src).toContain("journeyHeader.render(doc,{states:journeyHeader.projectShipmentList(shipments),compact:true})");
  expect(src).toContain("payload.internationalError||!Array.isArray(payload.international)?null");
});
