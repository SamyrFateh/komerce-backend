'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const { buildExecutionKey, persistSupplierFulfillment } = require('../../services/suppliers/supplier-fulfillment-persistence');
test('canonical key binds exact execution order and supplier unit', () => {
  expect(buildExecutionKey({supplierExecutionOrderId:' PO-1 ', supplierUnitRef:' VID-2 '})).toBe('fulfillment:PO-1:VID-2');
  expect(buildExecutionKey({supplierExecutionOrderId:'PO-2', supplierUnitRef:'VID-2'})).not.toBe('fulfillment:PO-1:VID-2');
});
test.each([[{},'SUPPLIER_EXECUTION_ORDER_ID_REQUIRED'],[{supplierExecutionOrderId:'PO-1',supplierUnitRef:' '},'SUPPLIER_FULFILLMENT_UNIT_REF_REQUIRED']])('rejects incomplete key %j', (input, code) => {
  expect(() => buildExecutionKey(input)).toThrow(code);
});
test('requires a caller-owned database client', async () => {
  await expect(persistSupplierFulfillment(null)).rejects.toThrow('SUPPLIER_FULFILLMENT_DB_CLIENT_REQUIRED');
});
