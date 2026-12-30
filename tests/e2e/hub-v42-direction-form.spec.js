/**
 * @e2e hub-v42-direction-form.spec.js
 * @feature dashboard + logistics
 * @brief Forme V42 de la vue Direction Hub : 6 colonnes, sous-titres de rôle, cartes Achats, Atelier multi-KOMBOX, aucune pastille de santé.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');

const CANONICAL = path.join(__dirname, '..', '..', 'public', 'dashboards', 'canonical');
const ORIGIN = 'http://komerce.test';
const SHOTS = path.join(__dirname, '..', '..', 'docs', 'recette', 'responsable-hub-v35', 'fidelite-v42');
const po = (id, reference, market, supplier, extra = {}) => ({
  id, reference, market, supplier, order_references: [], order_count: 1, order_lines: [],
  ordered: 3, expected: 3, received: 0, missing: 3, anomalies: 0, purchase_stage: 'draft', purchase_step: 'draft',
  trigger_mode: 'manual', amount: { value: 28, currency: 'EUR' }, exceptions: [], receipt_evidence: [], cancelled: false, reception_complete: false, ...extra,
});
const BOARD = {
  scope: 'HUB_GLOBAL', markets: ['KM', 'CM', 'CG'], orders: [],
  purchase_orders: [
    po('p1', 'PO-0143', 'CM', 'Atlas Distribution', { purchase_step: 'draft' }),
    po('p2', 'PO-027B', 'CG', 'Atlas Distribution', { purchase_step: 'sent', purchase_stage: 'sent', trigger_mode: 'manual' }),
    po('p3', 'PO-0150', 'CM', 'AliExpress', { purchase_step: 'draft', trigger_mode: 'auto', amount: { value: 42, currency: 'EUR' } }),
    po('p4', 'PO-0151', 'CM', 'Atlas Distribution', { purchase_step: 'draft', anomalies: 1, amount: null }),
    po('p5', 'PO-0142', 'KM', 'Atlas Distribution', { purchase_step: 'received', received: 1, receipt_evidence: [{ reference: 'REC-1', received_at: '2026-11-29T23:42:00Z' }] }),
    po('p6', 'PO-0160', 'CG', 'Nova Trading', { purchase_step: 'received', received: 1, receipt_evidence: [{ reference: 'LIV-NOV-2408', received_at: '2026-11-29T10:00:00Z' }] }),
    po('p7', 'PO-0161', 'CM', 'Nova Trading', { purchase_step: 'received', received: 1, receipt_evidence: [{ reference: 'LIV-NOV-2408', received_at: '2026-11-29T10:00:00Z' }] }),
  ],
  customer_orders_pending: [
    { market: 'KM', order_ref: 'K8V4N21', articles: 3 }, { market: 'CM', order_ref: 'K7P3R18', articles: 2 },
    { market: 'CG', order_ref: 'K9Q2S54', articles: 3 }, { market: 'CM', order_ref: 'K3A4D89', articles: 1 },
  ],
  relay_reception: [{ market: 'KM', relay_code: 'AJ01', shipment_ref: 'EXP-KM-12', boxes_waiting: 2, boxes_received: 1 }],
  logistics_work: [
    { market: 'CM', relay: 'r1', relay_code: 'YA01', rail: 'AIR_EXPRESS', group_key: 'g1', to_pack: 2, boxes_in_progress: 0, boxes_to_dispatch: 0, boxes_to_attach: 0, boxes_to_handover: 0 },
    { market: 'KM', relay: 'r2', relay_code: 'AJ01', rail: 'SEA_STANDARD', group_key: 'g2', to_pack: 5, boxes_in_progress: 3, boxes_to_dispatch: 0, boxes_to_attach: 0, boxes_to_handover: 0 },
  ],
};

test.use({ viewport: { width: 1440, height: 900 } });

async function mount(page, role = 'admin') {
  await page.route(ORIGIN + '/**', async route => {
    const req = route.request(), url = new URL(req.url());
    if (req.method() !== 'GET') return route.fulfill({ status: 405, body: 'readonly' });
    if (url.pathname === '/admin/hub') return route.fulfill({ contentType: 'text/html', path: path.join(CANONICAL, 'index.html') });
    if (url.pathname.startsWith('/dashboards/canonical/')) {
      const file = path.join(CANONICAL, url.pathname.replace('/dashboards/canonical/', ''));
      return fs.existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: '' });
    }
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { role, id: 'f761a3ed-0000-4000-8000-000000000001' } });
    if (url.pathname === '/api/hub/board') return route.fulfill({ json: BOARD });
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto(ORIGIN + '/admin/hub');
  await expect(page.locator('[data-hub-po-v8]')).toBeVisible();
  await expect(page.locator('[data-hub-v8-lane]')).toHaveCount(6);
}

test('Direction Hub : forme V42 (6 colonnes, sous-titres, Achats, Atelier multi-KOMBOX, sans pastille)', async ({ page }) => {
  await mount(page);
  await expect(page.getByRole('heading', { name: 'Direction Hub · Tous les marchés' })).toBeVisible();
  await expect(page.locator('[data-hub-v8-manage]')).toHaveText('Gestion');
  await expect(page.locator('.kmc-hub-po-v8-tabs button')).toHaveText(['Opérations']);
  await expect(page.getByRole('button', { name: 'Exceptions (1)' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Historique PO' })).toBeVisible();
  const titles = ['Commandes clients', 'Achats', 'Réception Hub', 'Emballage', 'Expédition', 'Réception Relais'];
  const lanes = page.locator('[data-hub-v8-lane]');
  for (const [i, title] of titles.entries()) await expect(lanes.nth(i).locator('h3 > span').first()).toHaveText(title);
  await expect(page.locator('[data-hub-lane-role]')).toHaveText([
    'Responsable Hub · Actions', 'Agents Hub · Consultation', 'Agents Hub · Consultation', 'Agents Hub · Consultation', 'Agents Relais · Consultation']);
  // Commandes clients et Réception Relais : pas de source, jamais de chiffre inventé.
  await expect(page.locator('[data-hub-customer-order="K8V4N21"]')).toContainText('3 article(s) à rattacher');
  await expect(page.locator('[data-hub-lane="relay_receipt"] [data-hub-relay-shipment="EXP-KM-12"]')).toContainText('2 KOMBOX à réceptionner · 1 reçues');
  await expect(page.locator('[data-hub-lane="relay_receipt"] a')).toHaveCount(0);
  await expect(page.getByText('Ouvrir Relais live')).toHaveCount(0);
  await expect(page.locator('[data-hub-not-projected]')).toHaveCount(0);
  // Achats : référence, état, fournisseur, montant · mode.
  const achat = page.locator('[data-hub-lane="purchasing"] [data-hub-po-v8-card="p3"]');
  await expect(achat).toContainText('CM-PO-0150');
  await expect(achat).toContainText('PO à transmettre');
  await expect(achat).toContainText('AliExpress');
  await expect(achat).toContainText(/42,00\s€ · Auto/);
  await expect(page.locator('[data-hub-po-v8-card="p1"]')).toContainText(/28,00\s€ · Manuel/);
  await expect(page.locator('[data-hub-po-v8-card="p4"]')).toContainText('Montant non disponible · Manuel');
  // Ton par bordure gauche, sans pastille de santé ni libellés retirés.
  await expect(page.locator('[data-hub-po-v8-card="p4"]')).toHaveAttribute('data-hub-tone', 'attention');
  await expect(page.locator('[data-hub-po-v8-card="p3"]')).toHaveAttribute('data-hub-tone', 'normal');
  await expect(page.locator('.kmc-hub-po-health')).toHaveCount(0);
  await expect(page.locator('[data-hub-po-v8]')).not.toContainText('Délai non qualifié');
  await expect(page.locator('[data-hub-po-v8]')).not.toContainText('Souci à traiter');
  // Réception Hub : arrivage groupé.
  await expect(page.locator('[data-hub-arrival-group="LIV-NOV-2408"]')).toContainText('2 PO / Congo · Cameroun');
  await expect(page.locator('[data-hub-arrival-group="LIV-NOV-2408"]')).toContainText('Livraison groupée');
  // Emballage : Atelier multi-KOMBOX puis une carte par marché · relais · rail.
  const packing = page.locator('[data-hub-lane="packing"]');
  await expect(packing.locator('[data-hub-multi-kombox]')).toContainText('Atelier multi-KOMBOX');
  await expect(packing.locator('[data-hub-multi-kombox]')).toContainText('3 ouvertes · 7 articles à placer');
  await expect(packing).toContainText('Cameroun · YA01 · A – Aérien express');
  await expect(packing).toContainText('Comores · AJ01 · M – Maritime');
  await expect(page.locator('[data-hub-lane="shipping"]')).toContainText('Aucun dossier actif');
  // Le compteur de chaque colonne égale le nombre de cartes affichées ; colonnes d'au moins 210 px, défilement horizontal.
  // Plein poste par défaut : les 6 colonnes tiennent à 1440 px, la navigation reste récupérable.
  await expect(page.locator('[data-hub-focus-toggle]')).toContainText('Réafficher la navigation');
  const edge = await page.locator('[data-hub-lane="relay_receipt"]').boundingBox();
  expect(edge.x + edge.width).toBeLessThanOrEqual(1440);
  expect(await page.locator('.kmc-hub-po-v8-board').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const expectedCounts = { orders: 4, purchasing: 4, hub_receipt: 2, packing: 3, shipping: 0, relay_receipt: 1 };
  for (const [key, n] of Object.entries(expectedCounts)) {
    const lane = page.locator(`[data-hub-lane="${key}"]`);
    await expect(lane.locator('.kmc-hub-po-v8-count')).toHaveText(String(n));
    await expect(lane.locator('.kmc-hub-po-v8-card')).toHaveCount(n);
    expect((await lane.boundingBox()).width).toBeGreaterThanOrEqual(205);
  }
  expect(await page.locator('.kmc-hub-po-v8-board').evaluate(el => getComputedStyle(el).overflowX)).toBe('auto');
  await expect(page.locator('.kmc-hub-po-v8-footnote')).toContainText('Les PO avancent indépendamment');
  // Pas de second chrome : ni ancien en-tête, ni bouton Agrandir.
  await expect(page.getByText('Agrandir le Kanban')).toHaveCount(0);
  if (process.env.HUB_V42_SHOTS) {
    fs.mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS, 'direction-app.png') });
  }
});

test('Direction Hub : lecture seule, aucune requête d’écriture au chargement', async ({ page }) => {
  const writes = [];
  page.on('request', r => { if (new URL(r.url()).hostname === 'komerce.test' && r.method() !== 'GET') writes.push(r.method() + ' ' + r.url()); });
  await mount(page);
  expect(writes).toEqual([]);
});

test('Agent Hub : sous-titres côté agent, Scanner téléphone sans doublon, Atelier multi-KOMBOX ouvrable', async ({ page }) => {
  const writes = [];
  page.on('request', r => { if (new URL(r.url()).hostname === 'komerce.test' && r.method() !== 'GET') writes.push(r.method()); });
  await mount(page, 'agent_hub');
  await expect(page.getByRole('heading', { name: 'Hub · Tous les marchés', exact: true })).toBeVisible();
  await expect(page.locator('[data-hub-v8-manage]')).toHaveCount(0);
  await expect(page.getByText('Agrandir le Kanban')).toHaveCount(0);
  await expect(page.locator('[data-hub-lane-role]')).toHaveText([
    'Responsable Hub · Consultation', 'Agents Hub · Actions', 'Agents Hub · Actions', 'Agents Hub · Actions', 'Agents Relais · Consultation']);
  const scanner = page.locator('[data-hub-scanner]');
  await expect(scanner).toContainText('Scanner téléphone');
  await expect(scanner).toContainText('Scanner désactivé — aucun scan reçu.');
  await expect(scanner).toContainText('0 scan(s) accepté(s)');
  await expect(page.locator('[data-hub-scanner-dock]')).toBeHidden();
  // Le panneau est au-dessus des filtres.
  const [scanBox, filterBox] = [await scanner.boundingBox(), await page.locator('.kmc-hub-po-v8-toolbar').boundingBox()];
  expect(scanBox.y).toBeLessThan(filterBox.y);
  if (process.env.HUB_V42_SHOTS) await page.screenshot({ path: path.join(SHOTS, 'agent-app.png') });
  // Le scanner intégré reste accessible, sans commande flottante redondante.
  await scanner.locator('[data-hub-scanner-toggle]:visible').click();
  await expect(page.locator('[data-hub-scanner-dock]')).toBeHidden();
  await expect(scanner).toContainText('Prêt à recevoir un scan');
  await scanner.getByPlaceholder('Scanner un QR…').fill('INCONNU-1');
  await scanner.getByPlaceholder('Scanner un QR…').press('Enter');
  await expect(scanner).toContainText('Aucune PO ne correspond à INCONNU-1.');
  await expect(scanner).toContainText('0 scan(s) accepté(s)');
  // L'Atelier multi-KOMBOX s'ouvre depuis sa carte : un onglet par marché concerné.
  await page.locator('[data-hub-multi-kombox]').click();
  await expect(page.locator('.kmc-hub-po-v8-tabs')).toContainText('COMBOX · Cameroun');
  await expect(page.locator('.kmc-hub-po-v8-tabs')).toContainText('COMBOX · Comores');
  await expect(scanner).toBeHidden();
  await expect(page.locator('[data-hub-scanner-dock]')).toBeVisible();
  await expect(page.locator('[data-hub-scanner-dock]')).toHaveCSS('position', 'static');
  expect(writes).toEqual([]);
});

async function mountTransit(page, shipments, writes) {
  await page.route(ORIGIN + '/**', async route => {
    const req = route.request(), url = new URL(req.url());
    if (req.method() !== 'GET') { writes.push(req.method() + ' ' + url.pathname); return route.fulfill({ status: 405, body: 'readonly' }); }
    if (url.pathname === '/admin/workspaces/shipping-customs') return route.fulfill({ contentType: 'text/html', path: path.join(CANONICAL, 'index.html') });
    if (url.pathname.startsWith('/dashboards/canonical/')) {
      const file = path.join(CANONICAL, url.pathname.replace('/dashboards/canonical/', ''));
      return fs.existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: '' });
    }
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { role: 'agent_transitaire', id: 'f761a3ed-0000-4000-8000-000000000009', full_name: 'Atlas Transit' } });
    if (url.pathname.endsWith('/shipping-customs/market/KM/international')) return route.fulfill({ json: { shipments } });
    if (url.pathname.endsWith('/shipping-customs/market/KM/international/EXP-KM-12')) return route.fulfill({ json: {
      shipment: shipments.find(x=>x.reference==='EXP-KM-12'),
      hub_units:[{unit_id:'box-a',reference:'BOX-A',gross_weight_kg:1.25,contents:[{quantity:2}]},{unit_id:'box-b',reference:'BOX-B',gross_weight_kg:2.5,contents:[{quantity:1}]}],
      box_journey:{boxes:[{unit_id:'box-a',proofs:[{event_type:'CARRIER_ACCEPTED',occurred_at:'2026-11-30'}]},{unit_id:'box-b',proofs:[]}]},
      events:[],charges:[],
    } });
    if (url.pathname.endsWith('/shipping-customs/market/KM')) return route.fulfill({ json: { scope: { code: 'KM', name: 'Comores' }, summary: {}, queues: {} } });
    if (url.pathname === '/api/admin/dashboard/context') return route.fulfill({ json: { actor: { id: 'f761a3ed-0000-4000-8000-000000000009', role: 'agent_transitaire' }, access: { mode: 'global', allowedMarkets: ['KM'], defaultMarket: 'KM', capabilities: [] } } });
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto(ORIGIN + '/admin/workspaces/shipping-customs?market=KM');
  await expect(page.locator('[data-transit-v42]')).toBeVisible();
}

const SHIPMENT = { reference: 'EXP-KM-12', stage: 'hub_ready', forwarder_name: 'Atlas Transit', hub_unit_count: 2 };

test('Transitaire V42 : vue partenaire, plein poste, en-tête compact, une seule liste des expéditions confiées, lecture seule', async ({ page }) => {
  const writes = [];
  await mountTransit(page, [SHIPMENT], writes);
  await expect(page.locator('[data-transit-v42] h1')).toHaveText('Atlas Transit');
  await expect(page.locator('[data-transit-v42]')).toContainText('Partenaire externe');
  await expect(page.locator('[data-hub-scanner]')).toContainText('Scanner téléphone');
  await expect(page.locator('[data-hub-scanner-dock]')).toBeHidden();
  await expect(page.locator('[data-hub-focus-toggle]')).toContainText('Réafficher la navigation');
  await expect(page.locator('body')).toHaveClass(/kmc-hub-agent-focus/);
  await expect(page.locator('.kmc-hub-phase-header.is-compact [data-hub-phase]')).toHaveCount(6);
  await expect(page.locator('[data-transit-v42-card]')).toContainText('Uniquement les expéditions confiées à ce partenaire.');
  await expect(page.locator('[data-transit-shipment="EXP-KM-12"]')).toContainText('2 KOMBOX');
  await expect(page.locator('[data-transit-v42-card]')).not.toContainText('Aucune expédition confiée.');
  // Une seule liste : la chaîne réelle ne répète pas le tableau des mêmes expéditions.
  await expect(page.locator('.kmc-journey-table-wrap')).toHaveCount(0);
  await expect(page.locator('[data-international-journey]')).toBeVisible();
  if (process.env.HUB_V42_SHOTS) await page.screenshot({ path: path.join(SHOTS, 'transitaire-app.png') });
  await page.locator('[data-hub-focus-toggle]').click();
  await expect(page.locator('body')).not.toHaveClass(/kmc-hub-agent-focus/);
  expect(writes).toEqual([]);
});

test('Transitaire V42 : aucune expédition confiée', async ({ page }) => {
  await mountTransit(page, [], []);
  await expect(page.locator('[data-transit-v42-card]')).toContainText('Aucune expédition confiée.');
  await expect(page.locator('[data-transit-shipment]')).toHaveCount(0);
});


test('V42 Gestion : rubriques du mock, données canoniques et aucune mutation', async ({page})=>{
  await mount(page,'admin');
  await page.route(ORIGIN+'/api/hub/administration',route=>route.fulfill({json:{
    scope:'HUB_ADMINISTRATION_GLOBAL',markets:['KM','CM','CG'],
    purchase_orders:[{id:'p1',market:'CM',payment_evidence:'Débit constaté',
      payment_decision:{amount:28,currency:'EUR',decided_by_name:'Responsable Hub',decided_at:'2026-11-29T10:00:00Z',proof_ref:'REG-0143'}}],
  }}));
  const economicReads=[], writes=[];
  page.on('request',req=>{if(!['GET','HEAD','OPTIONS'].includes(req.method()))writes.push(req.url());});
  await page.route(ORIGIN+'/api/admin/workspaces/pricing/cost-centers?**',route=>{
    const periodStart=new URL(route.request().url()).searchParams.get('periodStart');
    economicReads.push(periodStart);
    return route.fulfill({json:{scope:'GROUP',marketCode:null,periodStart,centers:[],families:[],posts:[],hubActivity:{
      budgetSummary:{totalEur:120},commitmentSummary:{totalEur:30},structureEvidence:{amountEur:45},recordedBalance:{recordedAvailableEur:45},posts:[{label:'Poste Hub de test',centerCode:'LOG',structureEvidence:{amountEur:45}}]
    }}});
  });
  await page.locator('[data-hub-v8-manage]').click();
  const management=page.locator('[data-hub-v42-management]');
  await expect(management).toBeVisible();
  await expect(management.getByRole('navigation',{name:'Rubriques de gestion'}).getByRole('button')).toHaveText(['Activité','Achats & fournisseurs','Finance & coûts','Administration']);
  await expect(management.locator('[data-hub-management-section="activity"]')).toBeVisible();
  await expect(management.locator('[data-hub-management-section="operational-history"]')).toBeVisible();
  await page.screenshot({path:'test-results/hub-v42-gestion-activity.png'});
  await management.getByRole('combobox',{name:'Marché de gestion'}).selectOption('CM');
  await management.getByRole('button',{name:'Achats & fournisseurs'}).click();
  const register=management.locator('[data-hub-management-section="purchase-register"]');
  await expect(register).toContainText('PO-0143');
  await expect(register).not.toContainText('PO-027B');
  await page.screenshot({path:'test-results/hub-v42-gestion-purchases.png'});
  await management.getByRole('button',{name:'Finance & coûts'}).click();
  await expect(management.locator('[data-hub-management-section="supplier-payment"]')).toContainText('Débit constaté');
  const economics=management.locator('[data-hub-v42-economy]');
  await expect(economics.getByRole('heading',{name:'Activité du Hub',exact:true})).toBeVisible();
  await expect(economics.locator('.kmc-v13-hub-activity')).toContainText('Poste Hub de test');
  await expect(economics.locator('.kmc-v13-hub-activity')).toContainText('Budget enregistré');
  await expect(economics.getByRole('heading',{name:'Refacturation marchés',exact:true})).toBeVisible();
  await expect(economics.getByRole('combobox',{name:'Marché de refacturation'})).toBeVisible();
  expect(economicReads).toHaveLength(1);
  expect(economicReads[0]).toMatch(/^\d{4}-\d{2}-01$/);
  expect(writes).toEqual([]);
  await page.screenshot({path:'test-results/hub-v42-gestion-finance.png'});
  await management.getByRole('button',{name:'Administration'}).click();
  await expect(management.locator('[data-hub-management-section="settings"]')).toBeVisible();
  await expect(management.locator('[data-hub-management-section="decision-journal"]')).toContainText('REG-0143');
  await page.screenshot({path:'test-results/hub-v42-gestion-settings.png'});
});


test('Transitaire V42 : scan de la référence confiée ouvre le manifeste, sans POST',async({page})=>{
  const writes=[];
  await mountTransit(page,[{...SHIPMENT,stage:'handed_over',hub_draft:true}],writes);
  const scanner=page.locator('[data-hub-scanner]');
  await scanner.getByRole('button',{name:'Activer le scanner'}).click();
  const input=scanner.getByLabel('Réception des scans du téléphone');
  await input.fill('EXP-INCONNUE');
  await input.press('Enter');
  await expect(scanner.locator('[data-hub-scanner-status]')).toContainText('Aucune expédition confiée');
  await input.fill('EXP-KM-12');
  await input.press('Enter');
  const manifest=page.locator('[data-carrier-v42-manifest]');
  await expect(manifest).toBeVisible();
  await expect(manifest.locator('[data-carrier-v42-box="BOX-A"]')).toContainText('Prise en charge attestée');
  await expect(manifest.locator('[data-carrier-v42-box="BOX-B"]')).toContainText('Aucune prise en charge attestée');
  await expect(manifest.locator('[data-carrier-box-weight]').first()).toHaveText('Poids : 1,25 kg');
  await expect(manifest).toContainText('3,75 kg');
  await expect(manifest.locator('[data-carrier-manifest-progress]')).toHaveAttribute('value','1');
  await expect(page.locator('[data-transit-shipment="EXP-KM-12"] button')).toHaveAttribute('aria-pressed','true');
  expect(writes).toEqual([]);
});
