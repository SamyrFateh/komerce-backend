/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const { evaluateQualifiedSupplierOffer } = require('../../services/catalog-qualified-supplier-offer');

const supplierId = '11111111-1111-4111-8111-111111111111';
const unit = {
  supplier_sku: 'SKU-1', supplier_unit_ref: 'U1',
  supplier_order_identity: { provider: 'local', version: 1, payload: { supplier_id: supplierId, supplier_sku: 'SKU-1' } },
  purchase_price: 10, currency: 'EUR', stock_available: 5,
};
function row(overrides = {}, units = [unit]) {
  return {
    source_supplier_id: supplierId, source_supplier_active: true,
    source_supplier_deleted_at: null, source_supplier_system_key: null,
    source_supplier_platform: 'local',
    normalized_source_contract: { schema_version: '2', supplier_product_id: 'P1', sellable_units: units },
    ...overrides,
  };
}
describe('qualification catalogue : vendeur et unité commerciale exacts', () => {
  test('offre réelle complète', () => {
    expect(evaluateQualifiedSupplierOffer(row())).toEqual([]);
  });
  test.each([
    [{ source_supplier_id: null }, 'qualified_supplier_required'],
    [{ source_supplier_active: false }, 'qualified_supplier_required'],
    [{ source_supplier_deleted_at: '2026-12-01T00:00:00Z' }, 'qualified_supplier_required'],
    [{ source_supplier_system_key: 'central_hub' }, 'qualified_supplier_required'],
    [{ source_supplier_platform: 'unknown' }, 'qualified_supplier_platform_required'],
  ])('refuse le fournisseur non qualifié %j', (overrides, reason) => {
    expect(evaluateQualifiedSupplierOffer(row(overrides))).toContain(reason);
  });
  test.each([
    [{ supplier_sku: null }, 'qualified_supplier_unit_ref_required'],
    [{ supplier_unit_ref: null }, 'qualified_supplier_unit_ref_required'],
    [{ supplier_order_identity: null }, 'qualified_supplier_identity_required'],
    [{ supplier_order_identity: { provider: 'cj', version: 1, payload: { supplier_id: supplierId } } }, 'qualified_supplier_identity_mismatch'],
    [{ supplier_order_identity: { provider: 'local', version: 1, payload: { supplier_id: 'other' } } }, 'qualified_supplier_identity_supplier_mismatch'],
    [{ purchase_price: null }, 'qualified_supplier_cost_required'],
    [{ currency: null }, 'qualified_supplier_currency_required'],
    [{ stock_available: null }, 'qualified_supplier_availability_required'],
  ])('refuse une unité incomplète %j', (overrides, reason) => {
    expect(evaluateQualifiedSupplierOffer(row({}, [{ ...unit, ...overrides }]))).toContain(reason);
  });
  test('refuse le doublon de référence', () => {
    expect(evaluateQualifiedSupplierOffer(row({}, [unit, { ...unit }]))).toContain('qualified_supplier_unit_ambiguous');
  });
  test('stock fournisseur zéro est un fait, pas une disponibilité inventée', () => {
    expect(evaluateQualifiedSupplierOffer(row({}, [{ ...unit, stock_available: 0 }]))).toEqual([]);
  });
});
