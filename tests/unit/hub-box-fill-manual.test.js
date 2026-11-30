/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
// V35 : le remplissage KOMBOX accepte SCAN (lecteur) ou MANUAL (alias tapé au clavier) ; MANUAL exige une preuve >= 6 caractères
// et reste lié à la même étiquette article (une étiquette = une unité, jamais deux fois).
jest.mock('../../services/hub-combox-destination-guard', () => ({ checkBoxDestination: jest.fn().mockResolvedValue(null) }));
jest.mock('../../services/hub-opaque-labels', () => ({
  resolveLabel: jest.fn().mockResolvedValue({ target_type: 'ARTICLE', allocation_id: 'al1', product_sku_id: 'sku1', label_id: 'lab1' }),
}));
const { moveAllocationQuantity } = require('../../services/hub-physical-identity');

function executor({ used = false } = {}) {
  const writes = [];
  const query = jest.fn(async (sql, params) => {
    if (/FROM hub_physical_units\s+WHERE id = ANY/.test(sql)) {
      return { rows: [
        { id: 'box1', state: 'RECEIVED', unit_type: 'MARKET_PARCEL', market_id: 'm1' },
        { id: 'src1', state: 'RECEIVED', unit_type: 'SUPPLIER_PACKAGE', market_id: 'm1' },
      ] };
    }
    if (/FROM hub_purchase_allocations WHERE id = \$1/.test(sql)) {
      return { rows: [{ id: 'al1', order_id: 'o1', market_id: 'm1', product_sku_id: 'sku1', purchase_order_id: 'po1' }] };
    }
    if (/AS qr_required/.test(sql)) return { rows: [{ qr_required: true }] };
    if (/FROM hub_scan_label_box_scans WHERE label_id/.test(sql)) return { rows: used ? [{ '?column?': 1 }] : [] };
    if (/FROM hub_physical_unit_placements\s+WHERE physical_unit_id = \$1/.test(sql)) {
      return { rows: [{ id: 'pl1', quantity: 3, evidence_method: 'MANUAL', evidence_code: null, evidence_ref: 'reception' }] };
    }
    if (/INSERT INTO hub_physical_unit_placements/.test(sql) || /INSERT INTO hub_scan_label_box_scans/.test(sql)) writes.push({ sql, params });
    return { rows: [] };
  });
  return { query, writes };
}
const base = { fromUnitId: 'src1', toUnitId: 'box1', allocationId: 'al1', quantity: 1, operationType: 'REPACK', actorId: 'agent1' };

describe('remplissage KOMBOX : preuve MANUAL (alias saisi au clavier)', () => {
  test('MANUAL avec alias et preuve de 6 caractères : placement MANUAL, étiquette consommée', async () => {
    const ex = executor();
    await moveAllocationQuantity(ex, { ...base, evidenceMethod: 'MANUAL', evidenceCode: 'abcd2345', evidenceRef: 'saisie clavier' });
    const placement = ex.writes.find((w) => /hub_physical_unit_placements/.test(w.sql) && w.params[0] === 'box1');
    expect(placement.params.slice(6)).toEqual(['MANUAL', 'ABCD2345', 'saisie clavier']);
    expect(ex.writes.some((w) => /hub_scan_label_box_scans/.test(w.sql) && w.params[0] === 'lab1')).toBe(true);
  });

  test('MANUAL avec preuve de moins de 6 caractères : refusé, rien n’est écrit', async () => {
    const ex = executor();
    await expect(moveAllocationQuantity(ex, { ...base, evidenceMethod: 'MANUAL', evidenceCode: 'ABCD2345', evidenceRef: 'court' }))
      .rejects.toMatchObject({ code: 'HUB_BOX_ARTICLE_QR_REQUIRED' });
    expect(ex.writes).toHaveLength(0);
  });

  test('MANUAL sans preuve, ou méthode absente : refusé', async () => {
    for (const evidence of [{ evidenceMethod: 'MANUAL', evidenceCode: 'ABCD2345' }, {}]) {
      await expect(moveAllocationQuantity(executor(), { ...base, ...evidence })).rejects.toMatchObject({ code: 'HUB_BOX_ARTICLE_QR_REQUIRED' });
    }
  });

  test('MANUAL ne contourne ni le format de l’alias ni l’unicité de l’étiquette ni une quantité > 1', async () => {
    await expect(moveAllocationQuantity(executor(), { ...base, evidenceMethod: 'MANUAL', evidenceCode: 'sku-lot-1', evidenceRef: 'saisie clavier' }))
      .rejects.toMatchObject({ code: 'HUB_BOX_ARTICLE_QR_REQUIRED' });
    await expect(moveAllocationQuantity(executor({ used: true }), { ...base, evidenceMethod: 'MANUAL', evidenceCode: 'ABCD2345', evidenceRef: 'saisie clavier' }))
      .rejects.toMatchObject({ code: 'HUB_BOX_ITEM_LABEL_ALREADY_USED' });
    await expect(moveAllocationQuantity(executor(), { ...base, quantity: 2, evidenceMethod: 'MANUAL', evidenceCode: 'ABCD2345', evidenceRef: 'saisie clavier' }))
      .rejects.toMatchObject({ code: 'HUB_BOX_SCAN_ONE_ITEM_PER_OPERATION' });
  });

  test('SCAN reste inchangé : placement SCAN sans référence de preuve', async () => {
    const ex = executor();
    await moveAllocationQuantity(ex, { ...base, evidenceMethod: 'SCAN', evidenceCode: 'ABCD2345' });
    const placement = ex.writes.find((w) => /hub_physical_unit_placements/.test(w.sql) && w.params[0] === 'box1');
    expect(placement.params.slice(6)).toEqual(['SCAN', 'ABCD2345', null]);
  });
});
