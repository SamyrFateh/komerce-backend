'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const fs=require('fs');
const path=require('path');
const SRC=fs.readFileSync(path.join(__dirname,'..','..','public','dashboards','canonical','js','operations-decision.js'),'utf8');

describe('operations-decision visual hierarchy contract',()=>{
  test('keeps Operations to Hero → health recap → primary chain only',()=>{
    expect(SRC).toContain("data-dashboard-hierarchy', 'hero-attention-primary-secondary");
    const renderStart=SRC.indexOf('function render(rootNode');
    const renderSource=SRC.slice(renderStart);
    const hero=renderSource.indexOf('dashboard.appendChild(header)');
    const attention=renderSource.indexOf('dashboard.appendChild(renderControlHealthSummary');
    const primary=renderSource.indexOf('dashboard.appendChild(chain.section)');
    expect(renderStart).toBeGreaterThanOrEqual(0);
    expect(hero).toBeGreaterThanOrEqual(0);
    expect(attention).toBeGreaterThan(hero);
    expect(primary).toBeGreaterThan(attention);
    // Aucun bloc secondaire : la chaîne est l'unique surface de supervision.
    expect(SRC.split("data-dashboard-role', 'secondary").length - 1).toBe(0);
    expect(SRC).not.toContain("cardSection(doc, 'File d’exécution'");
    expect(SRC).not.toContain("cardSection(doc, 'Approfondir'");
    expect(SRC).not.toContain("cardSection(doc, 'Colis en retard critique'");
  });
});

test('le Hero Operations porte le kicker OPÉRATIONS (= libellé du menu, UX-06)', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'public/dashboards/canonical/js/operations-decision.js'), 'utf8');
  expect(src).toContain("'OPÉRATIONS'");
  expect(src).not.toContain('KOMERCE · ADMIN CANONICAL');
});

test('le helper des retards critiques affiche le seuil serveur (thresholds.shipped_late_days)', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'public/dashboards/canonical/js/operations-decision.js'), 'utf8');
  expect(src).toContain('payload.thresholds.shipped_late_days');
});

test('le titre du Hero Operations n’est plus doublé (« Tour de contrôle » vit dans Piloter)', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'public/dashboards/canonical/js/operations-decision.js'), 'utf8');
  expect(src).toContain("'kmc-dashboard-title', 'Où en sont les commandes ?')");
  expect(src).not.toContain('Opérations — Tour de contrôle');
});

test('Operations ne duplique plus de files d’attente sous la chaîne (supervision unique)', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'public/dashboards/canonical/js/operations-decision.js'), 'utf8');
  ['Cash à confirmer', 'À commander', 'En attente de réception Hub', 'Préparer le colis', 'orders-pending-cash', 'orders-to-order', 'orders-ready-for-parcel'].forEach(label => {
    expect(src).not.toContain(label);
  });
  expect(src).toContain('kmc-control-panel-close');
});

test('les signaux d’Opérations mènent à l’Action Center (« Traiter ») et plus à des ancres mortes', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'public/dashboards/canonical/js/operations-decision.js'), 'utf8');
  expect(src).toContain("'/admin/action-center?severity=critical'");
  expect(src).toContain("'/admin/action-center?severity=warning'");
  ['#operations-signals', '#operations-delays', '#operations-kpis'].forEach(anchor => expect(src).not.toContain(anchor));
  // Les lignes de la chaîne ouvrent Order 360 avec le retour vers Opérations.
  expect(src).toContain("contextualHref(`/admin/orders/${encodeURIComponent(order.order_reference)}`, '/admin/operations', 'Retour aux opérations')");
});

test('une chaîne sans commandes se replie même si des agrégats serveur existent', () => {
  expect(SRC).toContain('columns.some(column => column.orders.length > 0)');
  expect(SRC).not.toContain('columns.some(column => column.alerts.length > 0)');
  expect(SRC).toContain("isEmpty ? 'kmc-control-chain is-empty' : 'kmc-control-chain is-active'");
  expect(SRC).toContain('Aucune commande dans la chaîne pour le périmètre sélectionné.');
});


