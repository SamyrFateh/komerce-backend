'use strict';

/** @test-kind unit @test-runner jest @test-requires none */

const mockListSources = jest.fn();
const mockRequireSource = jest.fn();
const mockRunSourceImportNow = jest.fn();
const mockSetSourceActive = jest.fn();
const mockSetCapability = jest.fn();
const mockHasRuntimeCertification = jest.fn();

jest.mock('../../db', () => ({ query: jest.fn() }));
jest.mock('../../services/sourcing-analysis', () => ({}));
jest.mock('../../services/sourcing-mutations', () => ({}));
jest.mock('../../services/sourcing-candidate-actions', () => ({}));
jest.mock('../../services/sourcing-import-dispatch', () => ({}));
jest.mock('../../services/sourcing-source-autopilot', () => ({
  listSources: (...args) => mockListSources(...args),
  requireSource: (...args) => mockRequireSource(...args),
  runSourceImportNow: (...args) => mockRunSourceImportNow(...args),
  setSourceActive: (...args) => mockSetSourceActive(...args),
}));
jest.mock('../../services/sourcing-provider-control-policy', () => ({
  setCapability: (...args) => mockSetCapability(...args),
  hasRuntimeCertification: (...args) => mockHasRuntimeCertification(...args),
}));
jest.mock('../../services/suppliers/catalog-import-orchestrator', () => ({}));
jest.mock('../../services/partner-admin-service', () => ({}));

const workspace = require('../../services/sourcing-workspace');

test('source prête = switch autopilot réellement activable', () => {
  const projected = workspace.projectSourceControl({
    source_ref:'api:aliexpress',
    label:'AliExpress',
    status:'active',
    autopilot_enabled:false,
    runtime_enabled:true,
    connector_ready:true, credential_status:'valid',
    discovery_ready:true,
    discovery_enabled:true,
    sync_enabled:true,
    import_enabled:true,
    production_enabled:true,
    production_runtime_certified:true,
    last_capture_at:'2026-09-29T07:00:00Z',
  });
  expect(projected).toMatchObject({
    source_ref:'api:aliexpress',
    autopilot_enabled:false,
    autopilot_ready:true,
    blocker:null,
    capabilities:{ discovery:true, sync:true, import:true, production:true },
  });
});

test('source sans preuve production reste prépar-able au clic mais pas encore autopilot-ready', () => {
  const projected = workspace.projectSourceControl({
    source_ref:'api:cj',
    label:'CJ',
    status:'active',
    autopilot_enabled:false,
    runtime_enabled:true,
    connector_ready:true, credential_status:'valid',
    discovery_ready:true,
    discovery_enabled:true,
    sync_enabled:true,
    import_enabled:true,
    production_enabled:true,
    production_runtime_certified:false,
  });
  expect(projected.autopilot_ready).toBe(false);
  expect(projected.activation_ready).toBe(true);
  expect(projected.blocker).toBe('Préparation automatique requise');
  expect(projected.preparation_required).toContain('Certification runtime');
});

test('projection cockpit lit seulement les contrôles source nécessaires', async () => {
  mockListSources.mockResolvedValue([{
    source_ref:'api:aliexpress',
    label:'AliExpress',
    status:'active',
    autopilot_enabled:true,
    runtime_enabled:true,
    connector_ready:true, credential_status:'valid',
    discovery_ready:true,
    discovery_enabled:true,
    sync_enabled:true,
    import_enabled:true,
    production_enabled:true,
    production_runtime_certified:true,
  }]);
  const rows = await workspace.listSourceControls();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ label:'AliExpress', autopilot_enabled:true, autopilot_ready:true });
});


test('ON refuse une source non certifiée : aucune préparation, aucun import, aucune activation', async () => {
  mockRequireSource.mockResolvedValue({ source_ref:'api:aliexpress', status:'active', production_certified_at:null });
  mockHasRuntimeCertification.mockReturnValue(false);

  await expect(workspace.activateSourceAutopilot('api:aliexpress', { id:'admin-1', role:'admin' }))
    .rejects.toMatchObject({ status:409, code:'sourcing_source_not_certified' });
  expect(mockSetCapability).not.toHaveBeenCalled();
  expect(mockRunSourceImportNow).not.toHaveBeenCalled();
  expect(mockSetSourceActive).not.toHaveBeenCalled();
});

test('ON sur une source certifiée : active et lance un passage, sans ouvrir de capacité', async () => {
  mockRequireSource.mockResolvedValue({ source_ref:'api:aliexpress', status:'active' });
  mockHasRuntimeCertification.mockReturnValue(true);
  mockSetSourceActive.mockResolvedValue({ source_ref:'api:aliexpress', autopilot_enabled:true });

  await expect(workspace.activateSourceAutopilot('api:aliexpress', { id:'admin-1' }))
    .resolves.toMatchObject({ autopilot_enabled:true });
  expect(mockSetSourceActive).toHaveBeenCalledWith('api:aliexpress', true, { runNow:true });
  expect(mockSetCapability).not.toHaveBeenCalled();
});

test('préparer : un vrai blocker runtime/connecteur reste fail-closed', async () => {
  mockListSources.mockResolvedValue([{
    source_ref:'api:aliexpress', label:'AliExpress', status:'active', autopilot_enabled:false, runtime_enabled:true,
    connector_ready:false, connector_reason:'Credentials fournisseur absents', discovery_ready:true,
  }]);
  await expect(workspace.prepareSourceForCertification('api:aliexpress', { id:'admin-1' }))
    .rejects.toMatchObject({ status:409, code:'sourcing_source_activation_blocked', message:'Credentials fournisseur absents' });
  expect(mockSetCapability).not.toHaveBeenCalled();
  expect(mockRunSourceImportNow).not.toHaveBeenCalled();
});

test('préparer : ouvre les capacités, certifie un vrai import puis autorise Production, automatique OFF', async () => {
  mockListSources.mockResolvedValue([{
    source_ref:'api:aliexpress', label:'AliExpress', status:'active', autopilot_enabled:false, runtime_enabled:true,
    connector_ready:true, credential_status:'valid', discovery_ready:true, connection_test_status:'ok',
    discovery_enabled:false, sync_enabled:false, import_enabled:false, production_enabled:false, production_runtime_certified:false,
  }]);
  mockRequireSource.mockResolvedValue({ source_ref:'api:aliexpress', status:'active', production_enabled:false });
  mockHasRuntimeCertification.mockReturnValue(false);
  mockRunSourceImportNow.mockResolvedValue({ status:'certified', source_ref:'api:aliexpress', run_ref:'KIR-000005' });

  const actor = { id:'admin-1', role:'admin' };
  await expect(workspace.prepareSourceForCertification('api:aliexpress', actor))
    .resolves.toMatchObject({ autopilot_enabled:false, certification_run:{ run_ref:'KIR-000005' } });
  expect(mockSetCapability.mock.calls.map(call => call[1])).toEqual(['discovery','sync','import','production']);
  expect(mockSetSourceActive).not.toHaveBeenCalled();
});
