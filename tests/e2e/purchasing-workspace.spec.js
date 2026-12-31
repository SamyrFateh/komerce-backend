/**
 * @e2e   purchasing-workspace.spec.js
 * @feature dashboard (espace « Achats fournisseurs »), purchasing (routes PR 4/5 consommées)
 * @brief Parcours navigateur de l'espace /admin/workspaces/purchasing : liste groupée (fournisseur + Hub,
 *        marché visible par ligne), sélection, préparation (un double clic ne crée qu'une commande),
 *        détail brouillon (détacher), soumission, confirmation partielle (reliquat), refus de
 *        soumission, projection de l’exécution fournisseur persistée, absence de débordement mobile et desktop.
 *        API simulée avec état : aucun serveur ni base requis.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');

const CANONICAL = path.join(__dirname, '..', '..', 'public', 'dashboards', 'canonical');
const ORIGIN = 'http://komerce.test';
const PAGE_PATH = '/admin/workspaces/purchasing';
const CSS = ['base', 'canonical-theme-v2', 'canonical-shell-v4', 'canonical-legacy-theme-v1', 'operations-workspace', 'purchasing-workspace', 'komerce-layout-canon-v1'];

const SUPPLIER = { id: '11111111-1111-4111-8111-111111111111', name: 'Allegro Pologne' };
const HUB = 'HUB-001';
const PRODUCT = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const NEW_SUPPLIER_ID = '22222222-2222-4222-8222-222222222222';
const KM = { market_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', market_code: 'KM', market_name: 'Comores' };
const CM = { market_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', market_code: 'CM', market_name: 'Cameroun' };

function makeLine(n, market, qty, extra = {}) {
  return {
    line_id: `00000000-0000-4000-8000-00000000000${n}`,
    purchase_order_id: null,
    order_id: `order-${n}`,
    order_reference: `KOM-${1000 + n}`,
    order_item_id: `item-${n}`,
    ...market,
    product_name: `Produit ${n}`,
    product_id: PRODUCT,
    supplier_sku: `SKU-${n}`,
    supplier_unit_ref: n <= 2 ? 'UNIT-A' : 'UNIT-B',
    quantity: qty,
    effective_quantity: qty,
    cancelled: false,
    expected_unit_price: 12.5,
    supplier_currency: 'PLN',
    groupable: true,
    parent_line_id: null,
    confirmed_quantity: null,
    ...extra,
  };
}

function emptyExecution() {
  return { orders: [], order_lines: [], groups: [], group_members: [], payments: [], proofs: [], events: [] };
}

function summarize(lines) {
  const byMarket = new Map();
  lines.filter((l) => !l.cancelled).forEach((l) => {
    const m = byMarket.get(l.market_id) || { market_id: l.market_id, market_code: l.market_code, market_name: l.market_name, lines: 0, quantity: 0 };
    m.lines += 1;
    m.quantity += l.effective_quantity;
    byMarket.set(l.market_id, m);
  });
  const markets = [...byMarket.values()];
  return { markets, multi_market: markets.length > 1 };
}

/** API d'achats simulée avec état ; chaque appel mutant est journalisé dans `calls`. */
function createFakeApi({ submitRefusal = false, triggerMode = 'manual' } = {}) {
  const state = {
    lines: [makeLine(1, KM, 5), makeLine(2, CM, 3), makeLine(3, KM, 4)],
    pos: new Map(),
    executions: new Map(),
    calls: [],
    nextPo: 1,
    nextRemnant: 9,
  };
  const openLines = () => state.lines.filter((l) => !l.purchase_order_id && !l.cancelled);
  const poLines = (poId) => state.lines.filter((l) => l.purchase_order_id === poId);

  async function handle(method, pathname, search, body) {
    const key = `${method} ${pathname}`;
    if (method === 'POST') state.calls.push({ key, body });

    if (key === 'GET /api/purchasing/suppliers') {
      return { status: 200, json: [
        { ...SUPPLIER, platform: 'allegro', matching_product_supplier_id: '33333333-3333-4333-8333-333333333333' },
      ] };
    }
    if (key === 'POST /api/purchasing/suppliers') {
      return { status: 201, json: { id: NEW_SUPPLIER_ID, name: body.name, platform: 'local', owner_scope: 'hub' } };
    }
    if (/^POST \/api\/purchasing\/suppliers\/[^/]+\/map$/.test(key)) {
      return { status: 201, json: { id: '44444444-4444-4444-8444-444444444444', supplier_id: pathname.split('/')[4] } };
    }
    if (/^POST \/api\/purchasing\/lines\/[^/]+\/change-supplier$/.test(key)) {
      const id = pathname.split('/')[4];
      const old = state.lines.find((l) => l.line_id === id);
      if (old) old.cancelled = true;
      return { status: 201, json: { replaced_line_id: id, line: old } };
    }
    if (key === 'GET /api/purchasing') {
      return { status: 200, json: { purchase_orders: [...state.pos.values()].map((po) => ({ ...po, supplier_name: SUPPLIER.name })), total: state.pos.size } };
    }
    if (key === 'GET /api/purchasing/open-lines') {
      const lines = openLines();
      const groups = lines.length ? [{
        supplier_id: SUPPLIER.id, supplier_name: SUPPLIER.name, procurement_hub_ref: HUB, currencies: ['PLN'],
        lines, by_supplier_unit_ref: [], ...summarize(lines),
      }] : [];
      return { status: 200, json: { filter: { market_id: null }, groups, total_lines: lines.length } };
    }
    if (key === 'POST /api/purchasing/po/prepare') {
      await new Promise((r) => setTimeout(r, 300));
      const id = `cccccccc-cccc-4ccc-8ccc-00000000000${state.nextPo++}`;
      const po = { id, status: 'draft', procurement_hub_ref: body.procurement_hub_ref, supplier_id: body.supplier_id, trigger_mode: triggerMode };
      state.pos.set(id, po);
      state.lines.forEach((l) => { if (body.line_ids.includes(l.line_id)) l.purchase_order_id = id; });
      return { status: 201, json: { purchase_order: po, line_ids: body.line_ids, lines: poLines(id), ...summarize(poLines(id)) } };
    }
    const poMatch = pathname.match(/^\/api\/purchasing\/po\/([^/]+)(?:\/(detach|discard|submit|confirm|cancel-g6-recipe))?$/);
    if (poMatch) {
      const po = state.pos.get(poMatch[1]);
      if (!po) return { status: 404, json: { error: 'PO introuvable', code: 'PURCHASE_ORDER_NOT_FOUND' } };
      const action = poMatch[2];
      if (!action && method === 'GET') return { status: 200, json: { purchase_order: po, lines: poLines(po.id), ...summarize(poLines(po.id)), supplier_execution: state.executions.get(po.id) || emptyExecution(), g6_recipe: po.g6_recipe || {eligible:false} } };
      if (action === 'detach') {
        state.lines.forEach((l) => { if (body.line_ids.includes(l.line_id)) l.purchase_order_id = null; });
        return { status: 200, json: { purchase_order_id: po.id, detached: body.line_ids, remaining_lines: poLines(po.id).length } };
      }
      if (action === 'discard') {
        state.lines.forEach((l) => { if (l.purchase_order_id === po.id) l.purchase_order_id = null; });
        po.status = 'cancelled';
        return { status: 200, json: { purchase_order_id: po.id, status: 'cancelled', detached: [] } };
      }
      if (action === 'cancel-g6-recipe') {
        if (!po.g6_recipe?.eligible) return {status:403,json:{code:'G6_PO_MIXED_SCOPE',error:'PO non G6'}};
        po.status='cancelled';
        state.lines.forEach(l=>{if(l.purchase_order_id===po.id){l.purchase_order_id=null;l.cancelled=true;}});
        return {status:200,json:{purchase_order_id:po.id,status:'cancelled',external_calls:0}};
      }
      if (action === 'submit') {
        if (submitRefusal) {
          return { status: 409, json: { error: 'Soumission refusée', code: 'PURCHASE_ORDER_SUBMIT_REFUSED', verdicts: [{ supplier_unit_ref: 'UNIT-A', reason: 'preflight distant requis' }] } };
        }
        po.status = 'notified';
        return { status: 200, json: { purchase_order: po, lines: poLines(po.id), place_order_invoked: false } };
      }
      if (action === 'confirm') {
        const remnants = [];
        body.lines.forEach((entry) => {
          const line = state.lines.find((l) => l.line_id === entry.purchase_line_id);
          const remaining = line.quantity - entry.confirmed_quantity;
          line.confirmed_quantity = entry.confirmed_quantity;
          line.effective_quantity = entry.confirmed_quantity;
          if (remaining > 0) {
            const remnant = makeLine(state.nextRemnant++, { market_id: line.market_id, market_code: line.market_code, market_name: line.market_name }, remaining, { parent_line_id: line.line_id });
            state.lines.push(remnant);
            remnants.push(remnant);
          }
        });
        po.status = 'confirmed';
        return { status: 200, json: { purchase_order: po, lines: poLines(po.id), remnants, ...summarize(poLines(po.id)) } };
      }
    }
    return { status: 404, json: { error: `Route simulée absente : ${key}`, code: 'NOT_FOUND' } };
  }
  return { state, handle };
}

