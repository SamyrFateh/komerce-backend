/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const fs = require('fs');
const path = require('path');
const V35 = require('../../scripts/recette/canonical/v35-pickup-session');

const dbWith = (lines, labels, local) => ({
  query: jest.fn(async (sql) => {
    if (/FROM order_items oi JOIN parcel_items/.test(sql)) return { rows: lines };
    if (/FROM product_sku_physical_codes/.test(sql)) return { rows: local };
    if (/FROM hub_scan_labels l/.test(sql)) return { rows: labels };
    return { rows: [] };
  }),
});

describe('gestes de la session de retrait V35 partagés par les étapes de retrait', () => {
  test('import : un QR d’étiquette par unité attestée non remise', async () => {
    const db = dbWith([{ order_item_id: 'i1', sku_id: 's1', source: 'IMPORT', remaining: 2 }], [{ qr_value: 'KQ1_A' }, { qr_value: 'KQ1_B' }], []);
    await expect(V35.scanCodesForOrder(db, 'o1')).resolves.toEqual(['KQ1_A', 'KQ1_B']);
  });
  test('stock local : le code physique du SKU, un scan par unité', async () => {
    const db = dbWith([{ order_item_id: 'i1', sku_id: 's1', source: 'LOCAL_STOCK', remaining: 3 }], [], [{ code: 'SKU-123' }]);
    await expect(V35.scanCodesForOrder(db, 'o1')).resolves.toEqual(['SKU-123', 'SKU-123', 'SKU-123']);
  });
  test('prérequis manquants : étiquettes ou code SKU absents, jamais inventés', async () => {
    await expect(V35.scanCodesForOrder(dbWith([{ order_item_id: 'i1', sku_id: 's1', source: 'IMPORT', remaining: 2 }], [{ qr_value: 'KQ1_A' }], []), 'o1'))
      .rejects.toThrow('PREREQ_MISSING_ARTICLE_LABELS');
    await expect(V35.scanCodesForOrder(dbWith([{ order_item_id: 'i1', sku_id: 's1', source: 'LOCAL_STOCK', remaining: 1 }], [], []), 'o1'))
      .rejects.toThrow('PREREQ_MISSING_LOCAL_SKU_PHYSICAL_CODE');
  });
  test('seules les 4 routes de session sont autorisées en écriture', () => {
    for (const p of ['/api/pickup/client-session/open', '/api/pickup/client-session/0b8f1c2e-1111-4222-8333-444455556666/scan']) expect(V35.SESSION_WRITE.test(p)).toBe(true);
    for (const p of ['/api/scans/collect', '/api/pickup/client-session/credential']) expect(V35.SESSION_WRITE.test(p)).toBe(false);
  });
  test('les étapes de retrait passent par la session, plus par le comptoir de code unique', () => {
    const read = (f) => fs.readFileSync(path.join(__dirname, '../..', f), 'utf8');
    for (const f of ['scripts/recette/g6-canonical-client-pickup-chromium.js', 'scripts/recette/g6-local-client-pickup-chromium.js', 'scripts/recette/g6-negative-n09-remise-chromium.js', 'scripts/recette/g6-negative-n23-n24-chromium.js']) {
      expect(read(f)).toContain('v35-pickup-session');
    }
    expect(read('scripts/recette/g6-canonical-client-pickup-chromium.js')).toMatch(/relaySession\(browser,token/);
    expect(read('scripts/recette/g6-local-client-pickup-chromium.js')).not.toMatch(/relay\(browser/);
  });
});
