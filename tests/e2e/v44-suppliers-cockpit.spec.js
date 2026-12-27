/**
 * @e2e v44-suppliers-cockpit.spec.js
 * @feature dashboard
 * @brief V44 Fournisseurs : liste, création, fiche et confirmation d'offre ouverte depuis la variante concernée.
 */
'use strict';
const { test, expect } = require('@playwright/test');
const { join } = require('node:path');
const base = join(__dirname, '../../public/dashboards');
const ID = '7f0f2c1e-0d58-4c55-9f0b-0a6c1f3f1a11';

async function open(page, options = {}) {
  await page.setContent('<main><div id="host"></div></main>');
  await page.addStyleTag({ path: join(base, 'v43/v43.css') });
  await page.addStyleTag({ path: join(base, 'v44/bridge/transaction-forms.css') });
  await page.addScriptTag({ path: join(base, 'v44/bridge/human-supplier-qualification.js') });
  await page.addScriptTag({ path: join(base, 'v44/bridge/suppliers-cockpit.js') });
  await page.evaluate(async ({ ID, options }) => {
    const s = (id, name, more) => ({ supplier_id: id, name, platform: 'local', acquisition: 'MANUAL', contact_name: 'Ali', contact_phone: null, contact_email: null, lead_time_days: 2, notes: null, is_active: true, recipe: false, system: null, products_count: 1, ...more });
    const db = [s(ID, 'Maison Deira'), s('b', 'CJ', { platform: 'cj', acquisition: 'API' }), s('c', 'E2E-HUB-V1-1-SUP-A', { recipe: true })];
    const offer = { product_ref: 'KPR-1', product_name: 'Robe wax', sku: 'ROBE-M', option_label: 'M', supplier_sku: 'D-1', price: 42, currency: 'AED', stock_available: null, proof_url: null, state: 'TO_CONFIRM', reason: null };
    window.writes = [];
    const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => structuredClone(body) });
    window.fetch = async (url, o = {}) => {
      if (o.method === 'POST') { window.writes.push(Object.fromEntries([...o.body].filter(([k]) => k !== 'proof'))); offer.state = 'TO_APPROVE'; return json({ ok: true, result: {} }); }
      return json({ scope: 'human_supplier_qualification', currencies: ['AED', 'XAF'], suppliers: [{ supplier_id: ID, name: 'Maison Deira', provider: 'local', recipe: false }],
        units: url.includes('supplier_id=') ? [{ product_ref: 'KPR-1', product_name: 'Robe wax', sku: 'ROBE-M', option_label: 'M', qualified: offer.state !== 'TO_CONFIRM' }, { product_ref: 'KPR-1', product_name: 'Robe wax', sku: 'ROBE-L', option_label: 'L', qualified: false }] : [] });
    };
    await window.V44SuppliersCockpit.mount(document.getElementById('host'), { actor: 'actor-1', isAdmin: true, ...options, request: async (url, o = {}) => {
      if (o.method === 'POST') {
        const body = JSON.parse(o.body); window.writes.push([url.split('/sourcing')[1], body]);
        if (body.name === 'CJ') return json({ error: 'Un fournisseur porte déjà ce nom' }, 409);
        const row = s('d', body.name, { ...body, products_count: 0 }); db.push(row); return json({ ok: true, result: row }, 201);
      }
      const id = url.split('/suppliers/')[1];
      return id ? json({ scope: 'supplier_registry', supplier: db.find(x => x.supplier_id === id), offers: id === ID ? [offer] : [], offers_truncated: false }) : json({ scope: 'supplier_registry', suppliers: db });
    } });
  }, { ID, options });
}

test('liste : recettes masquées, recherche, homonyme refusé, création puis fiche', async ({ page }) => {
  await open(page);
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await page.getByLabel('Rechercher un fournisseur').fill('deira');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await page.getByRole('button', { name: '+ Nouveau fournisseur' }).click();
  await page.getByLabel('Nom', { exact: true }).fill('CJ');
  await page.getByRole('button', { name: 'Créer le fournisseur' }).click();
  await expect(page.getByText('Un fournisseur porte déjà ce nom')).toBeVisible();
  await page.getByLabel('Nom', { exact: true }).fill('Atelier Test');
  await page.getByRole('button', { name: 'Créer le fournisseur' }).click();
  await expect(page.getByRole('heading', { name: 'Atelier Test' })).toBeVisible();
  await expect(page.getByText('Aucun produit rattaché.')).toBeVisible();
});

test('confirmer une offre depuis sa variante : fournisseur et variante déjà fixés, preuve exigée', async ({ page }) => {
  await open(page);
  page.on('dialog', d => d.accept());
  await page.getByRole('button', { name: 'Maison Deira' }).click();
  await page.getByRole('button', { name: 'Confirmer l’offre' }).click();
  await expect(page.locator('[data-human-supplier-qualification] select').nth(0)).toBeDisabled();
  await expect(page.locator('[data-human-supplier-qualification] select').nth(1)).toBeDisabled();
  await expect(page.locator('[data-human-supplier-qualification] select').nth(1)).toHaveValue('["KPR-1","ROBE-M"]');
  await page.getByLabel('Prix d’achat par pièce').fill('9500');
  await page.locator('[data-human-supplier-qualification] select').nth(2).selectOption('XAF');
  await page.getByLabel('Disponibilité confirmée (quantité)').fill('14');
  await page.getByRole('button', { name: 'Confirmer cette offre' }).click();
  await expect(page.getByText(/La preuve .* est obligatoire/)).toBeVisible();
  expect(await page.evaluate(() => window.writes)).toEqual([]);
  await page.locator('input[type=file]').setInputFiles({ name: 'facture.png', mimeType: 'image/png', buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]) });
  await page.getByRole('button', { name: 'Confirmer cette offre' }).click();
  await expect(page.getByText('Offre confirmée. Il reste à l’approuver.')).toBeVisible();
  await expect(page.getByText('À approuver')).toBeVisible();
  expect(await page.evaluate(() => window.writes)).toEqual([expect.objectContaining({ sku: 'ROBE-M', currency: 'XAF', supplier_price: '9500', stock_available: '14' })]);
});

