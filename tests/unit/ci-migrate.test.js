'use strict';


/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
jest.mock('../../db', () => ({
  getClient: jest.fn(),
}));

jest.mock('../../scripts/run-migrations', () => ({
  run: jest.fn(),
  listMigrationFiles: jest.fn(),
}));

const {
  reconcileStructuralBaseline,
  STRUCTURAL_PROBES,
  POST_SNAPSHOT_PROBES,
  reconcilePostSnapshotBaseline,
} = require('../../scripts/ci-migrate');

describe('ci-migrate — structural baseline reconciliation', () => {
  test('keeps migration 110 baselined when the dump contains all sentinels', async () => {
    const client = {
      query: jest.fn().mockResolvedValue({ rows: [{ represented: true }] }),
    };
    const baseline = new Set(['109_previous.sql', '110_catalog_import_audit.sql']);

    const result = await reconcileStructuralBaseline(client, baseline);

    expect(result).not.toBe(baseline);
    expect(result.has('110_catalog_import_audit.sql')).toBe(true);
    expect(client.query).toHaveBeenCalledTimes(1);
  });

  test('removes migration 110 from baseline when the live snapshot is partial', async () => {
    const client = {
      query: jest.fn().mockResolvedValue({ rows: [{ represented: false }] }),
    };
    const baseline = new Set(['109_previous.sql', '110_catalog_import_audit.sql']);

    const result = await reconcileStructuralBaseline(client, baseline);

    expect(result.has('109_previous.sql')).toBe(true);
    expect(result.has('110_catalog_import_audit.sql')).toBe(false);
    expect(baseline.has('110_catalog_import_audit.sql')).toBe(true);
  });

  test('does not query probes for migrations absent from the git baseline', async () => {
    const client = { query: jest.fn() };

    const result = await reconcileStructuralBaseline(client, new Set(['109_previous.sql']));

    expect(result).toEqual(new Set(['109_previous.sql']));
    expect(client.query).not.toHaveBeenCalled();
  });

  test('migration 110 probe checks both altered tables and both audit tables', () => {
    const probeSource = String(STRUCTURAL_PROBES['110_catalog_import_audit.sql']);

    expect(probeSource).toContain('supplier_catalog_imports');
    expect(probeSource).toContain('profile_id');
    expect(probeSource).toContain('batch_findings');
    expect(probeSource).toContain('sourcing_candidates');
    expect(probeSource).toContain('promotion_status');
    expect(probeSource).toContain('supplier_catalog_import_rejections');
    expect(probeSource).toContain('sourcing_candidate_observations');
  });

  test('migration 302 (données) : sonde sur les deux règles du writer, absente ⇒ rejouée', async () => {
    const probe = STRUCTURAL_PROBES['302_canonical_margin_writer_rules.sql'];
    expect(String(probe)).toContain('CANONICAL_MARGIN_WRITER_ENABLED');
    expect(String(probe)).toContain('CANONICAL_MARGIN_WRITE_PROVISIONAL');
    await expect(probe({ query: jest.fn().mockResolvedValue({ rows: [{ ok: false }] }) })).resolves.toBe(false);
    await expect(probe({ query: jest.fn().mockResolvedValue({ rows: [{ ok: true }] }) })).resolves.toBe(true);
  });

  test('migration 517: schema alone cannot certify the seeded commercial glossary', async () => {
    const baseline = new Set(['517_catalog_glossary_simple_sheet.sql']);
    for (const [schema, data, expected] of [[false,false,false],[true,false,false],[true,true,true]]) {
      const query = jest.fn().mockResolvedValueOnce({rows:[{ok:schema}]}).mockResolvedValueOnce({rows:[{ok:data}]});
      const result = await reconcileStructuralBaseline({query}, baseline);
      expect(result.has('517_catalog_glossary_simple_sheet.sql')).toBe(expected);
      expect(query).toHaveBeenCalledTimes(schema ? 2 : 1);
    }
    expect(baseline.has('517_catalog_glossary_simple_sheet.sql')).toBe(true);
  });

  test('migration 225 probe checks the exact supplier PO snapshot structure', () => {
    const probeSource = String(STRUCTURAL_PROBES['225_purchase_orders_exact_supplier_identity.sql']);

    expect(probeSource).toContain('purchase_orders');
    expect(probeSource).toContain('order_item_id');
    expect(probeSource).toContain('product_sku_id');
    expect(probeSource).toContain('supplier_unit_ref');
    expect(probeSource).toContain('supplier_order_identity');
    expect(probeSource).toContain('ux_purchase_orders_order_item_supplier_active');
  });

  test('removes migration 225 from baseline when exact-PO structure is absent', async () => {
    const client = {
      query: jest.fn().mockResolvedValue({ rows: [{ represented: false }] }),
    };
    const baseline = new Set(['225_purchase_orders_exact_supplier_identity.sql']);

    const result = await reconcileStructuralBaseline(client, baseline);

    expect(result.has('225_purchase_orders_exact_supplier_identity.sql')).toBe(false);
  });
  test('migration 423 NOTIFY probe refuses baselining without real database triggers', async () => {
    const probe = STRUCTURAL_PROBES['423_dashboard_refresh_notifications.sql'];
    expect(String(probe)).toContain('notify_dashboard_refresh');
    expect(String(probe)).toContain('dashboard_refresh_after_write');
    expect(String(probe)).toContain('purchase_orders');
    expect(String(probe)).toContain('products');
    expect(String(probe)).toContain('orders');
    await expect(probe({query:jest.fn().mockResolvedValue({rows:[{represented:false}]})})).resolves.toBe(false);
    await expect(probe({query:jest.fn().mockResolvedValue({rows:[{represented:true}]})})).resolves.toBe(true);
    const baseline = new Set(['423_dashboard_refresh_notifications.sql']);
    const reconciled = await reconcileStructuralBaseline(
      {query:jest.fn().mockResolvedValue({rows:[{represented:false}]})}, baseline);
    expect(reconciled.has('423_dashboard_refresh_notifications.sql')).toBe(false);
    expect(baseline.has('423_dashboard_refresh_notifications.sql')).toBe(true);
  });

});