test('les six phases ne reprennent que les positions serveur et ne fabriquent aucun statut de remise', () => {
  const view = require('../../public/dashboards/canonical/js/operations-decision');
  const one = (reference) => ({ order_reference: reference, health: 'UNKNOWN' });
  const model = {
    control_chain: {
      stages: ['ORDER', 'PURCHASING', 'SUPPLIER', 'HUB_RECEIVING',
        'HUB_CONTROL', 'FORWARDER', 'TRANSPORT', 'CUSTOMS', 'RELAY']
        .map(key => ({ key, label: key })),
      by_stage: {
        ORDER: [one('A'), one('B')], PURCHASING: [one('C')], SUPPLIER: [one('D')],
        HUB_RECEIVING: [one('E')], HUB_CONTROL: [], FORWARDER: [],
        TRANSPORT: [one('F')], CUSTOMS: [one('G')], RELAY: [one('H')],
      },
    },
  };
  const base = {
    OPERATIONS_SCHEMA: {},
    visibleDrillSchema: (_schema, user) => ({ drill: user.role === 'admin' ? [
      { id: 'operations-workspace', href: '/admin/workspaces/operations' },
      { id: 'shipping-customs-workspace', href: '/admin/workspaces/shipping-customs' },
    ] : [
      { id: 'operations-workspace', href: '/admin/workspaces/operations' },
    ] }),
  };
  const admin = view.projectProcessPhases(model, { role: 'admin' }, base);
  expect(admin.map(p => p.label)).toEqual([
    'Commande', 'Achat fournisseur', 'Réception Hub',
    'Transport / Douane', 'Relais', 'Remise client',
  ]);
  expect(admin.map(p => p.helper)).toEqual([
    '2 commandes positionnées', '2 commandes positionnées',
    '1 commande positionnée', '2 commandes positionnées',
    '1 commande positionnée', 'Non disponible ici · voir Order 360',
  ]);
  expect(admin.map(p => p.tone)).toEqual(Array(6).fill('neutral'));
  expect(admin.slice(0,5).map(p=>p.count)).toEqual([2,2,1,2,1]);
  expect(admin[3].healthCounts).toEqual({GREEN:0,ORANGE:0,RED:0,UNKNOWN:2});
  expect(admin[5].healthCounts).toBeUndefined();
  expect(admin[1].href).toBe('?stage=PURCHASING');
  expect(admin[2].href).toBe('?stage=HUB');
  expect(admin[3].href).toBe('?stage=CUSTOMS');
  expect(admin[5].href).toBeUndefined();
  expect(admin[5].observed).toBe(false);

  const marketOperator = view.projectProcessPhases(model, { role: 'market_operator' }, base);
  expect(marketOperator[1].href).toBe('?stage=PURCHASING');
  expect(marketOperator[3].href).toBe('?stage=CUSTOMS');
  expect(marketOperator[2].href).toBe('?stage=HUB');
});

test('données incomplètes : aucune fausse position zéro ni phase valide sans la chaîne', () => {
  const view = require('../../public/dashboards/canonical/js/operations-decision');
  const base = { OPERATIONS_SCHEMA:{}, visibleDrillSchema:()=>({drill:[]}) };
  expect(view.projectProcessPhases({}, {role:'admin'}, base)).toEqual([]);
  const subset = view.projectProcessPhases({
    control_chain: {
      stages:[{key:'ORDER',label:'Commande'}],
      by_stage:{ORDER:[{order_reference:'R1'}]},
    },
  }, {role:'admin'}, base);
  expect(subset[0].helper).toBe('1 commande positionnée');
  expect(subset[1].helper).toBe('Position indisponible');
  expect(subset[1].href).toBeUndefined();
  expect(subset[5].helper).toContain('Non disponible');
  const absentArray = view.projectProcessPhases({
    control_chain:{stages:[{key:'ORDER',label:'Commande'}],by_stage:{}}
  }, {role:'admin'},base);
  expect(absentArray[0]).toMatchObject({observed:false,count:null,healthCounts:null});
  expect(absentArray[0].href).toBeUndefined();
});

test('Opérations : le filtre stage est lu depuis l’URL, conserve marché et période, et ignore une valeur inconnue', () => {
  jest.resetModules();
  globalThis.location = { pathname: '/admin/operations', search: '?market=CM&period=90&stage=CUSTOMS' };
  try {
    const mod = require('../../public/dashboards/canonical/js/operations-decision.js');
    expect(mod.stageFilterKey()).toBe('CUSTOMS');
    expect(mod.stageHref('HUB')).toBe('/admin/operations?market=CM&period=90&stage=HUB');
    expect(mod.stageHref(null)).toBe('/admin/operations?market=CM&period=90');
    expect(mod.stageHref('CUSTOMS','RED')).toBe('/admin/operations?market=CM&period=90&stage=CUSTOMS&health=RED');
    globalThis.location.search += '&health=RED';
    expect(mod.healthFilterKey()).toBe('RED');
    expect(mod.stageHref('HUB')).toBe('/admin/operations?market=CM&period=90&stage=HUB');
    globalThis.location.hash = '#operations-control-chain';
    expect(mod.stageHref('ALL')).toBe('/admin/operations?market=CM&period=90&stage=ALL#operations-control-chain');
    globalThis.location.hash = '';
    globalThis.location.search = '?stage=HANDOFF';
    expect(mod.stageFilterKey()).toBeNull();
    globalThis.location.search = '?stage=nimporte';
    expect(mod.stageFilterKey()).toBeNull();
  } finally {
    delete globalThis.location;
  }
});

test('le flux vivant relit les faits toutes les 60 secondes sans masquer un dossier actif', () => {
  expect(SRC).toContain('win.setInterval(() => {');
  expect(SRC).toContain('}, 60000)');
  expect(SRC).toContain("options.document.visibilityState === 'hidden'");
  expect(SRC).toContain(".kmc-control-detail-dock:not([hidden])");
  expect(SRC).toContain('button.click()');
  expect(SRC).toContain("prefers-reduced-motion: reduce");
});


