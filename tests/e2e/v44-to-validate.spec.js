/**
 * @e2e v44-to-validate.spec.js
 * @feature dashboard
 * @brief V44 : la Direction valide une fiche simple, le responsable de marché fixe son prix et publie.
 */
'use strict';
const { test, expect } = require('@playwright/test');
const { join } = require('node:path');
const base = join(__dirname, '../../public/dashboards/v44/bridge');

async function open(page, answers, mount) {
  await page.setContent('<main><div id="host"></div></main>');
  await page.addStyleTag({ path: join(base, 'transaction-forms.css') });
  await page.addScriptTag({ path: join(base, 'to-validate.js') });
  await page.evaluate(async ({ answers, mount }) => {
    window.writes = []; window.catalogue = [];
    window.fetch = async (url, o = {}) => {
      const body = typeof o.body === 'string' ? JSON.parse(o.body) : null;
      if (body && !url.endsWith('price-preview')) { window.writes.push([o.method, url.split('/api/')[1], body]); window.done = !url.endsWith('local-price'); }
      const key = Object.keys(answers).sort((a, b) => b.length - a.length).find(k => url.includes(k));
      if (o.body instanceof FormData) window.sent = Object.fromEntries([...new Set(o.body.keys())].map(k => [k, o.body.getAll(k).map(v => (v instanceof File ? v.name : v))]));
      let out = window.done && answers.after ? answers.after : answers[key] || { ok: true };
      if (url.endsWith('price-preview')) out = { currency: 'XAF', variable_cost_local: 3800, contribution_local: body.amount - 3800, minimum_safe_price_local: 5300, below_variable: body.amount <= 3800, requires_market_gate: body.amount < 5300, can_proceed: body.amount > 3800 };
      return { ok: true, status: 200, json: async () => structuredClone(out) };
    };
    await window.V44ToValidate[mount](document.getElementById('host'), { market: 'CM', onCatalogue: v => window.catalogue.push(v) });
  }, { answers, mount });
}
const pic = { key: 'sun', label: 'Marche au soleil', icon: 'M0 0h1' };

test('Direction : photo retirée, rayon et vérification exigés, prix seulement conseillés', async ({ page }) => {
  await open(page, {
    '/to-validate/KPR-1': { product_ref: 'KPR-1', source_title: 'Solar light', name: 'Lampe solaire', sure: true, facts: [pic], fact_options: [pic, { key: 'gift', label: 'À offrir', icon: 'M0 0h1' }],
      photos: [{ id: 'a', url: 'data:,', text: false }, { id: 'b', url: 'data:,', text: true }], category: null, subcategory: null,
      categories: [{ key: 'maison', label: 'Maison', subcategories: [{ key: 'deco', label: 'Déco' }] }], supplier: { name: 'CJ', automatic: true }, choices: [], blockers: [], only_market: null,
      checks: ['Deux variantes portent le même nom.'], proofs: null, shelf_origin: null,
      technical: [{ label: 'Codes SKU', value: '1 à la validation', status: 'COMPUTED', origin: 'créés par Komerce' }, { label: 'Poids', value: null, status: 'MISSING', origin: null }],
      prices: [{ market: 'CM', name: 'Cameroun', currency: 'XAF', amount: 6654 }] },
    '/to-validate?view': { counts: { todo: 1, done: 0, rejected: 0 }, items: [{ product_ref: 'KPR-1' }] },
    after: { counts: { todo: 0, done: 1, rejected: 0 }, items: [] },
  }, 'mount');
  await expect(page.getByText('1 gardée sur 2')).toBeVisible();
  await expect(page.locator('.tv-prices input')).toHaveCount(0);
  await expect(page.getByText('Données techniques · inconnu : poids')).toBeVisible();
  await expect(page.getByText('Deux variantes portent le même nom.')).toBeVisible();
  await page.getByRole('button', { name: 'Valider la fiche' }).click();
  await expect(page.locator('.tv-status')).toHaveText('Cochez la vérification des photos.');
  await page.getByLabel('Rayon').selectOption('maison|deco');
  await page.getByLabel(/photos gardées/).check();
  await page.getByRole('button', { name: 'Valider la fiche' }).click();
  await expect(page.getByText('Tout est traité')).toBeVisible();
  const writes = await page.evaluate(() => window.writes);
  expect(writes).toHaveLength(1);
  expect(writes[0][2]).toMatchObject({ name: 'Lampe solaire', facts: ['sun'], category: 'maison', subcategory: 'deco', removed_photos: ['b'], photos_without_text: true });
});