test('sans autorité : lecture seule ; téléphone sans débordement', async ({ page }) => {
  await open(page, { actor: null, isAdmin: false });
  await expect(page.getByRole('button', { name: '+ Nouveau fournisseur' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Maison Deira' }).click();
  await expect(page.getByRole('button', { name: /Confirmer|Modifier|Désactiver/ })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test('responsable : ajouter, confirmer, approuver puis réceptionner une offre locale, sans PO', async ({ page }) => {
  await page.setContent('<main><div id="host"></div></main>');
  await page.addStyleTag({ path: join(base, 'v43/v43.css') });
  await page.addStyleTag({ path: join(base, 'v44/bridge/transaction-forms.css') });
  await page.addScriptTag({ path: join(base, 'v44/bridge/suppliers-cockpit.js') });
  page.on('dialog', d => d.accept());
  await page.evaluate(async () => {
    const supplier = { supplier_id: 's1', name: 'Maison Poto-Poto', platform: 'local', acquisition: 'MANUAL', managed_by_market: 'CG', local_markets: [], is_active: true, editable: true, recipe: false, products_count: 0 };
    let offer = null; window.writes = [];
    if (!window.crypto.randomUUID) window.crypto.randomUUID = () => 'k';
    const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => structuredClone(body) });
    const call = async (url, o = {}) => {
      if (o.method === 'POST') {
        const body = JSON.parse(o.body); window.writes.push([url.replace('/api/market-delegation/markets/CG', ''), body]);
        if (url.endsWith('/products')) offer = { circuit: 'LOCAL', market: 'CG', local_offer_id: 'o1', product_id: 'p1', sku_id: body.sku_id, product_name: 'Robe wax', option_label: 'M', sku: 'R-M', supplier_sku: body.supplier_sku, state: 'TO_CONFIRM', product_active: true };
        if (url.endsWith('/confirm')) Object.assign(offer, { price: body.unit_price, currency: body.currency, stock_available: body.quantity_available, proof_ref: body.proof_ref, state: 'TO_APPROVE' });
        if (url.endsWith('/approve')) offer.state = 'ORDERABLE';
        return json({ ok: true, result: {} }, 201);
      }
      if (url.includes('supplier-products')) return json({ scope: 'supplier_registry', products: [{ product_ref: 'KPR-1', product_name: 'Robe wax', sku_id: 'sku-m', sku: 'R-M', option_label: 'M' }] });
      return json({ scope: 'supplier_registry', currency: 'XAF', suppliers: [supplier], supplier, offers: offer ? [offer] : [], relais: [{ id: 'r1', name: 'Brazzaville Centre' }] });
    };
    window.fetch = call;
    await window.V44SuppliersCockpit.mount(document.getElementById('host'), { market: 'CG', actor: 'market', request: call });
  });
  await expect(page.getByRole('heading', { name: 'Fournisseurs locaux · Congo' })).toBeVisible();
  await page.getByRole('button', { name: 'Maison Poto-Poto' }).click();
  await page.getByRole('button', { name: '+ Ajouter un produit' }).click();
  await expect(page.getByRole('button', { name: /^Créer/ })).toHaveCount(0);
  await page.getByRole('button', { name: /^Rattacher/ }).click();
  await page.getByLabel('Nom, référence ou SKU').fill('robe');
  await page.getByRole('button', { name: 'Choisir' }).click();
  await page.getByLabel('Référence chez le fournisseur').fill('PP-M');
  await page.getByRole('button', { name: 'Rattacher', exact: true }).click();
  await page.getByRole('button', { name: 'Confirmer l’offre' }).click();
  await page.getByRole('button', { name: 'Confirmer', exact: true }).click();
  await expect(page.getByText('Indiquez un prix supérieur à 0.')).toBeVisible();
  await page.getByLabel('Prix d’achat par pièce').fill('9500');
  await page.getByLabel('Quantité disponible').fill('14');
  await page.getByLabel('Facture, bon ou devis').fill('Facture 1');
  await page.getByRole('button', { name: 'Confirmer', exact: true }).click();
  await page.getByRole('button', { name: 'Approuver' }).click();
  await expect(page.getByText('Commandable')).toBeVisible();
  await page.getByRole('button', { name: 'Déclarer une réception' }).click();
  await page.getByLabel('Pièces reçues').fill('14');
  await page.locator('select[name=relais_id]').selectOption('r1');
  await page.getByRole('button', { name: 'Enregistrer la réception' }).click();
  await expect(page.getByText('14 pièce(s) ajoutée(s) au stock local')).toBeVisible();
  const writes = await page.evaluate(() => window.writes);
  expect(writes.map(([url]) => url)).toEqual(['/suppliers/s1/products', '/supplier-offers/o1/confirm', '/supplier-offers/o1/approve', '/api/markets/CG/local-stock/receipts']);
  expect(writes[1][1]).toMatchObject({ unit_price: 9500, currency: 'XAF', quantity_available: 14 });
  expect(writes[3][1]).toMatchObject({ sku_id: 'sku-m', local_offer_id: 'o1', qty_received: 14, relais_id: 'r1' });
  await page.setViewportSize({ width: 390, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
