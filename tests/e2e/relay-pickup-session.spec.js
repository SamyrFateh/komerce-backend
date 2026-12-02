/**
 * @e2e relay-pickup-session.spec.js
 * @feature logistics + dashboard
 * @brief V35 R3 : écran de session de retrait au relais (QR/code client, scan article par article, confirmation globale, annulation), sans montant.
 */
'use strict';
const path = require('path');
const { test, expect } = require('@playwright/test');

const MODULE = path.join(__dirname, '../../public/dashboards/canonical/js/relay-pickup-session.js');

async function mountScreen(page, script) {
  await page.setContent('<main><div id="host"></div></main>');
  await page.addScriptTag({ path: MODULE });
  await page.evaluate(script);
}

// Faux serveur : même contrat que routes/pickup-secret.js (aucune requête réseau réelle).
const SERVER = `
  window.calls = [];
  const orders = [{ id:'o1', reference:'KM-AB12-C01', available:2, scanned:0 }];
  let status = 'ISSUED', used = new Set();
  const fail = (code, httpStatus) => { const e = new Error('Erreur HTTP ' + httpStatus); e.code = code; e.status = httpStatus; throw e; };
  const jsonRequest = async (_f, url, options) => {
    window.calls.push({ url, body: options.body });
    if (url.endsWith('/open')) {
      if (options.body.credential !== 'KPS1_GOOD' && options.body.credential !== 'ABCD2345') fail('PICKUP_SESSION_UNKNOWN', 404);
      if (status !== 'ISSUED') fail('PICKUP_SESSION_ALREADY_USED', 409);
      status = 'OPEN';
      return { sessionId: 's1', orders: orders.map(o => ({ ...o })) };
    }
    if (url.endsWith('/scan')) {
      const code = options.body.code;
      if (code === 'FOREIGN') fail('PICKUP_SESSION_ITEM_OUT_OF_SCOPE', 409);
      if (used.has(code)) fail('PICKUP_SESSION_ITEM_DUPLICATE', 409);
      used.add(code); orders[0].scanned = used.size;
      return { refused: false, orders: orders.map(o => ({ ...o })), scanned: used.size };
    }
    if (url.endsWith('/confirm')) { status = 'CONSUMED'; return { success: true, orders: [{ order_id:'o1', reference:'KM-AB12-C01', units: used.size, partial: used.size < 2 }], needs_new_credential: used.size < 2 }; }
    if (url.endsWith('/cancel')) { status = 'CANCELLED'; used = new Set(); orders[0].scanned = 0; return { cancelled: true }; }
    throw new Error('unexpected ' + url);
  };
  window.screenApi = KomerceRelayPickupSession.mount(document.getElementById('host'), { document, fetch: () => {}, jsonRequest });
`;

test('session de retrait : justificatif, scan avec compteur, refus rouge sans fermer la session, confirmation globale', async ({ page }) => {
  await mountScreen(page, SERVER);
  const feedback = page.locator('[data-pickup-feedback]');
  // Justificatif inconnu : rouge, la zone d'ouverture reste.
  await page.getByLabel('QR ou code de retrait du client').fill('WRONG');
  await page.getByRole('button', { name: 'Ouvrir la session' }).click();
  await expect(feedback).toHaveAttribute('data-tone', 'critical');
  await expect(page.locator('[data-pickup-open-zone]')).toBeVisible();
  // Ouverture par le lecteur (le QR est tapé dans le champ, validé par Entrée).
  await page.getByLabel('QR ou code de retrait du client').fill('KPS1_GOOD');
  await page.getByLabel('QR ou code de retrait du client').press('Enter');
  await expect(page.locator('[data-pickup-active-zone]')).toBeVisible();
  await expect(page.locator('[data-pickup-authorized]')).toHaveText('Retrait autorisé');
  await expect(page.locator('[data-pickup-counter]')).toHaveText('0 / 2 article(s) scanné(s)');
  await expect(page.locator('[data-pickup-scan]')).toBeFocused();
  // Aucun montant ni identité client sur l'écran de session.
  const text = await page.locator('[data-relay-pickup-session]').innerText();
  expect(text).not.toMatch(/KMF|EUR|€|FCFA|XAF|XOF|\d+\s?(?:KM|CM)F/i);
  const scan = page.getByLabel('Scanner un article du client');
  await scan.fill('KQ1_ARTICLE_A'); await scan.press('Enter');
  await expect(page.locator('[data-pickup-counter]')).toHaveText('1 / 2 article(s) scanné(s)');
  await expect(feedback).toHaveAttribute('data-tone', 'success');
  // Refus (autre client/relais) puis doublon : rouge, compteur inchangé, session toujours ouverte, lecteur prêt.
  await scan.fill('FOREIGN'); await scan.press('Enter');
  await expect(feedback).toHaveAttribute('data-tone', 'critical');
  await expect(feedback).toContainText('pas à remettre');
  await scan.fill('KQ1_ARTICLE_A'); await scan.press('Enter');
  await expect(feedback).toContainText('déjà scanné');
  await expect(page.locator('[data-pickup-counter]')).toHaveText('1 / 2 article(s) scanné(s)');
  await expect(scan).toBeFocused();
  // Focus récupérable : un clic ailleurs ne perd pas le lecteur définitivement.
  await page.locator('[data-pickup-counter]').click();
  await expect(scan).toBeFocused();
  await page.locator('[data-pickup-counter]').evaluate(() => document.activeElement.blur());
  await expect(page.locator('[data-pickup-refocus]')).toBeVisible();
  await page.locator('[data-pickup-refocus]').click();
  await expect(scan).toBeFocused();
  // Confirmation globale unique.
  await page.getByRole('button', { name: 'Confirmer la remise' }).click();
  await expect(feedback).toContainText('Remise confirmée · 1 article');
  await expect(feedback).toContainText('nouveau justificatif');
  await expect(page.locator('[data-pickup-open-zone]')).toBeVisible();
  const calls = await page.evaluate(() => window.calls.map(c => c.url.replace('/api/pickup/client-session', '')));
  expect(calls.filter(u => u.endsWith('/confirm'))).toHaveLength(1);
});