test('Responsable : à perte interdit, prix risqué signalé, puis publié', async ({ page }) => {
  await open(page, {
    'price_state=undecided': { ready_to_sell: { pagination: { total: 1 }, items: [{ product_id: 'p1', product_ref: 'KPR-1', product_name: 'Lampe solaire', image_url: null, can_approve: true, decision_state: { key: 'REVIEW' }, proposed_price: { amount: 6653.3, currency: 'XAF' } }] } },
    after: { ready_to_sell: { pagination: { total: 0 }, items: [] } },
  }, 'mountMarket');
  const publish = page.getByRole('button', { name: 'Publier', exact: true });
  await expect(page.locator('.tv-verdict')).toContainText('Il vous reste');
  await page.getByLabel(/Votre prix/).fill('3000');
  await expect(page.locator('.tv-verdict')).toContainText('À perte');
  await expect(publish).toBeDisabled();
  await page.getByLabel(/Votre prix/).fill('4500');
  await expect(page.locator('.tv-verdict')).toContainText('Prix risqué');
  await page.getByLabel(/Votre prix/).fill('7 500');
  await expect(publish).toBeEnabled();
  await publish.click();
  await expect(page.getByText('Tout est publié')).toBeVisible();
  const writes = await page.evaluate(() => window.writes);
  expect(writes.map(w => w[1].split('/').pop())).toEqual(['local-price', 'activate']);
  expect(writes[0][2].amount).toBe(7500);
});

const FORM = { currencies: ['XAF'], suppliers: [{ id: 's1', name: 'Atelier Baba' }], shelves: [{ category: 'maison', category_label: 'Maison', subcategory: 'deco', label: 'Déco' }, { category: 'mode', category_label: 'Mode', subcategory: 'femme', label: 'Femme' }] };
const image = name => ({ name, mimeType: 'image/png', buffer: Buffer.from(name) });

test('Produit local : rayon et dessins proposés, nouveau vendeur, variantes, plusieurs photos et justificatifs', async ({ page }) => {
  await open(page, {
    'local-products/form': FORM,
    'local-products/suggest': { shelf: { category: 'maison', subcategory: 'deco', origin: 'glossaire' }, facts: [pic] },
    'price_state=undecided': { ready_to_sell: { pagination: { total: 0 }, items: [] } },
    'local-products': { ok: true, result: { status: 'TO_APPROVE' } },
  }, 'mountMarket');
  await page.getByRole('button', { name: '+ Produit local' }).click();
  await page.locator('[data-files=photos]').setInputFiles([image('a.png'), image('b.png')]);
  await page.locator('[data-files=photos]').setInputFiles([image('c.png')]);
  await page.getByRole('button', { name: 'Retirer b.png' }).click();
  await page.locator('[data-files=proofs]').setInputFiles([image('recu.png')]);
  await page.getByLabel('Nom pour le client').fill('Lampe solaire');
  await expect(page.getByText('Rayon proposé par Komerce (glossaire).')).toBeVisible();
  await expect(page.locator('.tv-facts').getByText('Marche au soleil')).toBeVisible();
  await expect(page.getByLabel('Rayon')).toHaveValue('maison|deco');
  await page.getByLabel(/Prix d’achat/).fill('4 000');
  await page.getByRole('button', { name: '+ Plusieurs tailles ou couleurs' }).click();
  await expect(page.getByLabel('Nombre de pièces achetées')).toBeHidden();
  await page.getByLabel('Taille ou couleur').fill('Rouge');
  await page.getByLabel('Pièces', { exact: true }).fill('6');
  await expect(page.getByLabel('Nom du vendeur')).toBeHidden();
  await page.getByLabel('Acheté à').selectOption('');
  await page.getByLabel('Nom du vendeur').fill('Marché central');
  await page.getByRole('button', { name: 'Envoyer à la Direction' }).click();
  await expect(page.getByText(/Envoyé à la Direction/)).toBeVisible();
  expect(await page.evaluate(() => window.sent)).toEqual({ photos: ['a.png', 'c.png'], proofs: ['recu.png'], name: ['Lampe solaire'], price: ['4000'], supplier_name: ['Marché central'], category: ['maison'], subcategory: ['deco'], variants: ['[{"label":"Rouge","quantity":6}]'] });
});

test('Produit local : rien en stock avant le comptage, publication fermée jusque-là', async ({ page }) => {
  await open(page, {
    'local-products/form': FORM,
    'price_state=undecided': { ready_to_sell: { pagination: { total: 1 }, items: [{ product_id: 'p1', product_ref: 'KPR-1', product_name: 'Panier', can_approve: true, decision_state: { key: 'REVIEW' }, proposed_price: { amount: 6654, currency: 'XAF' } }] } },
    'local-products/p1': { stock: null, relais: [{ id: 'r1', name: 'Relais Akwa' }], offers: [{ id: 'o1', supplier: 'Atelier Baba', quantity_available: 6, label: null }] },
  }, 'mountMarket');
  await expect(page.getByText('Atelier Baba annonce 6 pièces. Rien n’est encore en stock : comptez-les au relais.')).toBeVisible();
  await expect(page.locator('.tv-verdict')).toContainText('Il vous reste');
  await expect(page.getByRole('button', { name: 'Publier', exact: true })).toBeDisabled();
  await expect(page.getByLabel('Où sont-elles ?')).toHaveValue('r1');
});
