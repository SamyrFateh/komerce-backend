/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 */
'use strict';
const URL_OK = /^postgres(?:ql)?:\/\/[^/]*@(?:localhost|127\.0\.0\.1)(?::\d+)?\/[a-z0-9_]*test/i.test(process.env.TEST_DATABASE_URL || '');
const suite = URL_OK ? describe : describe.skip;
if (URL_OK) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

suite('registre fournisseurs unique — PostgreSQL', () => {
  const tag = 'Registre test ' + Date.now().toString(36);
  let db; let registry; let supplier;
  beforeAll(() => { db = require('../../db'); registry = require('../../services/supplier-registry-service'); });
  afterAll(async () => { await db.query('DELETE FROM suppliers WHERE name LIKE $1', [tag + '%']); await db.pool?.end?.(); });

  test('créé ici, visible par les achats ; homonyme refusé ; API refusée', async () => {
    supplier = await registry.createSupplier({ name: `  ${tag}  `, platform: 'whatsapp', contact_name: 'Ali', lead_time_days: 3 }, null);
    expect(supplier).toMatchObject({ name: tag, acquisition: 'MANUAL', lead_time_days: 3, is_active: true });
    const { rows } = await db.query('SELECT name, auto_order FROM suppliers WHERE id = $1', [supplier.supplier_id]);
    expect(rows).toEqual([{ name: tag, auto_order: false }]);
    await expect(registry.createSupplier({ name: tag.toUpperCase(), platform: 'local' })).rejects.toMatchObject({ code: 'supplier_name_exists' });
    await expect(registry.createSupplier({ name: tag + ' X', platform: 'cj' })).rejects.toMatchObject({ code: 'supplier_platform_manual_only' });
  });

  test('modifier : seuls les champs fournis changent ; valeurs invalides refusées sans écriture', async () => {
    await expect(registry.updateSupplier(supplier.supplier_id, { contact_phone: '+971 555 0101' })).resolves.toMatchObject({ contact_phone: '+971 555 0101', contact_name: 'Ali' });
    await expect(registry.updateSupplier(supplier.supplier_id, { lead_time_days: -1 })).rejects.toMatchObject({ code: 'supplier_lead_time_invalid' });
    await expect(registry.updateSupplier(supplier.supplier_id, { contact_email: 'faux' })).rejects.toMatchObject({ code: 'supplier_email_invalid' });
    await expect(registry.updateSupplier(supplier.supplier_id, { name: '' })).rejects.toMatchObject({ code: 'supplier_name_required' });
    await expect(registry.updateSupplier(supplier.supplier_id, {})).rejects.toMatchObject({ code: 'supplier_update_empty' });
  });

  test('désactiver puis réactiver ; la fiche système du Hub est intouchable', async () => {
    await expect(registry.setSupplierActive(supplier.supplier_id, false)).resolves.toMatchObject({ is_active: false });
    await expect(registry.setSupplierActive(supplier.supplier_id, true)).resolves.toMatchObject({ is_active: true });
    const hub = (await registry.listSuppliers()).find(row => row.system === 'central_hub');
    if (hub) {
      await expect(registry.updateSupplier(hub.supplier_id, { contact_name: 'X' })).rejects.toMatchObject({ code: 'supplier_system_immutable' });
      await expect(registry.setSupplierActive(hub.supplier_id, false)).rejects.toMatchObject({ code: 'supplier_system_immutable' });
    }
  });

  test('fiche : offres vides puis lecture réelle ; identifiant inconnu ou invalide refusé', async () => {
    await expect(registry.getSupplier(supplier.supplier_id)).resolves.toMatchObject({ scope: 'supplier_registry', offers: [], offers_truncated: false });
    await expect(registry.getSupplier('x')).rejects.toMatchObject({ code: 'supplier_id_invalid' });
    await expect(registry.getSupplier('00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ status: 404 });
    const mapped = (await registry.listSuppliers()).find(row => row.products_count > 0);
    if (mapped) {
      const { offers } = await registry.getSupplier(mapped.supplier_id);
      expect(offers.length).toBeGreaterThan(0);
      expect(['SKU_REQUIRED', 'TO_CONFIRM', 'TO_APPROVE', 'TO_RENEW', 'EXPIRED', 'ORDERABLE', 'API_MANAGED']).toContain(offers[0].state);
    }
  });
});
