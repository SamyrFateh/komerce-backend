/**
 * @e2e v44-r4-relay.spec.js
 * @feature dashboard
 * @brief Verifies receipt and V35 pickup in the V44 relay workstation with isolated HTTP fixtures.
 */
'use strict';

const { test, expect } = require('@playwright/test');
const { v44CashAction } = require('../../scripts/recette/canonical/actors/v44-relay-cash');
const { mountRelay, apiFromRows, RELAY } = require('./pixel-v43/app-relay');

test('la V44 reçoit la KomBox et remet la commande payée via V35', async ({ page }) => {
  const ref = 'KTEST01';
  const sid = '3f2b8c1e-0000-4000-8000-000000000001';
  const api = apiFromRows([{
    ref, client: 'C1', name: 'Client Relais', rail: 'cash', paid: false, amount: 500,
    facts: { ready: 0, handed: 0, total: 1 }, items: [{ name: 'Article test', qty: 1 }],
  }], { kombox: true, relayName: 'Relais B', market: 'KM' });
  // Régression : une commande réellement à encaisser est pending avant tout colis.
  api.orders.orders[0].status = 'pending';
  const item = api.shipments.shipments[0].boxes[0].orders[0].items[0];
  const orders = [{ id: api.orders.orders[0].id, reference: ref, available: 1, scanned: 0 }];
  const writes = [], reads = [];
  let sessionReads = 0;
  let received = false;
  await mountRelay(page, {
    api, relay: { ...RELAY, name: 'Relais B', market_code: 'KM' }, writes, reads, v44: true,
    onWrite: async (_, path) => {
      if (path.endsWith('/confirm-cash')) {
        api.orders.orders[0].payment_status = 'paid';
        api.orders.orders[0].status = 'confirmed';
        return { json: {} };
      }
      if (path.endsWith('/receive')) {
        item.received = 1;
        item.received_gap = 0;
        api.orders.orders[0].relay_ready_units = 1;
        received = true;
        return { status: 201, json: {} };
      }
      if (path.endsWith('/open')) return { json: { sessionId: sid, orders } };
      if (path.endsWith('/scan')) {
        orders[0].scanned = 1;
        return { json: { refused: false, orders } };
      }
      if (path.endsWith('/confirm')) {
        item.handed = 1;
        api.orders.orders[0].relay_handed_units = 1;
        api.orders.orders[0].relay_ready_units = 0;
        api.orders.orders[0].status = 'collected';
        return { json: { success: true, orders: [], needs_new_credential: false } };
      }
      return { status: 405, json: { error: 'Écriture inattendue' } };
    },
  });
  await page.route(/\/relay\/labels\/resolve\?/, route => route.fulfill({
    json: { label: { target_type: 'ARTICLE', label_id: 'L1', order_item_id: item.order_item_id, box_unit_id: 'u-1' } },
  }));
  await page.route('**/api/pickup/client-session/' + sid, route => {
    sessionReads++;
    return route.fulfill({ json: { sessionId: sid, status: 'OPEN', orders } });
  });
  await page.route(/\/relay\/boxes\/scan\?/, route => route.fulfill({
    json: { shipment_reference: 'EXP-TEST-1', stage: 'local_delivery', box_reference: 'KB-TEST-1',
      items: [{ order_item_id: item.order_item_id, product: 'Article test', expected_in_box: 1, attested: received }] },
  }));

  const frame = page.frameLocator('#integrated-host iframe');
  const app = frame.locator('#app');
  const toast = frame.locator('#toast');
  const button = name => frame.locator('[data-do="' + name + '"]');
  const tab = name => app.locator('.v43-nav').getByRole('button', { name: new RegExp('^' + name) }).click();
  async function scan(code) {
    await frame.locator('#phoneScan').fill(code);
    await frame.locator('#phoneScan').press('Enter');
  }
  await expect(app).toContainText('KM · Relais B');
  await expect(frame.locator('script[src$="hub-render.js"], script[src$="relay-reference.js"], script[src$="relay-views.js"]')).toHaveCount(0);
  const cash = await v44CashAction(page, {
    base: new URL(page.url()).origin,
    order: { id: api.orders.orders[0].id, reference: ref, relais_id: RELAY.relais_id },
    resume: true,
    actor: { id: 'relay-actor' },
  });
  await cash.click();
  await expect(toast).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  await tab('Réception & tri');
  await expect(app.locator('.scannerbar')).toBeVisible();
  await expect(app.locator('.scannerbar')).toHaveCSS('position', 'static');
  await expect(frame.locator('#scanDock')).toBeHidden();
  await button('phone-toggle').click();
  await expect(frame.locator('#phoneScan')).toBeVisible();
  await expect(frame.locator('#scanDock')).toBeHidden();
  await scan('KB-TEST-1');
  await expect(toast).toContainText('KOMBOX reconnue');
  await scan('L1');
  await expect(app).toContainText('1 / 1 scanné(s)');
  await frame.locator('#v43ReceiptProof').fill('BORD-1');
  await button('relay-finish').click();
  await expect(app).toContainText('Réception attestée');
  await expect(toast).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');

  await tab('Remise client');
  await button('pickup-open').first().click();
  await frame.locator('#pickupCode').fill('ABCD2345');
  await button('pickup-auth').click();
  await expect(frame.locator('#pickupActive')).toContainText('Retrait autorisé');
  if (!await frame.locator('#phoneScan').isVisible()) await button('phone-toggle').click();
  await scan('L1');
  await expect(button('pickup-finish')).toBeEnabled();
  await button('pickup-finish').click();
  await expect(toast).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  await expect(frame.locator('#pickupActive')).toHaveCount(0);
  await expect(app).toContainText('Remis au client');

  await tab('Caisse');
  await expect(frame.getByRole('link', { name: 'Ouvrir la garde cash' })).toHaveAttribute('href', '/admin#cash');
  expect(sessionReads).toBe(2);
  expect(reads.filter(read => read.includes('/market/')).every(read => read.includes('/market/KM'))).toBe(true);
  expect(writes.map(write => write.path)).toEqual([
    '/api/admin/workspaces/operations/market/KM/orders/' + ref + '/confirm-cash',
    '/api/admin/workspaces/operations/market/KM/relay-shipments/EXP-TEST-1/receive',
    '/api/pickup/client-session/open',
    '/api/pickup/client-session/' + sid + '/scan',
    '/api/pickup/client-session/' + sid + '/confirm',
  ]);
});