async function mountWorkspace(page, api, { search = '' } = {}) {
  await page.route(`${ORIGIN}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === PAGE_PATH) {
      const links = CSS.map((n) => `<link rel="stylesheet" href="/dashboards/canonical/css/${n}.css">`).join('');
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${links}</head>
          <body class="kmc-shell-v4"><main id="canonical-admin-root"></main>
          <script src="/dashboards/canonical/js/primitives.js"></script>
          <script src="/dashboards/canonical/js/purchasing-workspace.js"></script></body></html>`,
      });
    }
    if (url.pathname === '/api/purchasing' || url.pathname.startsWith('/api/purchasing/')) {
      const raw = request.postData();
      const result = await api.handle(request.method(), url.pathname, url.search, raw ? JSON.parse(raw) : null);
      return route.fulfill({ status: result.status, contentType: 'application/json', body: JSON.stringify(result.json) });
    }
    if (url.pathname.startsWith('/dashboards/canonical/')) {
      const file = path.join(CANONICAL, url.pathname.replace('/dashboards/canonical/', ''));
      return fs.existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: '' });
    }
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto(`${ORIGIN}${PAGE_PATH}${search}`);
  await page.evaluate(() => {
    window.__mounted = window.KomerceCanonicalPurchasingWorkspace.mount({
      root: document.getElementById('canonical-admin-root'),
      user: { role: 'admin' },
      document,
      fetch: window.fetch.bind(window),
      ui: window.KomerceCanonicalUI,
      confirm: () => true,
      prompt: () => 'Raison de test',
    });
    return window.__mounted;
  });
  if (!search.includes('po=')) await expect(page.locator('[data-purchasing-group]')).toBeVisible();
  else await expect(page.locator('[data-purchasing-po]')).toBeVisible();
}

