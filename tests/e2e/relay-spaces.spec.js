/**
 * @e2e relay-spaces.spec.js
 * @feature logistics + dashboard
 * @brief V35 R2 : scan KOMBOX en lecture (contenu attendu et repère avant tout scan article), En attente et Historique en lecture seule, recherche limitée aux lignes du relais.
 */
'use strict';
const path = require('path');
const { test, expect } = require('@playwright/test');

const MODULE = path.join(__dirname, '../../public/dashboards/canonical/js/relay-spaces.js');
const SHIPMENTS = {
  shipments: [
    { reference: 'INT-KM-1', stage: 'hub_ready', receivable: true, boxes: [{ reference: 'G6-KOMBOX-1', orders: [
      { reference: 'KM-AB12-C01', items: [{ product: 'Chaise', expected: 2, missing: 1, received: null }] }] }] },
    { reference: 'INT-KM-0', stage: 'relay_received', receivable: false, boxes: [{ reference: 'G6-KOMBOX-0', orders: [] }] },
  ],
};

test('KOMBOX scannée : contenu attendu et repère affichés en lecture seule, erreur rouge si inconnue', async ({ page }) => {
  await page.setContent('<main><div id="host"></div></main>');
  await page.addScriptTag({ path: MODULE });
  await page.evaluate(() => {
    window.calls = [];
    const jsonRequest = async (_f, url, options) => {
      window.calls.push({ url, method: (options && options.method) || 'GET' });
      if (url.includes('code=UNKNOWN')) { const e = new Error('x'); e.code = 'RELAY_BOX_NOT_FOUND'; throw e; }
      return { ok: true, shipment_reference: 'INT-KM-1', box_reference: 'G6-KOMBOX-1',
        items: [{ order_item_id: 'i1', product: 'Chaise', expected_in_box: 2, repere: 'K', attested: false }] };
    };
    KomerceRelaySpaces.mountBoxReader(document.getElementById('host'), { document, fetch: () => {}, jsonRequest, endpoint: s => '/api/x/' + s });
  });
  const scan = page.getByLabel('Scanner la KOMBOX à réceptionner');
  await scan.fill('KQ1_BOX'); await scan.press('Enter');
  await expect(page.locator('[data-relay-box-result]')).toContainText('G6-KOMBOX-1');
  await expect(page.locator('[data-relay-repere]')).toHaveText('K');
  await expect(page.locator('[data-relay-box-item]')).toContainText('Chaise');
  await expect(page.locator('[data-relay-box-item]')).toContainText('À contrôler');
  await expect(page.locator('[data-relay-box-summary]')).toContainText('2Articles attendus');
  await expect(page.locator('[data-relay-box-summary]')).toContainText('Non disponibleRéception attestée');
  await scan.fill('UNKNOWN'); await scan.press('Enter');
  await expect(page.locator('[data-relay-box-result]')).toContainText('KOMBOX introuvable pour ce relais');
  // Lecture seule : uniquement des GET, aucun champ d'écriture.
  const methods = await page.evaluate(() => window.calls.map(c => c.method));
  expect(methods.every(m => m === 'GET')).toBe(true);
});

test('En attente et Historique en lecture seule ; la recherche ne filtre que les lignes chargées', async ({ page }) => {
  await page.setContent('<main id="root"><input id="q" type="search"><section id="p"></section><section id="h"></section></main>');
  await page.addScriptTag({ path: MODULE });
  await page.evaluate(shipments => {
    const s = KomerceRelaySpaces;
    s.renderPending(document.getElementById('p'), document, shipments, null);
    s.renderHistory(document.getElementById('h'), document, shipments, 'KM');
    s.bindSearch(document.getElementById('root'), document.getElementById('q'));
  }, SHIPMENTS);
  await expect(page.locator('[data-relay-pending-row]')).toHaveCount(1);
  await expect(page.locator('[data-relay-pending-row]')).toContainText('KM-AB12-C01');
  await expect(page.locator('#p button, #p input, #h button, #h input')).toHaveCount(0);
  await expect(page.locator('[data-relay-history-row]')).toHaveCount(1);
  await expect(page.locator('[data-relay-history-row]')).toContainText('INT-KM-0');
  await page.locator('#q').fill('zzz');
  await expect(page.locator('[data-relay-pending-row]')).toBeHidden();
  await page.locator('#q').fill('ab12');
  await expect(page.locator('[data-relay-pending-row]')).toBeVisible();
});

test('deux scans rapprochés : seule la dernière KOMBOX reste affichée et le rouge disparaît au prochain scan valide',async({page})=>{
  await page.setContent('<main id="host"></main>');
  await page.addScriptTag({path:MODULE});
  await page.evaluate(()=>{
    let delayed;
    window.finishOld=()=>delayed({box_reference:'ANCIENNE',items:[]});
    const jsonRequest=async(_fetch,url)=>{
      if(url.includes('code=OLD'))return new Promise(resolve=>{delayed=resolve;});
      if(url.includes('code=BAD'))throw Error('refus');
      return {box_reference:'NOUVELLE',items:[{order_item_id:'x',product:'Produit',expected_in_box:3,attested:true,received:2}]};
    };
    KomerceRelaySpaces.mountBoxReader(document.getElementById('host'),{document,fetch:()=>{},jsonRequest,endpoint:s=>s});
  });
  const scan=page.locator('[data-relay-box-scan]'),result=page.locator('[data-relay-box-result]');
  await scan.fill('OLD');await scan.press('Enter');
  await scan.fill('NEW');await scan.press('Enter');
  await expect(result).toContainText('NOUVELLE');
  await page.evaluate(()=>window.finishOld());
  await expect(result).not.toContainText('ANCIENNE');
  await expect(result).toContainText('Réception attestée avec écart · 2 / 3');
  await scan.fill('BAD');await scan.press('Enter');
  await expect(result).toHaveAttribute('data-tone','critical');
  await scan.fill('NEW');await scan.press('Enter');
  await expect(result).not.toHaveAttribute('data-tone','critical');
});

test('le lecteur transmet uniquement la dernière lecture et respecte un contrôle en cours',async({page})=>{
  await page.setContent('<main id="host"></main>');
  await page.addScriptTag({path:MODULE});
  await page.evaluate(()=>{
    window.reads=[];window.locked=false;
    KomerceRelaySpaces.mountBoxReader(document.getElementById('host'),{document,fetch:()=>{},
      jsonRequest:async()=>({box_reference:'BOX-A',items:[{order_item_id:'a',expected_in_box:1,attested:false}]}),
      endpoint:s=>s,beforeRead:()=>!window.locked,onRead:out=>window.reads.push(out.box_reference)});
  });
  const input=page.locator('[data-relay-box-scan]');
  await input.fill('BOX-A');await input.press('Enter');
  await expect.poll(()=>page.evaluate(()=>window.reads)).toEqual(['BOX-A']);
  await page.evaluate(()=>{window.locked=true;});
  await input.fill('BOX-B');await input.press('Enter');
  expect(await page.evaluate(()=>window.reads)).toEqual(['BOX-A']);
});