test('SAV canonique V44 : recherche, reprise et formulaire lisibles sans écriture', async ({ page }) => {
  const ref = 'KTEST01', writes = [];
  const api = apiFromRows([{
    ref, client: 'C1', name: 'Client Relais', rail: 'cash', paid: true, amount: 500,
    facts: { ready: 0, handed: 1, total: 1 }, items: [{ name: 'Article test', qty: 1 }],
  }], { relayName: 'Relais B', market: 'KM' });
  await mountRelay(page, { api, relay: { ...RELAY, name: 'Relais B', market_code: 'KM' }, writes, v44: true });
  await page.route(/\/api\/relay\/returns(?:\?.*)?$/, route => route.fulfill({ json: {
    requests: [{ id: 'sav-1', order_reference: ref, product_name: 'Article test',
      return_quantity: 1, return_reason: 'damaged', status: 'open' }],
  } }));
  await page.route(/\/api\/relay\/returns\/eligible\?/, route => route.fulfill({ json: {
    order: { reference: ref }, items: [{ id: 'item-1', product_name: 'Article test', remaining_returnable: 1 }],
  } }));
  const frame = page.frameLocator('#integrated-host iframe');
  await frame.getByRole('button', { name: 'Retours & SAV', exact: true }).click();
  const sav = frame.locator('[data-v44-relay-sav]');
  const root = sav.locator('[data-relay-return-requests]');
  const create = root.locator('[data-relay-return-create]');
  const intake = root.locator('[data-relay-return-intake]');
  await expect(create).toBeHidden();
  await expect(intake).toBeVisible();
  await expect(root).toContainText('À examiner');
  await root.locator('[data-relay-return-reference]').fill(ref);
  await root.getByRole('button', { name: 'Rechercher', exact: true }).click();
  await expect(create).toBeVisible();
  await create.getByRole('textbox', { name: 'Commentaire SAV' }).fill('Commentaire de contrôle');
  for (const width of [1440, 900, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const form of [create, intake]) {
      await expect(form).toHaveCSS('display', 'grid');
      for (const input of await form.locator('input, select, textarea').all()) {
        await expect(input).toHaveCSS('box-sizing', 'border-box');
      }
      const geometry = await form.evaluate(node => ({
        inside: [...node.querySelectorAll('input, select, textarea, button')].every(control => {
          const a = control.getBoundingClientRect(), b = node.getBoundingClientRect();
          return a.width > 0 && a.left >= b.left - 1 && a.right <= b.right + 1 && a.height >= 40;
        }),
      }));
      expect(geometry.inside).toBe(true);
    }
    await expect(create.getByRole('textbox', { name: 'Commentaire SAV' })).toHaveValue('Commentaire de contrôle');
  }
  expect(writes).toEqual([]);
});