describe('CI snapshot from a feature deployment — 465', () => {
  const migration = '465_hub_box_departure_proof.sql';
  it('requires both the exact JSONB column and validated four-event constraint', () => {
    const source = String(POST_SNAPSHOT_PROBES[migration]);
    for (const token of ['transport_evidence', 'jsonb', 'is_nullable', 'column_default', 'hub_box_custody_scans_event_type_check', 'convalidated', 'pg_get_constraintdef', 'HUB_HANDOVER', 'CARRIER_ACCEPTED', 'CARRIER_LOADED', 'CARRIER_DEPARTED']) expect(source).toContain(token);
  });
  it('recognizes 465 outside the dump commit only on affirmative evidence', async () => {
    const before = new Set(['460_pickup_client_sessions.sql']);
    const client = {query: jest.fn().mockResolvedValue({rows:[{represented:true}]})};
    expect(await reconcilePostSnapshotBaseline(client, before, [migration])).toEqual(new Set([...before, migration]));
    expect(before.has(migration)).toBe(false);
    expect(client.query).toHaveBeenCalledTimes(1);
  });
  it('leaves absent or partial structure pending, even if the git baseline contains 465', async () => {
    const client = {query: jest.fn().mockResolvedValue({rows:[{represented:false}]})};
    expect(await reconcilePostSnapshotBaseline(client, new Set([migration]), [migration])).toEqual(new Set());
    expect(await reconcilePostSnapshotBaseline(client, new Set(), [migration])).toEqual(new Set());
  });
  it('does not inspect or baseline a migration absent from the candidate', async () => {
    const client = {query: jest.fn()};
    expect(await reconcilePostSnapshotBaseline(client, new Set(), [])).toEqual(new Set());
    expect(client.query).not.toHaveBeenCalled();
  });
});