test('Vue opérations : phrases courtes basées sur le code métier, sans code technique dans la carte', () => {
  const { describeControlCause: show, controlCauseAge, controlOwnerLabel } =
    require('../../public/dashboards/canonical/js/operations-decision');
  const cases = [
    [{code:'ordered_without_purchase_order', summary:'1 item(s) non couvert(s) par une ligne d’achat depuis 11404 min'}, '1 article sans achat fournisseur', '7 j 22 h'],
    [{code:'supplier_payment_review', summary:'ambiguous · rapprochement unverified · PAYMENT_AMBIGUOUS_RECONCILIATION_REQUIRED'}, 'Paiement fournisseur à vérifier', 'Rapprochement non confirmé'],
    [{code:'parcel_blocked', summary:'Statut "in_transit" depuis 8 jours (cmd K-1)'}, 'Suivi transport à vérifier', 'depuis 8 j'],
    [{code:'parcel_blocked', summary:'Statut "arrived" depuis 8 jours'}, 'Suite de l’arrivée à vérifier', 'Colis arrivé'],
    [{code:'parcel_blocked', summary:'Statut "available" depuis 8 jours'}, 'Retrait client en attente', 'Colis disponible'],
    [{code:'hub_non_compliant', summary:'Article non conforme au contrôle HUB'}, 'Article isolé au Hub', 'Non-conformité'],
    [{code:'customer_payment_attention', summary:'Le paiement client est explicitement en échec.'}, 'Paiement client échoué', 'pas abouti'],
    [{code:'purchasing_po_creation_failed', summary:'product_id=x sku_id=abc error=timeout'}, 'Création de PO échouée', 'non créée'],
  ];
  cases.forEach(([cause, title, fragment]) => {
    const result = show(cause, 'PURCHASING', 'RED');
    expect(result.title).toBe(title);
    expect(result.detail).toContain(fragment);
    expect(JSON.stringify(result)).not.toMatch(/item\(s\)|in_transit|available|PAYMENT_AMBIGUOUS_|sku_id=/);
  });
  expect(controlCauseAge('depuis 11404 min')).toBe('depuis 7 j 22 h');
  expect(controlOwnerLabel('sourcing')).toBe('Sourcing');
  expect(controlOwnerLabel('unknown_system')).toBeNull();
});

test('Vue opérations : ne jamais inventer une cause, un retard ou un responsable', () => {
  const { describeControlCause: show } = require('../../public/dashboards/canonical/js/operations-decision');
  expect(show({code:'FUTURE_NEW_SIGNAL',summary:'UNKNOWN_CODE_1219'}, 'TRANSPORT', 'RED'))
    .toEqual({ title:'Anomalie à examiner', detail:'Cause à consulter dans le dossier', next:null });
  expect(show(null, 'SUPPLIER', 'ORANGE'))
    .toEqual({ title:'Point à surveiller', detail:'Cause non précisée', next:null });
  expect(show(null, 'RELAY', 'GREEN', true))
    .toEqual({ title:'Commande locale en cours', detail:'Préparation et retrait au relais', next:null });
  expect(show({code:'parcel_blocked',summary:'Statut "in_transit" depuis 8 jours'},'TRANSPORT','RED').title)
    .not.toMatch(/bloqu/);
});

test('les alertes structurelles ne se dupliquent pas dans le parcours', () => {
  // Le backend garde les regroupements, l'UI ne rend que la commande gouvernante.
  expect(SRC).toContain('structuralAlerts');
  expect(SRC).toContain('alerts: structuralAlerts');
  expect(SRC).not.toContain('kmc-control-structural-alert');
  expect(SRC).not.toContain('commandes · même anomalie');
  expect(SRC).toContain('const isEmpty = !hasOrders;');
});

test('population : exhaustivité uniquement attestée et réconciliée avec la liste', () => {
  const view=require('../../public/dashboards/canonical/js/operations-decision');
  const stages=view.PROCESS_PHASES.flatMap(phase=>phase.stages).map(key=>({key,label:key}));
  const by_stage=Object.fromEntries(stages.map(({key})=>[key,[]]));
  by_stage.ORDER=[{order_reference:'K1',health:'GREEN'}];
  const model={control_chain:{stages,by_stage,population:{total:9,shown:1,limit:250,complete:false,clock:'current_active_orders',simulation_scope:'real_only'}}};
  expect(view.projectPopulation(model)).toEqual({shown:1,total:9,state:'partial'});
  model.control_chain.population.total=1;
  model.control_chain.population.complete=true;
  expect(view.projectPopulation(model)).toEqual({shown:1,total:1,state:'complete'});
  model.control_chain.population.shown=2;
  expect(view.projectPopulation(model)).toEqual({shown:1,total:null,state:'unknown'});
  delete model.control_chain.population;
  expect(view.projectPopulation(model)).toEqual({shown:1,total:null,state:'unknown'});
  delete by_stage.CUSTOMS;
  expect(view.projectPopulation(model)).toEqual({shown:null,total:null,state:'unknown'});
});