test('V44 suivi par commande : données personnelles uniquement après demande et effacement',async({page})=>{
  const writes=[],reads=[],ref='KTRACK01';
  const api=apiFromRows([{ref,client:'C1',name:'Identité privée',rail:'cash',paid:true,amount:500,
    facts:{ready:1,handed:0,total:3},items:[{name:'Article arrivé',qty:1},{name:'Article en attente',qty:2}]}],{relayName:'Relais B',market:'KM'});
  await mountRelay(page,{api,relay:{...RELAY,name:'Relais B',market_code:'KM'},writes,reads,v44:true,
    onWrite:async(method,path)=>path.endsWith('/identity')?{json:{name:'Identité privée',phone:'+2690000000'}}:{status:405,json:{error:'Écriture inattendue'}}});
  const frame=page.frameLocator('#integrated-host iframe'),slot=frame.locator('[data-v44-relay-tracking]');
  await expect(slot).toBeVisible();
  const card=slot.locator('[data-tracking-order="'+ref+'"]');
  await expect(card).toContainText('Disponibilité partielle');
  expect(reads).not.toContain('/api/relay/orders');
  expect(reads.some(p=>p.startsWith('/api/relay/orders/'))).toBe(false);
  expect(writes).toEqual([]);
  await expect(slot).not.toContainText('Identité privée');
  await card.locator('summary').click();
  await expect(card).toContainText('Article arrivé');
  await expect(card).toContainText('Article en attente');
  await expect(card.locator('.v44-product-thumbnail')).toHaveCount(2);
  await expect(card.getByText('Photo non disponible',{exact:true})).toHaveCount(2);
  await card.getByRole('button',{name:'Consulter l’identité du client'}).click();
  await expect(card).toContainText('Identité privée');
  expect(writes.map(x=>x.path)).toEqual(['/api/relay/tracking/'+api.orders.orders[0].id+'/identity']);
  await card.locator('summary').click();
  await expect(card).not.toContainText('Identité privée');
  await card.locator('summary').click();
  await expect(card).not.toContainText('Identité privée');
  for(const width of [1440,390]){
    await page.setViewportSize({width,height:900});
    await expect(slot).toBeVisible();
    expect(await slot.evaluate(node=>node.scrollWidth<=node.clientWidth+2)).toBe(true);
  }
  await frame.getByRole('button',{name:/^Encaissements/}).click();
  await expect(frame.locator('[data-do="v43-cash-open"]')).toHaveCount(0);
  await expect(frame.locator('#app')).toContainText('Encaissement à la commande');
  expect(reads).toContain('/api/relay/orders');
  await frame.getByRole('button',{name:'Suivi des commandes',exact:true}).click();
  await expect(slot.locator('[data-tracking-order="'+ref+'"]')).toBeVisible();
  await expect(slot).not.toContainText('Identité privée');
});