test('session de retrait : annulation, retours vert environ 3,5 s et rouge environ 6 s', async ({ page }) => {
  await mountScreen(page, SERVER);
  const timing = await page.evaluate(() => ({ green: KomerceRelayPickupSession.GREEN_MS, red: KomerceRelayPickupSession.RED_MS }));
  expect(timing).toEqual({ green: 3500, red: 6000 });
  await page.getByLabel('QR ou code de retrait du client').fill('ABCD2345');
  await page.getByRole('button', { name: 'Ouvrir la session' }).click();
  await page.getByLabel('Scanner un article du client').fill('KQ1_ARTICLE_B');
  await page.getByLabel('Scanner un article du client').press('Enter');
  await expect(page.locator('[data-pickup-counter]')).toHaveText('1 / 2 article(s) scanné(s)');
  await page.getByRole('button', { name: 'Annuler la session' }).click();
  await expect(page.locator('[data-pickup-feedback]')).toContainText('aucune remise enregistrée');
  await expect(page.locator('[data-pickup-open-zone]')).toBeVisible();
  await expect(page.locator('[data-pickup-active-zone]')).toBeHidden();
  // Le retour vert s'efface après environ 3,5 s (pas avant 3 s).
  await expect(page.locator('[data-pickup-feedback]')).toHaveAttribute('data-tone', 'success');
  await expect(page.locator('[data-pickup-feedback]')).toHaveAttribute('data-tone', 'idle', { timeout: 6000 });
});

test('V42 remise : scans rapides sérialisés, confirmation et annulation bloquées pendant les contrôles',async({page})=>{
  await mountScreen(page,`
    window.calls=[];window.releases=[];
    let scanned=0;
    const orders=()=>[{reference:'K-TEST',available:2,scanned}];
    const jsonRequest=async(_f,url,options)=>{
      window.calls.push(url.split('/').pop());
      if(url.endsWith('/open'))return {sessionId:'s1',orders:orders()};
      if(url.endsWith('/scan')){
        await new Promise(resolve=>window.releases.push(resolve));
        scanned++;
        return {orders:orders()};
      }
      if(url.endsWith('/confirm'))return {orders:[{units:scanned}],needs_new_credential:false};
      throw Error('unexpected');
    };
    KomerceRelayPickupSession.mount(document.getElementById('host'),{document,fetch:()=>{},jsonRequest});
  `);
  const credential=page.locator('[data-pickup-credential]');
  await credential.fill('TEST');await credential.press('Enter');
  const scan=page.locator('[data-pickup-scan]');
  await scan.fill('A');await scan.press('Enter');
  await scan.fill('B');await scan.press('Enter');
  await expect(page.getByRole('button',{name:'Confirmer la remise'})).toBeDisabled();
  await expect(page.getByRole('button',{name:'Annuler la session'})).toBeDisabled();
  expect(await page.evaluate(()=>window.calls)).toEqual(['open','scan']);
  await page.evaluate(()=>window.releases.shift()());
  await expect.poll(()=>page.evaluate(()=>window.calls)).toEqual(['open','scan','scan']);
  await expect(page.getByRole('button',{name:'Confirmer la remise'})).toBeDisabled();
  await page.evaluate(()=>window.releases.shift()());
  await expect(page.locator('[data-pickup-counter]')).toHaveText('2 / 2 article(s) scanné(s)');
  await expect(page.getByRole('button',{name:'Confirmer la remise'})).toBeEnabled();
  await page.getByRole('button',{name:'Confirmer la remise'}).click();
  await expect(page.locator('[data-pickup-open-zone]')).toBeVisible();
  expect(await page.evaluate(()=>window.calls)).toEqual(['open','scan','scan','confirm']);
});