async function expectNoHorizontalOverflow(page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

const mutatingCalls = (api, suffix) => api.state.calls.filter((c) => c.key === `POST /api/purchasing${suffix}`);

test.describe('Achats fournisseurs — espace canonique', () => {
  test('allocations manuelles : champs lisibles dans un dossier étroit sans écriture', async ({ page }) => {
    const api = createFakeApi();
    const poId = 'cccccccc-cccc-4ccc-8ccc-000000000077';
    api.state.pos.set(poId,{id:poId,status:'notified',procurement_hub_ref:HUB,trigger_mode:'manual'});
    api.state.lines[0].purchase_order_id = poId;
    await mountWorkspace(page,api,{search:'?po='+poId});
    const form = page.locator('form[data-purchasing-confirm]');
    await form.locator('[data-purchase-add-allocation]').click();
    const allocation = form.locator('.kmc-purchase-allocation');
    const vendor = allocation.locator('[data-purchase-execution-seller]');
    await vendor.fill('Vendeur de recette');
    for (const width of [880, 480, 300]) {
      await form.evaluate((node, value) => { node.style.maxWidth = value + 'px'; }, width);
      const geometry = await allocation.evaluate(node => {
        const box = node.getBoundingClientRect();
        const controls = [...node.querySelectorAll('input,select')].map(el => el.getBoundingClientRect());
        return { width: node.clientWidth, scroll: node.scrollWidth,
          inside: controls.every(rect => rect.left >= box.left - 1 && rect.right <= box.right + 1),
          minimumHeight: Math.min(...controls.map(rect => rect.height)) };
      });
      expect(geometry.scroll).toBeLessThanOrEqual(geometry.width + 2);
      expect(geometry.inside).toBe(true);
      expect(geometry.minimumHeight).toBeGreaterThanOrEqual(40);
      await expect(vendor).toHaveValue('Vendeur de recette');
    }
    await form.locator('[data-purchase-remove-allocation]').click();
    await expect(allocation).toHaveCount(0);
    expect(api.state.calls.filter(call => call.key.startsWith('POST '))).toEqual([]);
  });

  test('un oubli ramène au champ : vendeur puis justificatif, sans écriture', async ({ page }) => {
    const api = createFakeApi(), poId = 'cccccccc-cccc-4ccc-8ccc-000000000077';
    api.state.pos.set(poId,{id:poId,status:'notified',procurement_hub_ref:HUB,trigger_mode:'manual'});
    api.state.lines[0].purchase_order_id = poId;
    await mountWorkspace(page,api,{search:'?po='+poId});
    const form = page.locator('form[data-purchasing-confirm]'), send = form.locator('[data-workspace-action="confirm-po"]');
    const seller = form.locator('[data-purchase-seller-label]'), proof = form.locator('[data-purchase-proof-ref]');
    await send.click();
    await expect(seller).toBeFocused();
    await expect(seller).toHaveAttribute('aria-invalid','true');
    await seller.fill('CJ test');
    await expect(seller).toHaveAttribute('aria-invalid','false');
    await send.click();
    await expect(proof).toBeFocused();
    expect(api.state.calls.filter(call => call.key.startsWith('POST '))).toEqual([]);
  });

  for (const scenario of [
    {name:'G6-only',scopes:['G6-BUYER'],expected:true},
    {name:'commercial-only',scopes:[null],expected:false},
    {name:'mixed G6 and commercial',scopes:['G6-BUYER',null],expected:false},
  ]) {
    test('confirmation manuelle — déclaration de simulation serveur '+scenario.name,async({page})=>{
      const api=createFakeApi();
      const poId='cccccccc-cccc-4ccc-8ccc-000000000077';
      api.state.pos.set(poId,{id:poId,status:'notified',procurement_hub_ref:HUB,trigger_mode:'manual'});
      scenario.scopes.forEach((scope,i)=>{
        const line=api.state.lines[i];
        line.purchase_order_id=poId;
        line.simulation_scope=scope;
      });
      await mountWorkspace(page,api,{search:'?po='+poId});
      const form=page.locator('form[data-purchasing-confirm]');
      await expect(form).toHaveAttribute('data-purchasing-simulation',scenario.expected?'G6-STAGING':'NONE');
      await form.locator('[data-purchase-proof-ref]').fill('RECEIPT-ISOLATED-TEST-001');
      await form.locator('[data-purchase-seller-label]').fill('Manually entered vendor');
      for(let i=0;i<scenario.scopes.length;i++)
        await form.locator('[data-confirmed-price]').nth(i).fill('12.5');
      await form.locator('[data-workspace-action="confirm-po"]').click();
      await expect.poll(()=>mutatingCalls(api,'/po/'+poId+'/confirm').length).toBe(1);
      const request=mutatingCalls(api,'/po/'+poId+'/confirm')[0].body;
      if(scenario.expected)expect(request.simulated).toBe(true);
      else expect(request).not.toHaveProperty('simulated');
      expect(request.lines).toHaveLength(scenario.scopes.length);
    });
  }

  test('G6-C : bouton PO réservé au scope G6, annulation uniquement par écran sans appel fournisseur',async({page},info)=>{
    const api=createFakeApi();
    const poId='cccccccc-cccc-4ccc-8ccc-000000000009';
    api.state.lines[0].purchase_order_id=poId;
    api.state.pos.set(poId,{id:poId,status:'notified',procurement_hub_ref:HUB,trigger_mode:'manual',g6_recipe:{eligible:true}});
    await mountWorkspace(page,api,{search:'?po='+poId});
    const action=page.locator('[data-workspace-action="cancel-g6-po"]');
    await expect(action).toBeVisible();
    if(info.repeatEachIndex===0){fs.mkdirSync('test-results/g6-po',{recursive:true});await page.screenshot({path:'test-results/g6-po/avant.png',fullPage:true});}
    await action.click();
    await expect(page.locator('[data-workspace-feedback]')).toContainText('PO de recette annulé');
    expect(mutatingCalls(api,'/po/'+poId+'/cancel-g6-recipe')).toEqual([expect.objectContaining({
      body:{reason:'Raison de test'}
    })]);
    expect(api.state.pos.get(poId).status).toBe('cancelled');
    if(info.repeatEachIndex===0)await page.screenshot({path:'test-results/g6-po/apres.png',fullPage:true});
  });
  test('G6-C : PO notifié avec commande hors G6 ne propose aucun bouton',async({page})=>{
    const api=createFakeApi();const poId='cccccccc-cccc-4ccc-8ccc-000000000008';
    api.state.lines[0].purchase_order_id=poId;
    api.state.pos.set(poId,{id:poId,status:'notified',procurement_hub_ref:HUB,trigger_mode:'manual',g6_recipe:{eligible:false,reason:'G6_PO_MIXED_SCOPE'}});
    await mountWorkspace(page,api,{search:'?po='+poId});
    await expect(page.locator('[data-workspace-action="cancel-g6-po"]')).toHaveCount(0);
    expect(mutatingCalls(api,'/po/'+poId+'/cancel-g6-recipe')).toHaveLength(0);
  });

  test('Achats lit le règlement natif sans le consigner et clôture sur la quantité physique lue', async ({ page }) => {
    const api = createFakeApi();
    const poId = 'cccccccc-cccc-4ccc-8ccc-000000000001';
    const payment = {
      id: '10000000-0000-4000-8000-000000000019', payment_ref: 'PAY-VERIFIE',
      status: 'succeeded', real_debit_verified: true, currency: 'USD',
    };
    const line = api.state.lines[0];
    Object.assign(line, { purchase_order_id: poId, confirmed_quantity: 5, received_quantity: 2 });
    api.state.pos.set(poId, { id: poId, status: 'confirmed', procurement_hub_ref: HUB, trigger_mode: 'manual' });
    api.state.executions.set(poId, { ...emptyExecution(), payments: [
      payment, { ...payment, id: 'ambiguous', payment_ref: 'PAY-AMBIGU', real_debit_verified: false },
    ] });
    const settlementPath = `/supplier-payments/${payment.id}/settlements`;
    const closurePath = `/lines/${line.line_id}/settle`;
    const handle = api.handle;
    api.handle = async (method, pathname, search, body) => {
      if (method === 'GET' && pathname === `/api/purchasing${settlementPath}`) {
        return { status: 200, json: {settlements:[{kind:'payment',amount_currency:'19.99',currency:'USD',debit_amount:'18.25',debit_currency:'EUR',fee_amount:'2.00',fee_currency:'AED',proof_ref:'RELEVE-19'}]} };
      }
      if (method === 'POST' && [settlementPath, closurePath].some(path => pathname === `/api/purchasing${path}`)) {
        api.state.calls.push({ key: `POST ${pathname}`, body });
        if (pathname.endsWith('/settle')) line.settled_at = '2026-11-16T15:00:00Z';
        return { status: 201, json: {} };
      }
      return handle(method, pathname, search, body);
    };

    await mountWorkspace(page, api, { search: `?po=${poId}` });
    await page.locator('[data-purchasing-execution-fold] > summary').click();
    await expect(page.getByText('Consigner le débit vérifié · PAY-AMBIGU')).toHaveCount(0);
    await expect(page.getByText('Consigner le débit vérifié · PAY-VERIFIE')).toHaveCount(0);
    await expect(page.getByText('Le règlement est consigné exclusivement par Finance habilitée', {exact:false})).toBeVisible();
    await page.getByRole('button',{name:'Voir les règlements consignés'}).click();
    await expect(page.getByText('RELEVE-19',{exact:true})).toBeVisible();
    expect(mutatingCalls(api, settlementPath)).toHaveLength(0);

    await page.getByText('Clôturer la ligne KOM-1001 · 2/5 reçu(s)').click();
    await page.getByLabel('Motif de clôture').fill('Rupture confirmée par le fournisseur');
    await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await expect(page.getByText('Ligne clôturée.', { exact: true })).toBeVisible();
    expect(mutatingCalls(api, closurePath)).toEqual([expect.objectContaining({ body: {
      settled_quantity: 2, reason: 'Rupture confirmée par le fournisseur', reopen_remainder: true,
    } })]);
  });

  test('liste groupée par fournisseur + Hub, marché visible par ligne et en badge multi-marchés', async ({ page }) => {
    const api = createFakeApi();
    await mountWorkspace(page, api);

    const tabs=page.locator('.kmc-purchasing-tabs .kmc-purchasing-tab');
    await expect(tabs).toHaveText([
      "Ordre d'Achat à envoyer", "Ordre d'Achat en Cours", "Ordre d'Achat terminés",
    ]);
    await expect(tabs.first()).toHaveAttribute('aria-current','page');

    const group = page.locator('[data-purchasing-group]');
    await expect(group).toContainText('Allegro Pologne');
    await expect(group).toContainText('Hub HUB-001');
    await expect(group).toContainText('Commande multi-marchés');
    await expect(group.locator('tr[data-purchasing-line]')).toHaveCount(3);
    await expect(group.locator('tr[data-purchasing-line]').nth(1)).toContainText('CM');
    await expect(page.locator('[data-workspace-action="prepare-po"]')).toBeDisabled();
  });

  test('sélection puis préparation : un double clic ne crée qu\'une seule commande', async ({ page }) => {
    const api = createFakeApi();
    await mountWorkspace(page, api);

    await page.locator('tr[data-purchasing-line] input[type=checkbox]').nth(0).check();
    await page.locator('tr[data-purchasing-line] input[type=checkbox]').nth(1).check();
    const prepare = page.locator('[data-workspace-action="prepare-po"]');
    await expect(prepare).toHaveText('Préparer la commande (2)');

    await prepare.dblclick();
    await expect(page.locator('[data-purchasing-po-status="draft"]')).toBeVisible();

    expect(mutatingCalls(api, '/po/prepare')).toHaveLength(1);
    expect(mutatingCalls(api, '/po/prepare')[0].body.line_ids).toHaveLength(2);
    expect(api.state.pos.size).toBe(1);
    expect(page.url()).toContain('po=cccccccc-cccc-4ccc-8ccc-000000000001');
    await expect(page.locator('tr[data-purchasing-po-line]')).toHaveCount(2);
    await page.locator('[data-workspace-action="close-po"]').click();
    await expect(page.locator('tr[data-purchasing-line]')).toHaveCount(1);
  });


  test('changement direct vers un fournisseur local : création, mapping puis filiation, sans quitter les achats', async ({ page }) => {
    const api = createFakeApi();
    await mountWorkspace(page, api);
    await page.locator('tr[data-purchasing-line]').first().locator('[data-workspace-action="change-supplier"]').click();
    const panel = page.locator('[data-change-supplier-form]').first();
    await expect(panel).toBeVisible();
    await panel.getByLabel('Nouveau fournisseur local').fill('Boutique Dubai');
    await panel.getByLabel('Contact fournisseur').fill('+971500001111');
    await panel.getByLabel('Référence produit fournisseur').fill('BOUTIQUE-XYZ');
    await panel.getByLabel('Prix unitaire en AED').fill('14.5');
    await panel.getByLabel('Motif du changement de fournisseur').fill('Rupture chez le premier fournisseur');
    await panel.locator('[data-workspace-action="change-supplier"]').click();
    await expect(page.locator('[data-workspace-feedback]')).toContainText('Fournisseur remplacé');
    expect(mutatingCalls(api, '/suppliers')).toHaveLength(1);
    const maps = api.state.calls.filter((c) => c.key.endsWith('/map'));
    expect(maps).toHaveLength(1);
    expect(maps[0].body).toMatchObject({ product_id: PRODUCT, supplier_price_aed: 14.5 });
    const changes = api.state.calls.filter((c) => c.key.endsWith('/change-supplier'));
    expect(changes).toHaveLength(1);
    expect(changes[0].body).toMatchObject({ product_supplier_id: '44444444-4444-4444-8444-444444444444', execution_mode: 'manual' });
  });

  test('fournisseur existant déjà mappé : aucune réécriture du catalogue global', async ({ page }) => {
    const api = createFakeApi();
    await mountWorkspace(page, api);
    await page.locator('tr[data-purchasing-line]').first().locator('[data-workspace-action="change-supplier"]').click();
    const panel = page.locator('[data-change-supplier-form]').first();
    await panel.getByLabel('Fournisseur de remplacement').selectOption(SUPPLIER.id);
    await panel.getByLabel('Motif du changement de fournisseur').fill('Rupture locale');
    await panel.locator('[data-workspace-action="change-supplier"]').click();
    await expect(page.locator('[data-workspace-feedback]')).toContainText('Fournisseur remplacé');
    expect(api.state.calls.filter((c) => c.key.endsWith('/map'))).toHaveLength(0);
    expect(api.state.calls.filter((c) => c.key.endsWith('/change-supplier'))[0].body.product_supplier_id)
      .toBe('33333333-3333-4333-8333-333333333333');
  });

  test('achat manuel par défaut : aucun mode API demandé, consigne de preuve d\'achat, aucune confirmation fournisseur exigée', async ({ page }) => {
    const api = createFakeApi();
    await mountWorkspace(page, api);
    await page.locator('tr[data-purchasing-line] input[type=checkbox]').nth(0).check();
    await page.locator('[data-workspace-action="prepare-po"]').click();
    await expect(page.locator('[data-purchasing-po][data-purchasing-exec-mode="manual"]')).toBeVisible();
    await expect(page.getByText('Achat manuel', { exact: false }).first()).toBeVisible();
    expect(mutatingCalls(api, '/po/prepare')[0].body.execution_mode).toBeUndefined();
    await page.locator('[data-workspace-action="submit-po"]').click();
    await expect(page.locator('[data-purchasing-execution-hint="manual"]')).toContainText('ce que vous avez vraiment acheté');
  });

  test('PO en exécution API : libellé API et consigne de confirmation fournisseur', async ({ page }) => {
    const api = createFakeApi({ triggerMode: 'auto' });
    await mountWorkspace(page, api);
    await page.locator('tr[data-purchasing-line] input[type=checkbox]').nth(0).check();
    await page.locator('[data-workspace-action="prepare-po"]').click();
    await expect(page.locator('[data-purchasing-po][data-purchasing-exec-mode="api"]')).toBeVisible();
    await expect(page.getByText('Exécution API', { exact: false }).first()).toBeVisible();
    await page.locator('[data-workspace-action="submit-po"]').click();
    await expect(page.locator('[data-purchasing-execution-hint="api"]')).toContainText('ce que le fournisseur a confirmé');
  });

  test('brouillon : détacher une ligne la rend à nouveau ouverte', async ({ page }) => {
    const api = createFakeApi();
    await mountWorkspace(page, api);
    await page.locator('tr[data-purchasing-line] input[type=checkbox]').nth(0).check();
    await page.locator('tr[data-purchasing-line] input[type=checkbox]').nth(1).check();
    await page.locator('[data-workspace-action="prepare-po"]').click();
    await expect(page.locator('[data-purchasing-po-status="draft"]')).toBeVisible();

    await page.locator('tr[data-purchasing-po-line] input[type=checkbox]').first().check();
    await page.locator('[data-workspace-action="detach-lines"]').click();

    await expect(page.locator('tr[data-purchasing-po-line]')).toHaveCount(1);
    await page.locator('[data-workspace-action="close-po"]').click();
    await expect(page.locator('tr[data-purchasing-line]')).toHaveCount(2);
    expect(mutatingCalls(api, '/po/cccccccc-cccc-4ccc-8ccc-000000000001/detach')).toHaveLength(1);
  });

  test('achat manuel sans devis : prix et devise explicites obligatoires, sans valeur inventée', async ({ page }) => {
    const api = createFakeApi();
    const line = api.state.lines[0];
    line.expected_unit_price = null;
    line.supplier_currency = null;
    await mountWorkspace(page, api);
    await page.locator('tr[data-purchasing-line] input[type=checkbox]').first().check();
    await page.locator('[data-workspace-action="prepare-po"]').click();
    await page.locator('[data-workspace-action="submit-po"]').click();
    const currency = page.locator('[data-confirmed-currency]');
    const price = page.locator('[data-confirmed-price]');
    await expect(currency).toBeVisible();
    await expect(currency).toHaveValue('');
    await expect(price).toHaveValue('');
    await page.locator('[data-purchase-proof-ref]').fill('G6-SIMULATED-RECEIPT');
    await page.locator('[data-purchase-seller-label]').fill('SIMULATED-STAGING-SELLER');
    const route = '/po/cccccccc-cccc-4ccc-8ccc-000000000001/confirm';
    await page.locator('[data-workspace-action="confirm-po"]').click();
    await expect(page.locator('[data-workspace-feedback]')).toContainText('Prix confirmé positif et devise ISO');
    expect(mutatingCalls(api, route)).toHaveLength(0);
    await price.fill('10.00');
    await currency.fill('ZZ');
    await page.locator('[data-workspace-action="confirm-po"]').click();
    await expect(page.locator('[data-workspace-feedback]')).toContainText('Prix confirmé positif et devise ISO');
    expect(mutatingCalls(api, route)).toHaveLength(0);
    await currency.fill('eur');
    await page.locator('[data-workspace-action="confirm-po"]').click();
    await expect(page.locator('[data-purchasing-po-status="confirmed"]')).toBeVisible();
    const calls = mutatingCalls(api, route);
    expect(calls).toHaveLength(1);
    expect(calls[0].body.lines).toEqual([{
      purchase_line_id: line.line_id, confirmed_quantity: line.quantity,
      confirmed_unit_price: 10, confirmed_currency: 'EUR',
    }]);
  });

  test('soumission puis confirmation partielle : le reliquat réapparaît dans les lignes à acheter', async ({ page }) => {
    const api = createFakeApi();
    await mountWorkspace(page, api);
    await page.locator('tr[data-purchasing-line] input[type=checkbox]').nth(0).check();
    await page.locator('[data-workspace-action="prepare-po"]').click();
    await page.locator('[data-workspace-action="submit-po"]').click();
    await expect(page.locator('[data-purchasing-po-status="notified"]')).toBeVisible();
    await expect(page.locator('[data-purchasing-confirm]')).toBeVisible();

    await page.locator('[data-confirmed-quantity]').fill('2');
    await page.locator('[data-supplier-order-id]').fill('ALG-42');
    await page.locator('[data-purchase-proof-ref]').fill('RECU-ALG-42');
    await page.locator('[data-purchase-seller-label]').fill('Souk Alger');
    await page.locator('[data-workspace-action="confirm-po"]').click();

    await expect(page.locator('[data-purchasing-po-status="confirmed"]')).toBeVisible();
    const confirm = mutatingCalls(api, '/po/cccccccc-cccc-4ccc-8ccc-000000000001/confirm');
    expect(confirm).toHaveLength(1);
    expect(confirm[0].body.supplier_order_id).toBe('ALG-42');
    expect(confirm[0].body.purchase_proof_ref).toBe('RECU-ALG-42');
    expect(confirm[0].body.seller_label).toBe('Souk Alger');
    expect(confirm[0].body.lines).toEqual([{ purchase_line_id: '00000000-0000-4000-8000-000000000001', confirmed_quantity: 2 }]);
    await expect(page.locator('[data-workspace-feedback]')).toContainText('1 reliquat');
    // reliquat 5 - 2 = 3 : nouvelle ligne ouverte (KOM-1009) qui garde le marché de la ligne d'origine
    await page.locator('[data-workspace-action="close-po"]').click();
    const remnant = page.locator('tr[data-purchasing-line]').filter({ hasText: 'KOM-1009' });
    await expect(remnant).toHaveCount(1);
    await expect(remnant.locator('td').nth(2)).toHaveText('KM');
    await expect(remnant.locator('td').nth(5)).toHaveText('3');
  });

  test('détail PO : affiche ordres, paiements, preuves et états ambigus sans les convertir en succès', async ({ page }) => {
    const api = createFakeApi();
    await mountWorkspace(page, api);
    // L'exécution fournisseur est posée avant l'ouverture du PO : la lecture qui suit « prepare-po » la relit.
    const poId = 'cccccccc-cccc-4ccc-8ccc-000000000001';
    api.state.executions.set(poId, {
      orders: [{
        id: 'exec-order-1', provider: 'CJ', supplier_order_id: 'CJ-42', supplier_order_code: 'CJ-CODE-42',
        provider_status: 'awaiting_supplier', created_at: '2026-10-05T10:00:00Z', updated_at: '2026-10-05T10:01:00Z',
      }],
      order_lines: [{ supplier_execution_order_id: 'exec-order-1', purchase_line_id: '00000000-0000-4000-8000-000000000001', quantity: 5 }],
      groups: [{
        id: 'exec-group-1', provider: 'CJ', supplier_parent_order_id: 'CJ-PARENT-7', payment_ref: 'PAY-7',
        provider_status: 'partial', payment_status: 'pending', created_at: '2026-10-05T10:02:00Z', updated_at: '2026-10-05T10:03:00Z',
      }],
      group_members: [{ supplier_execution_group_id: 'exec-group-1', supplier_execution_order_id: 'exec-order-1' }],
      payments: [{
        id: 'payment-1', provider: 'CJ', payment_execution_key: 'pay-key-1', supplier_execution_order_id: null,
        supplier_execution_group_id: 'exec-group-1', payment_ref: 'PAY-7', expected_amount: '19.9900',
        observed_amount: null, currency: 'USD', status: 'ambiguous', reconciliation_status: 'unverified',
        real_debit_verified: false, created_at: '2026-10-05T10:04:00Z', updated_at: '2026-10-05T10:05:00Z',
      }],
      proofs: [{
        id: 'proof-1', supplier_payment_id: 'payment-1', provider: 'CJ', proof_source: 'billingHistory',
        proof_ref: 'BH-1', provider_order_id: 'CJ-PARENT-7', payment_ref: 'PAY-7', observed_amount: '19.9900',
        currency: 'USD', debit_confirmed: false, sandbox: false, simulated: false,
        occurred_at: '2026-10-05T10:06:00Z', created_at: '2026-10-05T10:07:00Z',
      }],
      events: [{
        id: 'event-1', provider: 'CJ', supplier_execution_order_id: 'exec-order-1', supplier_execution_group_id: null,
        operation: 'pay', outcome: 'unknown', provider_request_id: 'REQ-42', provider_code: 'TIMEOUT',
        created_at: '2026-10-05T10:08:00Z',
      }],
    });

    await page.locator('tr[data-purchasing-line] input[type=checkbox]').nth(0).check();
    await page.locator('[data-workspace-action="prepare-po"]').click();

    await page.locator('[data-purchasing-execution-fold] > summary').click();
    const execution = page.locator('[data-purchasing-execution]');
    await expect(execution).toBeVisible();
    await expect(execution.locator('[data-purchasing-execution-block="orders"]')).toContainText('awaiting_supplier');
    await expect(execution.locator('[data-purchasing-execution-block="payments"]')).toContainText('19.9900 USD');
    await expect(execution.locator('[data-purchasing-execution-block="payments"]')).toContainText('ambiguous');
    await expect(execution.locator('[data-purchasing-execution-block="payments"]')).toContainText('unverified');
    await expect(execution.locator('[data-purchasing-execution-block="payments"] .kmc-execution-label')).toHaveText(['Résultat ambigu', 'Non vérifié']);
    await expect(execution.locator('[data-purchasing-execution-block="payments"] .kmc-execution-code')).toHaveText(['ambiguous', 'unverified']);
    await expect(execution.locator('[data-purchasing-execution-block="proofs"]')).toContainText('billingHistory');
    await expect(execution.locator('[data-purchasing-execution-block="events"]')).toContainText('unknown');
    await expect(execution).not.toContainText('OK');
  });

  test('quantité confirmée au-delà de la demande : refus côté écran, aucun appel serveur', async ({ page }) => {
    const api = createFakeApi();
    await mountWorkspace(page, api);
    await page.locator('tr[data-purchasing-line] input[type=checkbox]').nth(0).check();
    await page.locator('[data-workspace-action="prepare-po"]').click();
    await page.locator('[data-workspace-action="submit-po"]').click();
    await expect(page.locator('[data-purchasing-confirm]')).toBeVisible();

    await page.locator('[data-confirmed-quantity]').fill('99');
    await page.locator('[data-workspace-action="confirm-po"]').click();

    await expect(page.locator('[data-workspace-feedback]')).toContainText('invalide');
    expect(mutatingCalls(api, '/po/cccccccc-cccc-4ccc-8ccc-000000000001/confirm')).toHaveLength(0);
  });

  test('soumission refusée par le serveur : verdicts affichés, brouillon conservé', async ({ page }) => {
    const api = createFakeApi({ submitRefusal: true });
    await mountWorkspace(page, api);
    await page.locator('tr[data-purchasing-line] input[type=checkbox]').nth(0).check();
    await page.locator('[data-workspace-action="prepare-po"]').click();
    await page.locator('[data-workspace-action="submit-po"]').click();

    await expect(page.locator('[data-workspace-feedback]')).toContainText('preflight distant requis');
    await expect(page.locator('[data-purchasing-po-status="draft"]')).toBeVisible();
    await expect(page.locator('[data-workspace-action="submit-po"]')).toBeEnabled();
  });

  test('un brouillon reste ouvrable après rechargement via ?po=', async ({ page }) => {
    const api = createFakeApi();
    await mountWorkspace(page, api);
    await page.locator('tr[data-purchasing-line] input[type=checkbox]').nth(0).check();
    await page.locator('[data-workspace-action="prepare-po"]').click();
    await expect(page.locator('[data-purchasing-po-status="draft"]')).toBeVisible();
    const search = new URL(page.url()).search;
    await page.unroute(`${ORIGIN}/**`);

    await mountWorkspace(page, api, { search });
    await expect(page.locator('[data-purchasing-po-status="draft"]')).toBeVisible();
  });

  for (const viewport of [{ name: 'desktop', width: 1440, height: 900 }, { name: 'mobile', width: 390, height: 844 }]) {
    test(`aucun débordement horizontal (${viewport.name}) sur la liste, le brouillon et la confirmation`, async ({ page }) => {
      const api = createFakeApi();
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await mountWorkspace(page, api);
      await expectNoHorizontalOverflow(page);

      await page.locator('tr[data-purchasing-line] input[type=checkbox]').nth(0).check();
      await page.locator('[data-workspace-action="prepare-po"]').click();
      await expect(page.locator('[data-purchasing-po-status="draft"]')).toBeVisible();
      await expectNoHorizontalOverflow(page);

      await page.locator('[data-workspace-action="submit-po"]').click();
      await expect(page.locator('[data-purchasing-confirm]')).toBeVisible();
      await expectNoHorizontalOverflow(page);
    });
  }
});
