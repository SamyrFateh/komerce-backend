/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
jest.mock('../../services/hub-physical-codes', () => ({ resolvePhysicalCode: jest.fn() }));
const codes = require('../../services/hub-physical-codes');
const { isManualProof, verifyScannedPhysicalCode } = require('../../services/hub-physical-proof');

const fail = (code, message) => { const e = new Error(message || code); e.code = code; throw e; };
const allocation = { purchase_order_id: 'po1', product_sku_id: 's1' };
const args = { allocation, code: 'x', fail, invalidCode: 'I', mismatchCode: 'M' };

describe('hub-physical-proof', () => {
  test('MANUAL exige une référence de preuve de 6 caractères minimum', () => {
    expect(isManualProof('MANUAL', 'abcdef')).toBe(true);
    expect(isManualProof('MANUAL', '  abc  ')).toBe(false);
    expect(isManualProof('MANUAL', null)).toBe(false);
    expect(isManualProof('SCAN', 'abcdef')).toBe(false);
  });
  test('scan confirmé du bon SKU : retourne le code', async () => {
    codes.resolvePhysicalCode.mockResolvedValue({ confirmed: true, product_sku_id: 's1', code: 'C1' });
    await expect(verifyScannedPhysicalCode({}, args)).resolves.toBe('C1');
  });
  test('code inconnu : invalidCode ; SKU différent : mismatchCode', async () => {
    codes.resolvePhysicalCode.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'UNKNOWN' }));
    await expect(verifyScannedPhysicalCode({}, args)).rejects.toMatchObject({ code: 'I' });
    codes.resolvePhysicalCode.mockResolvedValueOnce({ confirmed: true, product_sku_id: 's2', code: 'C1' });
    await expect(verifyScannedPhysicalCode({}, args)).rejects.toMatchObject({ code: 'M' });
  });
});
