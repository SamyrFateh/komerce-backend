'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const ui = require('../../public/dashboards/v44/bridge/human-supplier-qualification.js');
const { readQualificationOptions } = require('../../services/sourcing-human-supplier-qualification-read');

const SUP = '11111111-1111-4111-8111-111111111111';
const png = { type: 'image/png', size: 1000 };
const ok = { supplier_id: SUP, unit: JSON.stringify(['PRD-1', 'SKU-1']), supplier_price: '12.5', currency: 'EUR', stock_available: '40', note: '' };

describe('écran V44 — qualifier un fournisseur humain', () => {
  test('validation : tout est requis, devise explicite, preuve image bornée', () => {
    expect(ui.validate(ok, png)).toEqual([]);
    expect(ui.validate({ ...ok, currency: '' }, png)).toContain('Choisissez la devise du fournisseur.');
    expect(ui.validate(ok, null).join()).toMatch(/preuve/i);
    expect(ui.validate(ok, { type: 'application/pdf', size: 10 }).join()).toMatch(/Preuve/);
    expect(ui.validate(ok, { type: 'image/png', size: 6 * 1024 * 1024 }).join()).toMatch(/5 Mo/);
    expect(ui.validate({ ...ok, supplier_price: '0' }, png).join()).toMatch(/Prix/);
    expect(ui.validate({ ...ok, stock_available: '-1' }, png).join()).toMatch(/Disponibilité/);
  });
  test('formulaire : champs whitelistés, aucun identifiant interne ni URL de preuve', () => {
    const seen = [];
    class FD { append(k, v) { seen.push(k); } }
    ui.buildFormData({ ...ok, note: 'devis' }, png, FD);
    expect(seen.sort()).toEqual(['currency', 'note', 'product_ref', 'proof', 'sku', 'stock_available', 'supplier_id', 'supplier_price']);
  });
  test('succès uniquement si la relecture serveur confirme l’unité qualifiée', () => {
    const reread = (qualified) => ({ scope: 'human_supplier_qualification', units: [{ product_ref: 'PRD-1', sku: 'SKU-1', qualified }] });
    expect(ui.verifiedByReread(reread(true), ok.unit)).toBe(true);
    expect(ui.verifiedByReread(reread(false), ok.unit)).toBe(false);
    expect(ui.verifiedByReread({ scope: 'autre', units: [] }, ok.unit)).toBe(false);
  });
  test('messages d’erreur métier lisibles', () => {
    expect(ui.errorText({ code: 'HUMAN_QUALIFICATION_SUPPLIER_MAPPING_REQUIRED' }, 409)).toMatch(/rattaché/);
    expect(ui.errorText({}, 500)).toMatch(/500/);
  });
});

describe('lecture des choix (service)', () => {
  test('fournisseurs humains puis unités rattachées avec état qualifié', async () => {
    const q = { query: jest.fn()
      .mockResolvedValueOnce({ rows: [{ id: SUP, name: 'Fourn', platform: 'whatsapp' }] })
      .mockResolvedValueOnce({ rows: [
        { product_ref: 'PRD-1', name: 'P', sku: 'S1', variant_combo: { couleur: 'rouge' }, identity_provider: 'whatsapp', identity_supplier: SUP },
        { product_ref: 'PRD-1', name: 'P', sku: 'S2', variant_combo: null, identity_provider: null, identity_supplier: null }] }) };
    const out = await readQualificationOptions({ supplier_id: SUP }, q);
    expect(out.suppliers).toEqual([{ supplier_id: SUP, name: 'Fourn', provider: 'whatsapp', recipe: false }]);
    expect(out.units.map(u => [u.sku, u.qualified, u.option_label])).toEqual([['S1', true, 'couleur : rouge'], ['S2', false, null]]);
  });
  test('fournisseur non humain : aucune unité', async () => {
    const q = { query: jest.fn().mockResolvedValueOnce({ rows: [] }) };
    expect(await readQualificationOptions({ supplier_id: SUP }, q)).toMatchObject({ units: [], supplier_error: 'supplier_not_human' });
  });
});
