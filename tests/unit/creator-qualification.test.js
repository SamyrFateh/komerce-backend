/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Visa Créateur : autorité de marché, fiche conforme, activation sur produit approuvé, retrait motivé.
 */
'use strict';
const mockDb = { query: jest.fn(), withTransaction: jest.fn(work => work(mockDb)) };
const mockAuthorize = jest.fn();
jest.mock('../../db', () => mockDb);
jest.mock('../../services/market-supplier-service', () => ({ authorize: (...a) => mockAuthorize(...a) }));
const service = require('../../services/creator-qualification-service');

const ID = '11111111-2222-4333-8444-555555555555', actor = { actorUserId: 'lead', marketCode: 'KM' };
const rows = (...list) => list.forEach(r => mockDb.query.mockResolvedValueOnce({ rows: r }));
beforeAll(() => { process.env.CREATOR_PROFILE_ENABLED = 'true'; });
afterAll(() => { delete process.env.CREATOR_PROFILE_ENABLED; });
beforeEach(() => { mockDb.query.mockReset(); mockAuthorize.mockReset().mockResolvedValue({ market_id: 'm-km' }); });

test('sans autorité de marché, aucun geste ne touche la base', async () => {
  mockAuthorize.mockRejectedValue(Object.assign(new Error('non'), { status: 403 }));
  for (const call of [() => service.checkDraft(actor, ID, ID), () => service.activate(actor, 'P1'), () => service.revoke(actor, ID, 'x')]) {
    await expect(call()).rejects.toMatchObject({ status: 403 });
  }
  expect(mockDb.query).not.toHaveBeenCalled();
});

test('fiche : refusée si elle ne cite pas le fournisseur du créateur dans ce marché', async () => {
  rows([{ creator_user_id: 'c1' }]);
  expect(await service.checkDraft(actor, ID, ID)).toEqual({ draftId: ID, creatorUserId: 'c1', supplierId: ID, marketId: 'm-km' });
  expect(mockDb.query.mock.calls[0][1]).toEqual([ID, ID, 'm-km']);
  rows([]);
  await expect(service.checkDraft(actor, ID, ID)).rejects.toMatchObject({ code: 'creator_draft_mismatch' });
  await expect(service.checkDraft(actor, 'x', ID)).rejects.toMatchObject({ code: 'creator_draft_mismatch' });
});

test('demande : en attente, et rejouée sans doublon', async () => {
  const checked = { creatorUserId: 'c1', supplierId: 's1', marketId: 'm-km' };
  rows([{ id: 'q1', status: 'PENDING' }]);
  expect(await service.request(actor, checked, 'P1')).toEqual({ id: 'q1', status: 'PENDING' });
  rows([], [{ id: 'q1', status: 'ACTIVE' }]);
  expect(await service.request(actor, checked, 'P1')).toEqual({ id: 'q1', status: 'ACTIVE' });
  rows([], []);
  expect(await service.request(actor, checked, undefined)).toBeNull();
});

test('activation : seulement une ligne en attente sur un produit approuvé, sous verrou', async () => {
  rows([]);
  expect(await service.activate(actor, 'P1')).toBeNull();
  expect(mockDb.query).toHaveBeenCalledTimes(1);
  expect(mockDb.query.mock.calls[0][0]).toMatch(/lifecycle_status = 'active'[\s\S]*FOR UPDATE OF q/);
  rows([{ id: 'q1' }], [{ id: 'q1', status: 'ACTIVE' }]);
  expect(await service.activate(actor, 'P1')).toEqual({ id: 'q1', status: 'ACTIVE' });
  rows([{ id: 'q1' }], []);
  expect(await service.activate(actor, 'P1')).toBeNull();
});

test('retrait : motif obligatoire, limité au marché', async () => {
  await expect(service.revoke(actor, ID, ' ')).rejects.toMatchObject({ code: 'creator_qualification_reason_required' });
  rows([{ id: ID, status: 'REVOKED' }]);
  expect(await service.revoke(actor, ID, 'faux atelier')).toEqual({ id: ID, status: 'REVOKED' });
  expect(mockDb.query.mock.calls[0][1]).toEqual([ID, 'm-km', 'lead', 'faux atelier']);
  rows([]);
  await expect(service.revoke(actor, ID, 'x')).rejects.toMatchObject({ status: 404 });
  await expect(service.revoke(actor, 'x', 'x')).rejects.toMatchObject({ status: 404 });
});

test('drapeau fermé : ni demande ni activation ; auto-visa refusé', async () => {
  rows([{ creator_user_id: 'lead' }]);
  await expect(service.checkDraft(actor, ID, ID)).rejects.toMatchObject({ code: 'creator_self_approval' });
  delete process.env.CREATOR_PROFILE_ENABLED; mockDb.query.mockClear();
  expect(await service.checkDraft(actor, ID, ID)).toBeNull();
  expect(await service.activate(actor, 'P1')).toBeNull();
  await expect(service.resume(actor, { draftId: ID, supplierId: ID, productRef: 'P1' })).rejects.toMatchObject({ code: 'creator_profile_closed' });
  expect(mockDb.query).not.toHaveBeenCalled();
  process.env.CREATOR_PROFILE_ENABLED = 'true';
});

test('reprise : le produit existant, seulement s’il vient du fournisseur', async () => {
  rows([{ creator_user_id: 'c1' }], []);
  await expect(service.resume(actor, { draftId: ID, supplierId: ID, productRef: 'P1' })).rejects.toMatchObject({ code: 'creator_product_mismatch' });
  rows([{ creator_user_id: 'c1' }], [{}], [{ id: 'q1', status: 'PENDING' }]);
  expect(await service.resume(actor, { draftId: ID, supplierId: ID, productRef: 'P1' })).toEqual({ id: 'q1', status: 'PENDING' });
});
