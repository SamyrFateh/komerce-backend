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
  test(admin ? 'la douane distingue création, lien, droits à zéro et mainlevée'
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
      if (/^\/dashboards\/(v44\/bridge\/(?:r0|customs|transport|logistics-presentation|post-navigation|mobile)|v43\/shipping\/shipping-(adapter|writer|boot))\.js$/.test(path)) {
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
        if (path.endsWith('/customs-amount')) paid = Number(body.amount_kmf);
        if (path.endsWith('/transition')) stage = body.to_stage;
        return route.fulfill({ json: {} });
      }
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
    else await expect(page.locator('#main .tabs')).toHaveCount(1);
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
      await checkPresentation(page, 'createCustoms');
      // Creating the standalone customs record is not a leased journey write.
      await expect(page.locator('[data-lease-claim]')).toHaveCount(0);
      await expect(page.locator('[data-wform=createCustoms] [name=customs_reference]')).toHaveCount(0);
      await submit('createCustoms', { shipment_date: '2026-12-05', cif_value_kmf: '500' });
      await expect(page.locator('[data-wform=readJourney] [data-w-out]'))
        .toHaveText('Dossier de douane créé : CUS-20261205-ABC234 (référence générée). Lecture rafraîchie.');
      // Linking the generated record to INT-77 is the first guarded write.
      await expect(page.locator('[data-wform=linkCustoms] [data-w=linkCustoms]')).toBeDisabled();
      await page.locator('[data-lease-claim]').click();
      await expect(page.locator('[data-lease-status]')).toHaveText('Pris en charge par vous');
      await submit('linkCustoms', { customs_reference: 'CUS-20261205-ABC234', proof_ref: 'P-LIEN' });
      await expect(page.getByText('Douane CUS-20261205-ABC234 · Droits et taxes Non disponible')).toBeVisible();
      await submit('customsAmount', { amount_kmf: '0', proof_ref: 'P-DROITS' });
      await expect(page.getByText('Douane CUS-20261205-ABC234 · Droits et taxes 0 KMF')).toBeVisible();
      await submit('transition', { proof_ref: 'P-MAINLEVEE' });
      const local = page.locator('[data-v44-customs-filter=local]');
      await expect(local).toContainText('1');
      await local.click();
      const released = page.locator('[data-wform=readJourney] [data-v44-journey-ref=INT-77]');
      await expect(released).toBeVisible();
      await released.click();
      await expect(page.locator('[data-v44-stage="customs_released"]')).toHaveText('Mainlevée confirmée');
      expect(customsWrites).toEqual([
        { shipment_date: '2026-12-05', cif_value_kmf: 500, parcel_refs: [] },
        { customs_reference: 'CUS-20261205-ABC234', proof_ref: 'P-LIEN' },
        { amount_kmf: '0', proof_ref: 'P-DROITS' },
        { to_stage: 'customs_released', proof_ref: 'P-MAINLEVEE' },
      ]);
      expect(leases.operations.filter(x => x.operation === 'claim')).toEqual([{path:leasePath,operation:'claim'}]);
      expect(reads).toBe(6);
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
    }
    const form = page.locator('[data-wform=boxScan]');
    const scan = form.locator('[data-w=boxScan]');
    await checkPresentation(page, 'boxScan');
    if (!fromHub) { await expect(scan).toBeDisabled(); await page.locator('[data-lease-claim]').click(); await expect(page.locator('[data-lease-status]')).toHaveText('Pris en charge par vous'); }
    await expect(form.locator('[data-transition-fields="CARRIER_DEPARTED"]')).toHaveCount(0);
    if (fromHub) {
      await expect(form.locator('[name=reference]')).toHaveValue('INT-77');
      await expect(page.locator('[data-wform=readJourney] [name=reference]')).toHaveAttribute('readonly', '');
      await expect(page.locator('[data-wform=confirmTransit]')).toHaveCount(0);
    } else {
      await expect(form.locator('[name=reference]')).toHaveValue('INT-77');
    }
    await form.locator('[name=qr_code]').fill('KB-1');
    await form.locator('[name=confirmed]').check();
    await scan.click();
    await expect(form.locator('[data-w-out]')).toHaveText('REFUS · Étape précédente requise');
    await expect(form.locator('[name=qr_code]')).toHaveValue('KB-1');

    await scan.dblclick();
    if (fromHub) {
      await expect(page.locator('[data-wform=readJourney] [data-w-out]')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
    } else {
      await expect(page.locator('[data-wform=readJourney] [data-w-out]')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
      await expect(page.getByRole('heading', { name: 'Confirmer la réception du dossier', exact: true })).toBeVisible();
      await expect(form).not.toBeVisible();
    }
    expect(writes).toEqual(Array(2).fill({ event_type: fromHub ? 'HUB_HANDOVER' : 'CARRIER_ACCEPTED', qr_code: 'KB-1', confirmed: true }));
    expect(reads).toBe(2);
    if (!fromHub) expect(leases.operations.filter(x => x.operation === 'claim')).toEqual([{path:leasePath,operation:'claim'}]);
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
    if (/^\/dashboards\/(v44\/bridge\/(?:r0|customs|transport|logistics-presentation|post-navigation|mobile)|v43\/shipping\/shipping-(adapter|writer|boot))\.js$/.test(path))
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
  // La liste propose déjà INT-77 : seule l'apparition du manifeste prouve que le dossier est lu et le formulaire redessiné.
  await expect(page.locator('[data-wform=boxScan]')).toBeVisible();
  await expect(form('boxScan').locator('[name=reference]')).toHaveValue('INT-77');
  await expect(form('boxScan').locator('[data-w=boxScan]')).toBeDisabled();
  await page.locator('[data-lease-claim]').click();
  await expect(page.locator('[data-lease-status]')).toHaveText('Pris en charge par vous');
  const submit = async (kind, fields) => {
    // Wait for the post-load projection, not the outgoing secondary tracking form.
    const f = page.locator('[data-v44-transport-primary] [data-wform=' + kind + ']');
    if (kind === 'tracking') {
      await expect(page.getByRole('button', { name: /INT-77 Réceptionné par le transitaire/ })).toBeVisible();
    }
    await expect(f).toBeVisible();
    await expect(f.locator('[name=reference]')).toHaveValue('INT-77');
    for (const [field, value] of Object.entries(fields)) {
      const control = f.locator('[name=' + field + ']');
      if (typeof value === 'boolean') await control.setChecked(value);
      else if (['event_type', 'to_stage'].includes(field)) {
        if (await control.evaluate(node => node.tagName) === 'SELECT') await control.selectOption(value);
        else await expect(control).toHaveValue(value);
      }
      else await control.fill(value);
    }
    await f.locator('[data-w=' + kind + ']').click();
    await expect(page.getByText('Enregistré par le serveur ; lecture rafraîchie.', { exact: true })).toBeVisible();
  };
  const scan = (event_type, proof_ref, sealed = false) => submit('boxScan', { event_type, qr_code: 'KB-1', proof_ref, confirmed: true, ...(sealed ? { container_sealed: true } : {}) });
  const transition = (to_stage, proof_ref) => submit('transition', { to_stage, proof_ref });
  await scan('CARRIER_ACCEPTED', 'P-ACCEPT');
  await transition('forwarder_received', 'P-RECU');
  await scan('CARRIER_LOADED', 'P-LOAD');
  await submit('tracking', { tracking_reference: 'TRACK-77', container_reference: 'CONT-77', bill_of_lading_ref: 'BL-77', proof_ref: 'P-SUIVI' });
  await scan('CARRIER_DEPARTED', 'P-DEPART', true);
  await transition('in_transit', 'P-TRANSIT');
  await transition('arrived', 'P-ARRIVE');
  expect(writes).toEqual([
    { verb: 'box-scan', body: { event_type: 'CARRIER_ACCEPTED', qr_code: 'KB-1', confirmed: true, proof_ref: 'P-ACCEPT' } },
    { verb: 'transition', body: { to_stage: 'forwarder_received', proof_ref: 'P-RECU' } },
    { verb: 'box-scan', body: { event_type: 'CARRIER_LOADED', qr_code: 'KB-1', confirmed: true, proof_ref: 'P-LOAD' } },
    { verb: 'tracking', body: { tracking_reference: 'TRACK-77', container_reference: 'CONT-77', bill_of_lading_ref: 'BL-77', proof_ref: 'P-SUIVI' } },
    { verb: 'box-scan', body: { event_type: 'CARRIER_DEPARTED', qr_code: 'KB-1', confirmed: true, proof_ref: 'P-DEPART', container_sealed: true } },
    { verb: 'transition', body: { to_stage: 'in_transit', proof_ref: 'P-TRANSIT' } },
    { verb: 'transition', body: { to_stage: 'arrived', proof_ref: 'P-ARRIVE' } },
  ]);
  expect(reads).toBe(8);
  expect(leases.operations.filter(x => x.operation === 'claim')).toEqual([{path:leasePath,operation:'claim'}]);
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
    if(/^\/dashboards\/(v44\/bridge\/(?:r0|customs|transport|logistics-presentation|post-navigation|mobile)|v43\/shipping\/shipping-(adapter|writer|boot))\.js$/.test(path))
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
