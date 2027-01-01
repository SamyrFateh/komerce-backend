/**
 * @e2e   relais-live-execution.spec.js
 * @feature dashboard (Relais live · Exécution, /admin/relais-live?view=execute)
 * @brief Les opérations Relais (encaisser, réceptionner, remettre) sont exécutables depuis Relais live,
 *        via les routes canoniques du Workspace (une seule mutation par clic, marché conservé, aucune action Hub).
 *        Reception, regle a deux branches : colis IMPORT (rattache a une expedition) = attestation d'expedition, jamais de geste receive,
 *        quel que soit son statut ; colis LOCAL expedie par le Hub = geste « Reçu au relais » (parcels/:ref/receive).
 *        API simulée : aucun serveur ni base requis, aucune donnée réelle modifiée.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');

const CANONICAL = path.join(__dirname, '..', '..', 'public', 'dashboards', 'canonical');
const FX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'pricing-atelier-km.json'), 'utf8'));
const ORIGIN = 'http://komerce.test';
const API = '/api/admin/workspaces/operations/market/KM';
const CASH_API = '/api/admin/workspaces/accounting/market/KM';
const CASH = {
  scope: { code: 'KM', name: 'Comores' },
  filters: { from: '2026-10-01', to: '2026-10-12', hours: 48 },
  summary: { expected_kmf: 0, collected_kmf: 0, held_kmf: 0, closed_kmf: 0, transfers_to_act: 0, holders_over_ceiling: 0, holders_overdue: 0, legacy_to_regularize_kmf: 0, pending_deposits: 0, uncollected_kmf: 0 },
  reconciliation: { expected_kmf: 0, collected_kmf: 0, transferred_kmf: 0, closed_kmf: 0, lost_kmf: 0, held_kmf: 0, gap_collection_kmf: 0, gap_closure_kmf: 0 },
  custody: { limits: {}, holders: [], recipients: [], destinations: [], transfers: [], legacy_to_regularize: [] },
  deposits: [], uncollected: [], collections: [], invoices: [],
};
const WORKSPACE = {
  scope: { code: 'KM', name: 'Comores' },
  summary: { hub_to_order: 1, hub_unassigned: 1, hub_to_ship: 1, relay_cash_pending: 1, relay_to_receive: 2, relay_local_receipt_pending: 1, relay_to_collect: 1, inventory_to_assign: 1 },
  queues: {
    hub: {
      to_order: [{ reference: 'K-ORDER-1', client_name: 'Client A', relais_name: 'Relais Moroni', total_kmf: 25000 }],
      to_ship: [{ reference: 'PCL-KM-1', recipient_name: 'Client A', destination_island: 'Grande Comore' }],
    },
    relay: {
      cash_pending: [{ reference: 'K-CASH-1' }],
      local_receipt_pending: [{
        id:'11111111-1111-4111-8111-111111111111',
        reference:'K-LOCAL-1',client_name:'Client local',relais_name:'Relais Moroni',item_count:1,
      }],
      // PCL-KM-2 : colis import rattache a une expedition (reception = attestation) ; PCL-KM-4 : colis local expedie par le Hub.
      to_receive: [{ reference: 'PCL-KM-2', local_receivable: false }, { reference: 'PCL-KM-4', local_receivable: true }],
      to_collect: [{ reference: 'PCL-KM-3' }],
    },
  },
  distribution: { unassigned: [{ reference: 'K-DIST-1', client_name: 'Client B', item_count: 2, total_kmf: 12000 }] },
  inventory: {
    items: [{ item_id: 'item-1', order_ref: 'K-ORDER-1', product_name: 'Coque', status: 'received', destination_island: 'Grande Comore', received_at: '2026-10-17T10:00:00Z', proposed_parcel_ref: 'PCL-KM-1' }],
    open_parcels: [{ reference: 'PCL-KM-1', destination_island: 'Grande Comore', item_count: 1 }],
  },
};


const ITEM_A = '11111111-1111-4111-8111-111111111111';
const ITEM_B = '22222222-2222-4222-8222-222222222222';
const RELAY_SHIPMENTS = {
  market: { code: 'KM' },
  shipments: [{
    reference: 'SHIP-KM-1', stage: 'local_delivery', receivable: true,
    boxes: [{
      unit_id: 'box-1', reference: 'BOX-KM-1', state: 'DISPATCHED',
      orders: [{ order_id: 'o1', reference: 'K-ORDER-1', items: [
        { order_item_id: ITEM_A, product: 'Coque', ordered: 4, expected: 3, shipped: 3, missing: 1, received: null, received_gap: null, incident_id: null, handed: 0 },
        { order_item_id: ITEM_B, product: 'Câble', ordered: 2, expected: 2, shipped: 2, missing: 0, received: 2, received_gap: 0, incident_id: null, handed: 1 },
      ] }],
    }],
  }],
};

async function mount(page, posts = [], { shipments = RELAY_SHIPMENTS, focus = '', counter = false, agent = false } = {}) {
  page.on('dialog', (dialog) => dialog.accept());
  await page.route(`${ORIGIN}/**`, async (route) => {
    const url = new URL(route.request().url());
    const json = (b, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(b) });
    if (url.pathname === '/admin/relais-live') return route.fulfill({ contentType: 'text/html', path: path.join(CANONICAL, 'index.html') });
    if (url.pathname.startsWith('/dashboards/canonical/')) {
      const file = path.join(CANONICAL, url.pathname.replace('/dashboards/canonical/', ''));
      return fs.existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: '' });
    }
    if (route.request().method() === 'POST') {
      posts.push({ path: url.pathname, body: route.request().postDataJSON() });
      await new Promise((resolve) => setTimeout(resolve, 150));
      return json({ ok: true, result: { receipts: [{ incident_id: 'inc-1' }] } });
    }
    if (url.pathname === '/api/auth/me') return json(agent?{...FX.auth_me,role:'agent_relais',relais_id:'relay-1'}:FX.auth_me);
    if (url.pathname === '/api/admin/dashboard/context') return json(agent?{...FX.context,actor:{...FX.context.actor,role:'agent_relais'}}:FX.context);
    if (url.pathname === API) return json(WORKSPACE);
    if (url.pathname === `${API}/relay-shipments`) return json(shipments);
    if (url.pathname === `${API}/relay/boxes/scan`) {
      const box=shipments.shipments[0].boxes.find(b=>b.reference===url.searchParams.get('code'));
      if(!box)return json({code:'RELAY_BOX_NOT_FOUND'},404);
      return json({shipment_reference:shipments.shipments[0].reference,stage:'local_delivery',box_reference:box.reference,items:box.orders.flatMap(o=>o.items.map(i=>({order_item_id:i.order_item_id,expected_in_box:i.expected,attested:i.received!==null,received:i.received})))});
    }
    if (url.pathname === `${API}/relay/labels/resolve`) {
      const code = url.searchParams.get('code');
      if (/^KQ1_A\d$/.test(code)) return json({ ok: true, label: { target_type:'ARTICLE',label_id:code,order_item_id:ITEM_A,box_unit_id:'box-1' } });
      if (code === 'KQ1_X1') return json({ ok:true,label:{target_type:'ARTICLE',label_id:code,order_item_id:'99999999-9999-4999-8999-999999999999',box_unit_id:'box-1'} });
      if (code === 'KQ1_B1'||code === 'ALIAS_B1') return json({ok:true,label:{target_type:'ARTICLE',label_id:'label-b1',order_item_id:ITEM_A,box_unit_id:'box-2'}});
      return json({ code: 'HUB_LABEL_NOT_FOUND', error: 'Étiquette inconnue' }, 404);
    }
    if (url.pathname === CASH_API) return json(CASH);
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto(`${ORIGIN}/admin/relais-live?view=${counter?'remises':'execute'}${focus?'&focus='+focus:''}`);
  await page.locator('select').first().selectOption({ label: 'Comores' });
  await expect(page.locator('h1')).toHaveText(counter?'Remises client':'Poste de travail Relais');
}


const ARCHIVED_SHIPMENTS={
  market:{code:'KM'},
  shipments:[{
    reference:'SHIP-KM-DONE',stage:'relay_received',receivable:false,
    boxes:[{reference:'BOX-KM-DONE',orders:[{reference:'K-DONE',items:[
      {order_item_id:ITEM_A,product:'Coque',expected:2,shipped:2,missing:0,received:2,incident_id:null,handed:2},
    ]}]}],
  }],
};

test('SAV physique : Chromium agent Relais confirme une reprise puis retrouve la preuve après rechargement (API simulée)', async ({page})=>{
  const REQUEST='33333333-3333-4333-8333-333333333333';
  const observations=[];
  let receipt=null;
  const posts=[];
  await mount(page,posts);

  // Le navigateur fonctionne avec un agent Relais simulé ; les appels SAV seuls
  // sont simulés, jamais envoyés au vrai serveur staging.
  const user={...FX.auth_me,role:'agent_relais',relais_id:'44444444-4444-4444-8444-444444444444'};
  const ctx={...FX.context,actor:{...FX.context.actor,role:'agent_relais'},access:{
    ...FX.context.access,defaultMarket:'KM',allowedMarkets:['KM'],
  }};
  await page.route(ORIGIN+'/api/auth/me', route=>route.fulfill({
    status:200,contentType:'application/json',body:JSON.stringify(user),
  }));
  await page.route(ORIGIN+'/api/admin/dashboard/context', route=>route.fulfill({
    status:200,contentType:'application/json',body:JSON.stringify(ctx),
  }));
  await page.route(ORIGIN+'/api/relay/returns',route=>route.fulfill({
    status:200,contentType:'application/json',body:JSON.stringify({requests:[{
      id:REQUEST,status:'open',return_quantity:1,return_reason:'defective',
      order_reference:'E2E-SAV-001',product_name:'Article de recette',
      receipt_id:receipt?.id||null,received_quantity:receipt?.quantity||null,
      storage_zone:receipt?.storage_zone||null,received_at:receipt?.received_at||null,
    }]}),
  }));
  await page.route(ORIGIN+'/api/relay/returns/intake',async route=>{
    const body=route.request().postDataJSON();
    observations.push(body);
    if(receipt)return route.fulfill({status:409,contentType:'application/json',
      body:JSON.stringify({code:'RETURN_INTAKE_ALREADY_RECORDED'})});
    receipt={id:'55555555-5555-4555-8555-555555555555',request_id:REQUEST,
      quantity:1,storage_zone:body.storage_zone,condition_code:body.condition_code,
      received_at:'2026-11-09T00:00:00Z'};
    return route.fulfill({status:201,contentType:'application/json',
      body:JSON.stringify({receipt,replayed:false})});
  });

  await page.goto(ORIGIN+'/admin/relais-live?view=execute&focus=returns&market=KM');
  const slot=page.locator('[data-relay-return-requests]');
  await expect(slot).toBeVisible();
  const form=slot.locator('[data-relay-return-intake]');
  await expect(form).toBeVisible();
  await form.locator('[data-relay-intake-request]').selectOption(REQUEST);
  await form.getByLabel('État physique constaté').selectOption('opened');
  await form.getByLabel('Lettre de zone facultative').fill('A');
  await form.getByLabel('Constat physique de reprise').fill('Produit E2E reçu au comptoir ; emballage ouvert.');
  const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/relay/returns/intake'
    && r.request().method()==='POST');
  await form.locator('[data-relay-intake-submit]').click();
  expect((await response).status()).toBe(201);
  expect(observations).toEqual([{
    request_id:REQUEST,condition_code:'opened',storage_zone:'A',
    observation:'Article repris au comptoir · Emballage ouvert · Produit E2E reçu au comptoir ; emballage ouvert.',
  }]);
  await expect(slot.locator('[data-relay-return-list]')).toContainText('Reçu · 1 unité(s) · zone A');
  await expect(slot.locator('[data-relay-return-feedback]')).toContainText('Article repris et mis de côté');
  await page.reload();
  await expect(page.locator('[data-relay-return-list]')).toContainText('Reçu · 1 unité(s) · zone A');
  await expect(page.locator('[data-relay-return-intake]')).toBeHidden();
  expect(observations).toHaveLength(1);
  expect(posts.filter(p=>/wallet|refund|stock|returns/i.test(p.path))).toHaveLength(0);
});


test('G3 LOCAL_STOCK : réception directe dans le Kanban conservé, preuve obligatoire et POST unique (API simulée)', async ({ page }) => {
  await page.setViewportSize({ width:1440, height:900 });
  const posts=[];
  await mount(page,posts,{focus:'receive'});
  const dock=page.locator('[data-relay-execution-jump="receive"]');
  await expect(dock).toContainText('2');
  await expect(page.locator('#relay-execution-receive')).toHaveCount(1);
  await expect(page.locator('[data-relay-local-receive-lane]')).toBeVisible();
  const card=page.locator('[data-relay-local-order="K-LOCAL-1"]');
  await expect(card).toBeVisible();
  // La branche colis déjà expédié et la branche directe restent dans la même file.
  await expect(page.locator('#relay-execution-receive [data-workspace-action="receive"]')).toHaveCount(1);
  const button=card.locator('[data-workspace-action="local-relay-receipt"]');
  await button.click();
  expect(posts).toHaveLength(0);
  await expect(page.locator('[data-workspace-feedback]')).toContainText('Confirmez la réception physique');
  await card.locator('[data-local-physical-proof]').check();
  await button.click();
  expect(posts).toHaveLength(0);
  await card.locator('[data-local-receipt-note]').fill('RECU-G3-LOCAL');
  await button.dblclick();
  await expect.poll(()=>posts.filter(item=>item.path.endsWith('/local-relay-receipt')).length).toBe(1);
  expect(posts.find(item=>item.path.endsWith('/local-relay-receipt'))).toEqual({
    path:'/api/orders/11111111-1111-4111-8111-111111111111/local-relay-receipt',
    body:{physical_received:true,note:'RECU-G3-LOCAL'},
  });
  await expect(page.locator('[data-workspace-feedback]')).toContainText('réception physique attestée');
  expect(posts).toHaveLength(1);
});

for (const [name, viewport] of [['desktop', { width: 1536, height: 1024 }], ['mobile', { width: 390, height: 844 }]]) {
  test.describe(`Relais live · Exécution — ${name}`, () => {
    test.use({ viewport });

    test('atelier : accès directs vers les espaces du relais (Réception & tri, À remettre, En attente, Historique + files historiques), sans compteurs Hub ni action fictive', async ({page})=>{
      await mount(page);
      const dock=page.locator('.kmc-relay-execution-jumpbar');
      await expect(dock.locator('[data-relay-execution-jump]')).toHaveCount(6);
      for(const key of ['shipments','cash','receive','collect','pending','history']){
        const jump=dock.locator('[data-relay-execution-jump="'+key+'"]');
        await expect(jump).toHaveAttribute('href','#relay-execution-'+key);
        await expect(page.locator('#relay-execution-'+key)).toHaveCount(1);
      }
      await expect(dock.locator('[data-relay-execution-jump="shipments"]')).toContainText('Réception & tri');
      await expect(dock.locator('[data-relay-execution-jump="pending"]')).toContainText('En attente');
      await expect(dock.locator('[data-relay-execution-jump="history"]')).toContainText('Historique');
      await expect(page.locator('#relay-execution-pending [data-relay-pending]')).toHaveCount(1);
      await expect(page.locator('[data-relay-search]')).toHaveCount(1);
      await expect(dock.locator('[data-relay-execution-jump="shipments"]')).toContainText('1');
      await expect(dock.locator('[data-relay-execution-jump="receive"]')).toContainText('2');
      await expect(page.locator('[data-workspace-mode="relay-execution"] .kmc-workspace-metrics')).toHaveCount(0);
      await dock.locator('[data-relay-execution-jump="collect"]').click();
      await expect(page).toHaveURL(/#relay-execution-collect/);
      await expect(page.locator('#relay-execution-collect')).toBeVisible();
      await expect(page.locator('#relay-execution-shipments')).toBeHidden();
      await expect(dock.locator('[data-relay-execution-jump="collect"]')).toHaveAttribute('aria-current','true');
      await expect(dock.locator('[data-relay-execution-jump="shipments"]')).not.toHaveAttribute('aria-current','true');
    });


    test('arrivages déjà réceptionnés : rien de déplié, historique disponible à la demande',async({page})=>{
      await mount(page,[],{shipments:ARCHIVED_SHIPMENTS,focus:'shipments'});
      await expect(page.locator('#relay-execution-shipments')).toBeVisible();
      await expect(page.locator('.kmc-relay-work-done')).toContainText('Aucun arrivage à réceptionner');
      await expect(page.locator('[data-relay-execution-jump="shipments"]')).toContainText('0');
      const archive=page.locator('[data-relay-shipment-archive]');
      await expect(archive).toBeVisible();
      await expect(archive).not.toHaveAttribute('open','');
      await expect(page.locator('[data-relay-shipment="SHIP-KM-DONE"]')).toBeHidden();
      await archive.locator('summary').first().click();
      await expect(page.locator('[data-relay-shipment="SHIP-KM-DONE"]')).toBeVisible();
      const historical=page.locator('[data-relay-shipment="SHIP-KM-DONE"]');
      await expect(historical).not.toHaveAttribute('open','');
      await expect(historical).toContainText('1 COMBOX · 1 commande(s)');
      await expect(historical).toContainText('Réception attestée');
      const details=historical.locator('[data-relay-archive-detail]');
      await expect(details).toBeHidden();
      await historical.locator('summary').first().click();
      await expect(details).toBeVisible();
      await expect(details).not.toHaveAttribute('open','');
      await expect(historical.locator('[data-relay-item]')).toBeHidden();
      await details.locator('summary').click();
      await expect(historical.locator('[data-relay-item]')).toBeVisible();
      await expect(historical.locator('thead th')).toHaveText(['Article','Expédié','Reçu','Remis']);
      await expect(page.locator('[data-workspace-action="relay-shipment-receive"]')).toHaveCount(0);
    });


    test('zéro réception importée : message court, historique replié et accès au travail réel',async({page})=>{
      const posts=[];
      await mount(page,posts,{shipments:ARCHIVED_SHIPMENTS,focus:'shipments'});
      await expect(page.locator('[data-relay-arrivals-pending="0"]')).toBeVisible();
      await expect(page.locator('.kmc-relay-arrival-empty strong')).toHaveText('Aucun arrivage à réceptionner');
      await expect(page.locator('[data-relay-shipment-archive]')).not.toHaveAttribute('open','');
      const next=page.locator('[data-relay-next-operation="collect"]');
      await expect(next).toContainText('1 remise(s) client en attente');
      await next.click();
      await expect(page.locator('#relay-execution-collect')).toBeVisible();
      await expect(page.locator('#relay-execution-shipments')).toBeHidden();
      await expect(page.locator('[data-relay-execution-jump="collect"]')).toHaveAttribute('aria-current','true');
      expect(posts).toHaveLength(0);
    });

    test('focus lisible sans bandeau graphite et sans information de réception fictive',async({page})=>{
      await mount(page,[],{shipments:ARCHIVED_SHIPMENTS,focus:'shipments'});
      const active=page.locator('[data-relay-execution-jump="shipments"]');
      await expect(active).toHaveAttribute('aria-current','true');
      await expect(active).toHaveCSS('background-color','rgb(255, 255, 255)');
      await expect(page.locator('[data-relay-shipment-archive]')).not.toHaveAttribute('open','');
      await expect(page.locator('[data-relay-arrivals-pending="0"]')).toBeVisible();
    });

    test('sélection directe par URL : seule l’opération demandée est visible',async({page})=>{
      await mount(page,[],{focus:'collect'});
      await expect(page.locator('#relay-execution-collect')).toBeVisible();
      for(const key of ['shipments','cash','receive']) await expect(page.locator('#relay-execution-'+key)).toBeHidden();
      await expect(page.locator('[data-relay-execution-jump="collect"]')).toHaveAttribute('aria-current','true');
      await expect(page.locator('[data-pickup-code-confirm]')).toBeVisible();
    });

    test('comptoir autonome : aucune tâche arrivage ni cash, une remise via writer canonique',async({page})=>{
      const posts=[];
      await mount(page,posts,{counter:true});
      const ws=page.locator('[data-relay-counter="true"]');
      await expect(ws).toBeVisible();
      await expect(ws.locator('.kmc-relay-main-nav')).toHaveCount(1);
      await expect(ws.locator('.kmc-relay-main-nav a')).toHaveCount(4);
      await expect(ws.locator('.kmc-workspace-nav')).toHaveCount(0);
      await expect(ws.locator('.kmc-relay-main-nav a[aria-current="page"]')).toHaveText('Remises');
      await expect(ws.locator('.kmc-relay-execution-jumpbar')).toHaveCount(0);
      await expect(ws.locator('#relay-execution-shipments')).toHaveCount(0);
      await expect(ws.locator('#relay-execution-receive')).toHaveCount(0);
      await expect(ws.locator('#relay-execution-cash')).toHaveCount(0);
      await expect(ws.locator('#relay-execution-collect')).toBeVisible();
      await ws.locator('[data-pickup-code-input]').fill('ABCDEFGH');
       await ws.locator('[data-pickup-code-confirm]').click();
      await expect.poll(()=>posts.length).toBe(1);
      expect(posts[0].path).toBe('/api/scans/collect');
      await expect(ws.locator('.kmc-relay-main-nav a',{hasText:'Flux Relais'})).toHaveAttribute('href','/admin/relais-live?market=KM');
    });

    test('mode dégradé : sans code client complet, aucune remise n est soumise', async ({page})=>{
      const posts=[];
      await mount(page,posts,{focus:'collect'});
      await page.locator('[data-pickup-code-input]').fill('ABC');
      await page.locator('[data-pickup-code-confirm]').click();
      await expect(page.locator('[data-workspace-feedback]')).toContainText('Code complet de 8 caractères requis');
      expect(posts).toHaveLength(0);
    });

    test('actions Relais uniquement : aucune action Hub', async ({ page }) => {
      await mount(page);
      await expect(page.locator('[data-workspace-action="confirm-cash"]')).toHaveCount(1);
      // Un seul geste receive : celui du colis local ; aucun sur le colis import PCL-KM-2.
      await expect(page.locator('[data-workspace-action="receive"]')).toHaveCount(1);
      await expect(page.locator('tr', { hasText: 'PCL-KM-4' }).locator('[data-workspace-action="receive"]')).toHaveCount(1);
      await expect(page.locator('tr', { hasText: 'PCL-KM-2' }).locator('[data-workspace-action="receive"]')).toHaveCount(0);
      await expect(page.locator('[data-pickup-code-confirm]')).toHaveCount(1);
      await expect(page.locator('[data-workspace-action="mark-ordered"], [data-workspace-action="ship"], [data-workspace-action="run-distribution"]')).toHaveCount(0);
    });

    test("encaisser, réceptionner le colis local, remettre (colis import : attestation d'expédition) : une mutation par clic sur les routes du marché", async ({ page }) => {
      const posts = [];
      await mount(page, posts);
      await page.locator('[data-relay-execution-jump="cash"]').click();
      await page.locator('[data-workspace-action="confirm-cash"]').click();
      await expect.poll(() => posts.length).toBe(1);
      // Le POST est observé avant le retour serveur. Attendre la relecture
      // évite d'interagir avec le panneau qui va être reconstruit.
      await expect(page.locator('[data-workspace-feedback]')).toContainText('K-CASH-1 · action appliquée.');
      await page.locator('[data-relay-execution-jump="receive"]').click();
      await page.locator('[data-workspace-action="receive"]').click();
      await expect.poll(() => posts.length).toBe(2);
      await expect(page.locator('[data-workspace-feedback]')).toContainText('PCL-KM-4 · action appliquée.');
      await page.locator('[data-relay-execution-jump="collect"]').click();
      await page.locator('[data-pickup-code-input]').fill('ABCDEFGH');
       await page.locator('[data-pickup-code-confirm]').click();
      await expect.poll(() => posts.length).toBe(3);
      expect(posts.map((p) => p.path)).toEqual([
        `${API}/orders/K-CASH-1/confirm-cash`,
        `${API}/parcels/PCL-KM-4/receive`,
        `/api/scans/collect`,
      ]);
    });

    test('contenu réellement expédié : expédition → COMBOX → commande → article ; le reçu n\'est jamais prérempli et l\'attestation part du relais', async ({ page }) => {
      const posts = [];
      await mount(page, posts);
      const shipment = page.locator('[data-relay-shipment="SHIP-KM-1"]');
      await expect(shipment).toContainText('COMBOX BOX-KM-1');
      await expect(shipment).toContainText('Commande K-ORDER-1');
      const coque = shipment.locator(`[data-relay-item="${ITEM_A}"]`);
      await expect(shipment.locator('thead th')).toHaveText(['Article','Expédié','Manquant','Reçu']);
      await expect(coque.locator('td').nth(1)).toHaveText('3');   // expédié
      await expect(coque.locator('td').nth(2)).toHaveText('1');   // manquant / reliquat
      await expect(coque.locator('[data-relay-received]')).toHaveText('0 / 3 scanné(s)');
      await expect(shipment.locator(`[data-relay-item="${ITEM_B}"]`)).toContainText('2'); // déjà attesté
      await expect(shipment.locator(`[data-relay-item="${ITEM_B}"] input`)).toHaveCount(0);
      const scan = shipment.locator('input[data-relay-scan]');
      // Étiquette inconnue / hors expédition : refus rouge, aucune quantité ne bouge.
      await scan.fill('KQ1_UNKNOWN'); await scan.press('Enter');
      await expect(page.locator('[data-workspace-feedback]')).toContainText('Étiquette inconnue');
      await scan.fill('KQ1_X1'); await scan.press('Enter');
      await expect(page.locator('[data-workspace-feedback]')).toContainText('n’appartient pas à cette expédition');
      await expect(coque.locator('[data-relay-received]')).toHaveText('0 / 3 scanné(s)');
      await scan.fill('KQ1_A1'); await scan.press('Enter');
      await scan.fill('KQ1_A2'); await scan.press('Enter');
      await scan.fill('KQ1_A2'); await scan.press('Enter');
      await expect(page.locator('[data-workspace-feedback]')).toContainText('déjà scannée');
      await expect(coque.locator('[data-relay-received]')).toHaveText('2 / 3 scanné(s)');
      await page.locator('[data-relay-proof]').fill('BORD-1');
      // Écart (2 scannés sur 3) : jamais implicite, geste dédié « Clôturer la réception de cette KOMBOX avec écart ».
      await page.locator('[data-workspace-action="relay-shipment-close-gap"]').click();
      await expect.poll(() => posts.length).toBe(1);
      expect(posts[0].path).toBe(`${API}/relay-shipments/SHIP-KM-1/receive`);
      expect(posts[0].body).toEqual({ proof_ref: 'BORD-1', scanned_labels: ['KQ1_A1', 'KQ1_A2'], close_with_gap: true });
      await expect(page.locator('[data-workspace-feedback]')).toContainText('écart enregistré en incident');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(1);
    });

    test('Cash & dépôts est hébergé dans Relais live (module canonique, même route marché)', async ({ page }) => {
      await mount(page);
      await page.locator('[data-workspace-view="cash"]').click();
      await expect(page.locator('[data-relay-cash-host]').getByText('Cash & dépôts').first()).toBeVisible();
    });

    test('double clic : une seule mutation', async ({ page }) => {
      const posts = [];
      await mount(page, posts);
      await page.locator('[data-relay-execution-jump="collect"]').click();
      await page.locator('[data-pickup-code-input]').fill('ABCDEFGH');
       await page.locator('[data-pickup-code-confirm]').dblclick();
      await page.waitForTimeout(400);
      expect(posts.filter((p) => p.path === '/api/scans/collect')).toHaveLength(1);
       expect(posts.find(p => p.path === '/api/scans/collect').body).toEqual({ pickup_code: 'ABCDEFGH' });
    });
  });
}

test('Relais guidé : la seule file active explique le prochain geste sans POST implicite',async({page})=>{
  const posts=[];
  await mount(page,posts);
  const guide=page.locator('[data-relay-next]');
  await expect(guide).toContainText('À faire maintenant · Réception & tri');
  await expect(guide).toContainText('1 dossier(s)');
  for(const [key,title,count] of [
    ['cash','Encaisser','1'],['receive','Réception locale','2'],['collect','À remettre','1']
  ]){
    await page.locator('[data-relay-execution-jump="'+key+'"]').click();
    await expect(page.locator('[data-relay-active-operation="'+key+'"]')).toHaveCount(1);
    await expect(guide).toContainText('À faire maintenant · '+title);
    await expect(guide).toContainText(count+' dossier(s)');
  }
  expect(posts).toEqual([]);
});

test('V42 : deux KOMBOX même ligne, compteur par placement et doublon QR/alias refusé',async({page})=>{
  const posts=[],shipments=JSON.parse(JSON.stringify(RELAY_SHIPMENTS));
  const shipment=shipments.shipments[0];
  shipment.boxes[0].orders[0].items[0].expected=2;
  shipment.boxes.push({unit_id:'box-2',reference:'BOX-KM-2',state:'DISPATCHED',orders:[{order_id:'o1',reference:'K-ORDER-1',items:[{...shipment.boxes[0].orders[0].items[0],expected:1}]}]});
  await mount(page,posts,{shipments});
  const first=page.locator('[data-relay-box="BOX-KM-1"] [data-relay-received]');
  const second=page.locator('[data-relay-box="BOX-KM-2"] [data-relay-received]');
  const scan=page.locator('[data-relay-scan]');
  await scan.fill('KQ1_B1');await scan.press('Enter');
  await expect(second).toHaveText('1 / 1 scanné(s)');
  await expect(first).toHaveText('0 / 2 scanné(s)');
  await scan.fill('ALIAS_B1');await scan.press('Enter');
  await expect(page.locator('[data-workspace-feedback]')).toContainText('déjà scannée');
  await expect(first).toHaveText('0 / 2 scanné(s)');
  expect(posts).toEqual([]);
});

test('V42 agent relais : scan boîte obligatoire, changement protégé et article hors boîte refusé',async({page})=>{
  const posts=[],shipments=JSON.parse(JSON.stringify(RELAY_SHIPMENTS));
  const shipment=shipments.shipments[0];
  shipment.boxes.push({unit_id:'box-2',reference:'BOX-KM-2',state:'DISPATCHED',orders:[{order_id:'o1',reference:'K-ORDER-1',items:[{...shipment.boxes[0].orders[0].items[0],expected:1}]}]});
  await mount(page,posts,{shipments,agent:true});
  const box=page.locator('[data-relay-box-scan]'),article=page.locator('[data-relay-scan]');
  await expect(article).toBeHidden();
  await box.fill('BOX-KM-2');await box.press('Enter');
  await expect(page.locator('[data-relay-active-box]')).toHaveText('Contrôle physique · BOX-KM-2');
  await expect(article).toBeFocused();
  await article.fill('KQ1_A1');await article.press('Enter');
  await expect(page.locator('[data-workspace-feedback]')).toContainText('n’appartient pas');
  await article.fill('KQ1_B1');await article.press('Enter');
  await expect(page.locator('[data-relay-box="BOX-KM-2"] [data-relay-received]')).toHaveText('1 / 1 scanné(s)');
  await box.fill('BOX-KM-1');await box.press('Enter');
  await expect(page.locator('[data-workspace-feedback]')).toContainText('Terminez ou annulez');
  await expect(page.locator('[data-relay-active-box]')).toHaveText('Contrôle physique · BOX-KM-2');
  await page.getByRole('button',{name:'Annuler le contrôle en cours'}).click();
  await expect(article).toBeHidden();
  expect(posts).toEqual([]);
});

test('V42 perte totale : exception explicite accessible sans simuler une KOMBOX arrivée',async({page})=>{
  const posts=[],shipments=JSON.parse(JSON.stringify(RELAY_SHIPMENTS));
  for(const order of shipments.shipments[0].boxes[0].orders)for(const item of order.items){item.received=null;item.received_gap=null;}
  await mount(page,posts,{agent:true,shipments});
  await expect(page.locator('[data-relay-scan]')).toBeHidden();
  const loss=page.locator('[data-relay-loss-details]');
  await loss.locator('summary').click();
  await loss.getByLabel('Preuve de non-réception').fill('BORD-PERTE-1');
  await loss.getByRole('button',{name:'Déclarer non reçu'}).click();
  await expect(page.locator('[data-workspace-feedback]')).toContainText('confirmation de toute l’expédition');
  expect(posts).toEqual([]);
  await loss.locator('[data-relay-confirm-whole]').check();
  await loss.getByRole('button',{name:'Déclarer non reçu'}).click();
  await expect.poll(()=>posts.length).toBe(1);
  expect(posts[0].body).toEqual({proof_ref:'BORD-PERTE-1',scanned_labels:[],declare_unreceived:true,confirm_whole_shipment:true});
});
