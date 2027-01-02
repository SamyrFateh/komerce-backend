/**
 * @e2e v44-r4-shipping.spec.js
 * @feature dashboard
 * @brief Exercises the frozen V44 shipping panel with isolated HTTP fixtures.
 */
'use strict';

const { taskLeases } = require('./fixtures/v44-task-leases');
const { test, expect } = require('@playwright/test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { injectV44Bridge, v44Policy } = require('../../bootstrap/v44-front');

/** Carte du geste attendu (transitaire, douane) : lisible et sans débordement à toute largeur. */
const stepCard = page => page.locator('[data-v44-shipment-steps] .v44-step');
async function checkStep(page, title) {
  const card = stepCard(page), original = page.viewportSize();
  await expect(card.getByRole('heading', { name: title, exact: true })).toBeVisible();
  for (const width of [1440, 900, 390]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await card.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(2);
    for (const control of await card.locator('input:not([type=checkbox]),button').all()) expect((await control.boundingBox()).height).toBeGreaterThanOrEqual(44);
  }
  if (original) await page.setViewportSize(original);
}

async function checkPresentation(page, kind) {
  const root = page.locator('[data-v44-transaction-forms]:visible');
  const form = root.locator('[data-wform=' + kind + ']');
  const field = form.locator('input:not([type=hidden]):not([type=checkbox])').first();
  await expect(form).toBeVisible();
  const original = page.viewportSize();
  for (const width of [1440, 900, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(form.locator('.v4-form')).toHaveCSS('display', 'grid');
    await expect(field).toHaveCSS('box-sizing', 'border-box');
    const bounds = await form.evaluate(node => ({
      width: node.clientWidth, scroll: node.scrollWidth,
      rootWidth: node.parentElement.clientWidth, rootScroll: node.parentElement.scrollWidth,
    }));
    expect(bounds.scroll).toBeLessThanOrEqual(bounds.width + 2);
    expect(bounds.rootScroll).toBeLessThanOrEqual(bounds.rootWidth + 2);
    await expect.poll(async () => (await field.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(width < 768 ? 44 : 40);
  }
  if (original) await page.setViewportSize(original);
}


for (const role of ['agent_transitaire', 'agent_hub', 'admin']) {
  const fromHub = role === 'agent_hub';
  const admin = role === 'admin';
  test(admin ? 'la douane se fait en un geste : dossier, lien, droits à zéro et mainlevée ; puis l’envoi au relais'
    : fromHub ? 'la remise Hub est bornée à son dossier' : 'le poste Expéditions relit le dossier après un scan', async ({ page }) => {
    const root = join(__dirname, '../..');
    const mockup = readFileSync(join(root, 'docs/recette/v44/Komerce_V44_maquette.html'));
    const workspace = '/api/admin/workspaces/shipping-customs/market/KM';
    const journey = workspace + '/international/INT-77';
    let reads = 0;
    const writes = [];
    const customsWrites = [];
    const leasePath = journey + '/task-lease', leases = taskLeases([leasePath]);
    let customsReference; let createdCustoms = null;
    let paid;
    let stage = admin ? 'arrived' : fromHub ? 'hub_ready' : 'handed_over';

    await page.route('**/*', async route => {
      const path = new URL(route.request().url()).pathname;
      if (await leases.handle(route, path)) return;
      if (!fromHub && route.request().method() === 'POST' && path.startsWith(journey + '/') && !leases.owns(leasePath, route.request())) return route.fulfill({status:409,json:{code:'LEASE_NOT_OWNED'}});
      if (path === '/dashboards/v44/bridge/transaction-forms.css')
        return route.fulfill({ contentType: 'text/css', body: readFileSync(join(root, 'public', path)) });
      if (path === '/dashboards/canonical/js/international-journey-panel.js')
        return route.fulfill({ contentType: 'text/javascript', body: readFileSync(join(root, 'public', path)) });
      if (path === '/' || path === '/admin') {
        return route.fulfill({
          contentType: 'text/html',
          headers: { 'Content-Security-Policy': v44Policy(mockup) },
          body: injectV44Bridge(mockup),
        });
      }
      if (/^\/dashboards\/(v44\/bridge\/(?:r0|customs|transport|shipment-steps|logistics-presentation|post-navigation|mobile)|v43\/shipping\/shipping-(adapter|writer|boot))\.js$/.test(path)) {
        return route.fulfill({ contentType: 'text/javascript', body: readFileSync(join(root, 'public', path)) });
      }
      if (path === '/api/market-delegation/session/capabilities') {
        return route.fulfill({ json: { role, destinations: [fromHub ? 'hub' : 'shipping'], markets: [{ market_code: 'KM' }] } });
      }
      if (path === workspace) {
        reads++;
        return route.fulfill({ json: { transit: { ready: [], in_transit: [] }, customs: { shipments: createdCustoms ? [{ reference: createdCustoms, is_active: true, status: paid == null ? 'pending' : 'declared' }] : [] } } });
      }
      if (path === workspace + '/international') return route.fulfill({ json: { shipments: [{ reference: 'INT-77', stage }] } });
      if (path === journey) {
        return route.fulfill({ json: { shipment: { reference: 'INT-77', stage, customs_reference: customsReference, customs_paid_kmf: paid }, box_journey: { boxes: admin ? [] : [{ reference: 'KB-1', unit_id: 'unit-1', proofs: [...(fromHub ? [] : [{ event_type: 'HUB_HANDOVER', proof_ref: 'P-HUB' }]), ...writes.slice(1).map(w => ({ event_type: w.event_type, proof_ref: w.proof_ref }))] }] } } });
      }
      if (admin && [workspace + '/customs/shipments', journey + '/link-customs', journey + '/customs-amount', journey + '/transition'].includes(path)) {
        const body = route.request().postDataJSON();
        customsWrites.push(body);
        if (path === workspace + '/customs/shipments') { createdCustoms = body.reference || 'CUS-20261205-ABC234'; return route.fulfill({ status: 201, json: { ok: true, result: { shipment: { reference: createdCustoms } } } }); }
        if (path.endsWith('/link-customs')) customsReference = body.customs_reference;
        if (path.endsWith('/customs-amount')) paid = Number(body.amount);
        if (path.endsWith('/transition')) stage = body.to_stage;
        return route.fulfill({ json: {} });
      }
      if (!fromHub && path === journey + '/transition') { stage = route.request().postDataJSON().to_stage; return route.fulfill({ json: { ok: true, result: {} } }); }
      if (path === journey + '/box-scan') {
        writes.push(route.request().postDataJSON());
        if (writes.length === 1) return route.fulfill({ status: 409, json: { code: 'REFUS', error: 'Étape précédente requise' } });
        return route.fulfill({ status: 201, json: {} });
      }
      return route.abort();
    });

    await page.goto('https://v44-r4.test' + (fromHub ? '/admin#shippingMarket=KM&shipment=INT-77' : ''));
    await expect(page.locator('#main .tabs').first()).toBeAttached();
    // Le poste transitaire garde ses barres d'origine dans la page, masquées : ce que la personne voit fait foi, pas leur nombre.
    if (!fromHub && !admin) { await expect(page.locator('#main [data-v44-shipping-reader]')).toBeVisible(); await expect(page.locator('#main .tabs').filter({ visible: true })).toHaveCount(0); }
    await expect(page.locator('script[src$="shipping-views.js"]')).toHaveCount(0);
    await expect(page.locator('#main iframe, #main .footer, #main .notice, #main .integrated-launch')).toHaveCount(0);

    if (fromHub) {
      await page.getByRole('button',{name:'Manifestes & preuves'}).click();
      await expect(page.getByRole('heading', { name: 'INT-77', exact: true })).toBeVisible();
      await expect(page.locator('[data-wform=boxScan]')).toBeVisible();
    }

    if (admin) {
      await expect(page.locator('[data-wform=createCustoms]')).toHaveCount(0);
      const posts = page.locator('[data-v44-direction-group=logistics]');
      await expect(posts).toBeVisible();
      await expect(posts.locator('[data-v44-shipping-entry=customs]')).toBeVisible();
      await posts.locator('[data-v44-shipping-entry=customs]').click();
      await expect(page.locator('[data-v44-shipping-reader=customs]')).toBeVisible();
      await expect(page.locator('[data-v43-gestures]')).toHaveCount(0);
      await expect(page.locator('[data-wform=createCustoms]')).toHaveCount(0);
      const submit = async (kind, fields) => {
        const form = page.locator('[data-wform=' + kind + ']');
        for (const [field, value] of Object.entries(fields)) {
          const control = form.locator('[name=' + field + ']');
          if (await control.evaluate(node => node.tagName) === 'SELECT') await control.selectOption(value); else await control.fill(value);
        }
        await form.locator('[data-w=' + kind + ']').click();
      };
      const row = page.locator('[data-wform=readJourney] [data-v44-journey-ref=INT-77]'); await expect(row).toBeVisible(); await row.click(); await expect(row).toHaveAttribute('aria-current','true');
      await checkStep(page, 'Dédouaner l’expédition');
      await expect(page.locator('[data-lease-claim]')).toHaveCount(0);
      const card = stepCard(page), put = (name, value) => card.locator('[name=' + name + ']').fill(value);
      // Un oubli se dit sur place, sans rien envoyer ni effacer la saisie.
      await put('declared_value', '50 000');
      await card.getByRole('button', { name: 'C’est dédouané' }).click();
      await expect(card.locator('.v44-step-note')).toHaveText('Indiquez le numéro du bon à enlever.');
      await expect(card.locator('[name=declared_value]')).toHaveValue('50 000');
      expect(customsWrites).toEqual([]);
      await put('duties', '0'); await put('receipt', 'Q-12'); await put('release_note', 'BAE-7');
      await card.getByRole('button', { name: 'C’est dédouané' }).click();
      // Le dossier reste ouvert sur le geste suivant.
      await expect(card.getByRole('heading', { name: 'Envoyer au relais' })).toBeVisible();
      await expect(card.locator('.v44-step-note')).toHaveText('Expédition dédouanée. Elle peut partir au relais.');
      await expect(page.locator('[data-v44-stage="customs_released"]')).toHaveText('Mainlevée confirmée');
      await card.getByRole('button', { name: 'C’est parti au relais' }).click();
      await expect(page.locator('[data-wform=readJourney] [data-w-out]')).toHaveText('En route vers le relais, qui scannera les KomBox.');
      expect(customsWrites).toEqual([
        { shipment_date: new Date().toISOString().slice(0, 10), cif_value: '50000', currency: 'KMF', parcel_refs: [] },
        { customs_reference: 'CUS-20261205-ABC234', proof_ref: 'DOSSIER DE DOUANE CUS-20261205-ABC234' },
        { amount: '0', currency: 'KMF', proof_ref: 'QUITTANCE Q-12' },
        { to_stage: 'customs_released', proof_ref: 'BON A ENLEVER BAE-7' },
        { to_stage: 'local_delivery', proof_ref: 'DEPART VERS LE RELAIS CONSTATE' },
      ]);
      expect(leases.operations.map(x => x.operation)).toEqual(['claim', 'release', 'claim', 'release', 'claim', 'release']);
      return;
    }
    await expect(page.locator('[data-wform=createCustoms]')).toHaveCount(0);
    if (!fromHub) {
      await expect(page.locator('[data-wform=boxScan]')).toHaveCount(0);
      const reader = page.locator('[data-wform=readJourney]');
      const row = reader.locator('[data-v44-journey-ref=INT-77]');
      await expect(row).toBeVisible();
      await row.click();
      await expect(row).toHaveAttribute('aria-current','true');
      await checkStep(page, 'Recevoir l’expédition');
      const card = stepCard(page), code = card.locator('[name=qr_code]');
      await code.fill('KB-1'); await code.press('Enter');
      await expect(card.locator('.v44-step-note')).toHaveText('Étape précédente requise');
      await expect(code).toHaveValue('KB-1');
      // La dernière KomBox scannée vaut réception de l’expédition : aucun second bouton.
      await card.getByRole('button', { name: 'Valider le scan' }).dblclick();
      await expect(page.getByRole('heading', { name: 'Charger l’expédition' })).toBeVisible();
      expect(writes).toEqual(Array(2).fill({ event_type: 'CARRIER_ACCEPTED', qr_code: 'KB-1', confirmed: true, proof_ref: 'SCAN A LA RECEPTION' }));
      expect(leases.operations.map(x => x.operation)).toEqual(['claim', 'release', 'claim', 'release']);
      return;
    }
    const form = page.locator('[data-wform=boxScan]');
    const scan = form.locator('[data-w=boxScan]');
    await checkPresentation(page, 'boxScan');
    await expect(form.locator('[data-transition-fields="CARRIER_DEPARTED"]')).toHaveCount(0);
    await expect(form.locator('[name=reference]')).toHaveValue('INT-77');
    await expect(page.locator('[data-wform=readJourney] [name=reference]')).toHaveAttribute('readonly', '');
    await expect(page.locator('[data-wform=confirmTransit]')).toHaveCount(0);
    await form.locator('[name=qr_code]').fill('KB-1');
    await form.locator('[name=confirmed]').check();
    await scan.click();
    await expect(form.locator('[data-w-out]')).toHaveText('REFUS · Étape précédente requise');
    await expect(form.locator('[name=qr_code]')).toHaveValue('KB-1');

    await scan.dblclick();
    await expect(page.locator('[data-wform=readJourney] [data-w-out]')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
    expect(writes).toEqual(Array(2).fill({ event_type: 'HUB_HANDOVER', qr_code: 'KB-1', confirmed: true }));
    expect(reads).toBe(2);
  });
}


test('prévol transport maritime V44 : tous les gestes transitaire et payloads avant recette réelle', async ({ page }) => {
  const root = join(__dirname, '../..');
  const mockup = readFileSync(join(root, 'docs/recette/v44/Komerce_V44_maquette.html'));
  const workspace = '/api/admin/workspaces/shipping-customs/market/KM', journey = workspace + '/international/INT-77';
  let stage = 'handed_over', reads = 0;
  const leasePath = journey + '/task-lease', leases = taskLeases([leasePath]);
  const writes = [];
  const projection = () => ({ shipment: { reference: 'INT-77', stage, transport_mode: 'sea', ...Object.fromEntries(Object.entries(writes.find(w => w.verb === 'tracking')?.body || {}).filter(([key]) => ['tracking_reference','container_reference','bill_of_lading_ref'].includes(key))) }, box_journey: { boxes: [{ reference: 'KB-1', unit_id: 'unit-1', proofs: [{ event_type: 'HUB_HANDOVER', proof_ref: 'P-HUB' }, ...writes.filter(w => w.verb === 'box-scan').map(w => w.body)] }] } });
  await page.route('**/*', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (await leases.handle(route,path)) return;
    if (request.method()==='POST' && path.startsWith(journey+'/') && !leases.owns(leasePath,request)) return route.fulfill({status:409,json:{code:'LEASE_NOT_OWNED'}});
    if (path === '/dashboards/v44/bridge/transaction-forms.css')
      return route.fulfill({ contentType: 'text/css', body: readFileSync(join(root, 'public', path)) });
    if (path === '/dashboards/canonical/js/international-journey-panel.js')
      return route.fulfill({ contentType: 'text/javascript', body: readFileSync(join(root, 'public', path)) });
    if (path === '/' || path === '/admin') return route.fulfill({ contentType: 'text/html',
      headers: { 'Content-Security-Policy': v44Policy(mockup) }, body: injectV44Bridge(mockup) });
    if (/^\/dashboards\/(v44\/bridge\/(?:r0|customs|transport|shipment-steps|logistics-presentation|post-navigation|mobile)|v43\/shipping\/shipping-(adapter|writer|boot))\.js$/.test(path))
      return route.fulfill({ contentType: 'text/javascript', body: readFileSync(join(root, 'public', path)) });
    if (path === '/api/market-delegation/session/capabilities')
      return route.fulfill({ json: { role: 'agent_transitaire', destinations: ['shipping'], markets: [{ market_code: 'KM' }] } });
    if (path === workspace) return route.fulfill({ json: { transit: { ready: [], in_transit: [] } } });
    if (path === workspace + '/international') return route.fulfill({ json: { shipments: [{ reference: 'INT-77', stage }] } });
    if (path === journey && request.method() === 'GET') { reads++; return route.fulfill({ json: projection() }); }
    if (request.method() === 'POST' && ['box-scan','transition','tracking'].some(k => path === journey + '/' + k)) {
      const verb = path.split('/').at(-1), body = request.postDataJSON();
      writes.push({ verb, body });
      if (verb === 'transition') stage = body.to_stage;
      return route.fulfill({ status: verb === 'box-scan' ? 201 : 200, json: { ok: true, result: {} } });
    }
    return route.abort();
  });
  await page.goto('https://v44-r4.test/admin');
  await expect(page.getByRole('heading', { name: 'Expéditions', exact: true })).toBeVisible();
  const form = kind => page.locator('[data-wform=' + kind + ']');
  const reader = form('readJourney');
  const queueRow = reader.locator('[data-v44-journey-ref="INT-77"]');
  await expect(queueRow).toBeVisible();
  await queueRow.click();
  await expect(reader.locator('[data-v44-journey-ref="INT-77"]')).toHaveAttribute('aria-current','true');
  const card = stepCard(page), heading = name => expect(card.getByRole('heading', { name, exact: true })).toBeVisible();
  await heading('Recevoir l’expédition');
  await card.locator('[name=qr_code]').fill('KB-1'); await card.locator('[name=qr_code]').press('Enter');
  await heading('Charger l’expédition');
  await card.locator('[name=qr_code]').fill('KB-1'); await card.locator('[name=qr_code]').press('Enter');
  await heading('Noter le départ');
  await card.locator('[name=tracking_reference]').fill('TRACK-77'); await card.locator('[name=container_reference]').fill('CONT-77');
  await card.getByRole('button', { name: 'L’expédition est partie' }).click();
  await expect(card.locator('.v44-step-note')).toHaveText('Confirmez que le conteneur est fermé.');
  await card.locator('[name=container_sealed]').check();
  await card.getByRole('button', { name: 'L’expédition est partie' }).click();
  await heading('Annoncer l’arrivée');
  await card.getByRole('button', { name: 'L’expédition est arrivée' }).click();
  await expect(reader.locator('[data-w-out]')).toHaveText('Arrivée enregistrée. La douane peut être traitée.');
  expect(writes).toEqual([
    { verb: 'box-scan', body: { event_type: 'CARRIER_ACCEPTED', qr_code: 'KB-1', confirmed: true, proof_ref: 'SCAN A LA RECEPTION' } },
    { verb: 'transition', body: { to_stage: 'forwarder_received', proof_ref: 'SCAN DES KOMBOX 1 SUR 1' } },
    { verb: 'box-scan', body: { event_type: 'CARRIER_LOADED', qr_code: 'KB-1', confirmed: true, proof_ref: 'SCAN AU CHARGEMENT' } },
    { verb: 'tracking', body: { tracking_reference: 'TRACK-77', container_reference: 'CONT-77', proof_ref: 'DOCUMENT DE TRANSPORT TRACK-77' } },
    { verb: 'transition', body: { to_stage: 'in_transit', container_sealed: true, proof_ref: 'SCAN DES KOMBOX 1 SUR 1' } },
    { verb: 'transition', body: { to_stage: 'arrived', proof_ref: 'ARRIVEE CONSTATEE PAR LE TRANSITAIRE' } },
  ]);
});

test('prévol V44 Hub : acheminement local du seul dossier après mainlevée', async ({ page }) => {
  const root=join(__dirname,'../..');
  const mockup=readFileSync(join(root,'docs/recette/v44/Komerce_V44_maquette.html'));
  const workspace='/api/admin/workspaces/shipping-customs/market/KM', journey=workspace+'/international/INT-77';
  let stage='customs_released', reads=0;
  const writes=[];
  await page.route('**/*',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if (path === '/dashboards/v44/bridge/transaction-forms.css')
      return route.fulfill({ contentType: 'text/css', body: readFileSync(join(root, 'public', path)) });
    if (path === '/dashboards/canonical/js/international-journey-panel.js')
      return route.fulfill({ contentType: 'text/javascript', body: readFileSync(join(root, 'public', path)) });
    if(path==='/admin')return route.fulfill({contentType:'text/html',
      headers:{'Content-Security-Policy':v44Policy(mockup)},body:injectV44Bridge(mockup)});
    if(/^\/dashboards\/(v44\/bridge\/(?:r0|customs|transport|shipment-steps|logistics-presentation|post-navigation|mobile)|v43\/shipping\/shipping-(adapter|writer|boot))\.js$/.test(path))
      return route.fulfill({contentType:'text/javascript',body:readFileSync(join(root,'public',path))});
    if(path==='/api/market-delegation/session/capabilities')
      return route.fulfill({json:{role:'agent_hub',destinations:['hub'],markets:[{market_code:'KM'}]}});
    if(path===workspace)return route.fulfill({json:{transit:{ready:[],in_transit:[]}}});
    if(path===workspace+'/international')return route.fulfill({json:{shipments:[{reference:'INT-77',stage}]}});
    if(path===journey&&req.method()==='GET'){reads++;return route.fulfill({json:{shipment:{reference:'INT-77',stage,
      customs_reference:'D-77',customs_paid_kmf:0},box_journey:{boxes:[]}}});}
    if(path===journey+'/transition'&&req.method()==='POST'){
      const body=req.postDataJSON();writes.push(body);stage=body.to_stage;
      return route.fulfill({json:{ok:true,result:{reference:'INT-77',stage}}});
    }
    return route.abort();
  });
  await page.goto('https://v44-r4.test/admin#shippingMarket=KM&shipment=INT-77');
  await page.getByRole('button',{name:'Manifestes & preuves'}).click();
  await expect(page.locator('[data-wform=createCustoms]')).toHaveCount(0);
  const form=page.locator('[data-wform=transition]');
  await expect(form.locator('[name=reference]')).toHaveValue('INT-77');
  await expect(form.locator('[name=to_stage]')).toHaveValue('local_delivery');
  await form.locator('[name=proof_ref]').fill('P-LOCAL');
  await form.locator('[data-w=transition]').click();
  await expect(page.locator('[data-wform=readJourney] [data-w-out]')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  await expect(form).toHaveCount(0);
  expect(writes).toEqual([{to_stage:'local_delivery',proof_ref:'P-LOCAL'}]);
  expect(reads).toBe(2);
});
