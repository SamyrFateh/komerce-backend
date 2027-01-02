/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Fiches commencées : droits vérifiés avant tout fichier, refus lisibles, vidéo stockée nettoyée en cas d'échec.
 */
'use strict';

const express = require('express');
const request = require('supertest');

const mockDb = { query: jest.fn(), withTransaction: jest.fn(work => work(mockDb)) };
const mockStorage = { uploadProductVideo: jest.fn(), deleteProductImage: jest.fn() };
const mockRights = { sourcing: false, grant: false, market: null };
jest.mock('../../db', () => mockDb);
jest.mock('../../services/product-media-storage', () => mockStorage);
jest.mock('../../services/hub-authorization-service', () => ({ hasGrant: async () => mockRights.grant }));
jest.mock('../../middleware/require-sourcing-global-authority', () => ({ hasSourcingGlobalAuthority: async () => mockRights.sourcing }));
jest.mock('../../services/market-supplier-service', () => ({ authorize: async (_c, a) => { if (mockRights.market !== a.marketCode) throw Object.assign(new Error('non'), { status: 403 }); } }));
jest.mock('../../services/product-sheet-service', () => ({ CENTRAL_CURRENCIES: ['AED', 'EUR'] }));
jest.mock('../../middleware/auth', () => ({ authenticate: (req, _res, next) => { req.user = { id: 'u1', role: 'agent' }; next(); } }));

const drafts = require('../../services/product-sheet-draft-service');
const ID = '11111111-2222-4333-8444-555555555555', user = { id: 'u1', role: 'agent' };
const MARKETS = [{ id: 'm-cg', code: 'CG', name: 'Congo', currency: 'XAF' }, { id: 'm-km', code: 'KM', name: 'Comores', currency: 'KMF' }];
const app = express().use(express.json()).use('/d', require('../../routes/product-sheet-drafts')).use((e, _q, res, _n) => res.status(500).json({ error: e.message }));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
let state;

beforeEach(() => {
  Object.assign(mockRights, { sourcing: false, grant: true, market: null });
  state = { draft: { id: ID, payload: { fields: { name: 'Kasaka' } }, revision: 3, market_code: null }, files: [], writes: [] };
  mockDb.withTransaction.mockImplementation(work => work(mockDb));
  mockDb.query.mockImplementation(async (sql, params) => {
    if (/FROM markets/.test(sql)) return { rows: MARKETS };
    if (/^(INSERT|UPDATE|DELETE)/.test(sql.trim())) state.writes.push([sql.trim().split(/\s+/).slice(0, 3).join(' '), params]);
    if (/^INSERT INTO product_sheet_drafts/.test(sql)) return { rows: state.draft ? [] : [{ revision: 1 }] };
    if (/^UPDATE product_sheet_drafts/.test(sql)) return { rows: [{ revision: 4 }] };
    if (/COUNT\(\*\)/.test(sql)) return { rows: [{ id: ID, name: 'Kasaka', destination: 'HUB' }] };
    if (/FROM product_sheet_drafts d/.test(sql)) return { rows: state.draft ? [state.draft] : [] };
    return { rows: state.files };
  });
  mockStorage.uploadProductVideo.mockResolvedValue({ url: 'https://ik/v.mp4', fileId: 'v1' });
  mockStorage.deleteProductImage.mockResolvedValue();
});

const body = more => ({ fields: { name: 'Kasaka' }, variants: {}, ...more });

test('les sorties disent qui peut finir, et l’adresse de création qui va avec', async () => {
  const keys = async () => (await request(app).get('/d/destinations')).body.destinations.map(d => [d.key, d.can_finish, d.base]);
  const cg = '/api/market-delegation/markets/CG/local-products', km = cg.replace('CG', 'KM');
  expect(await keys()).toEqual([['HUB', true, '/api/hub-station/product-sheet'], ['CG', false, cg], ['KM', false, km]]);
  mockRights.sourcing = true;
  expect((await keys())[0]).toEqual(['HUB', true, '/api/admin/workspaces/catalog/product-sheet']);
  Object.assign(mockRights, { sourcing: false, grant: false, market: 'CG' });
  expect(await keys()).toEqual([['HUB', false, '/api/hub-station/product-sheet'], ['CG', true, cg]]);
});

test('sans droit de créer : tout est refusé, et aucun fichier n’est reçu', async () => {
  Object.assign(mockRights, { grant: false });
  const call = request(app);
  for (const answer of [await call.get('/d'), await call.get(`/d/${ID}`), await call.post(`/d/${ID}`).send(body()), await call.delete(`/d/${ID}`), await call.get(`/d/${ID}/files/n1`), await call.post(`/d/${ID}/files/n1`).attach('image', PNG, 'a.png')])
    expect([answer.status, answer.body.code]).toEqual([403, 'sheet_draft_forbidden']);
  expect(state.writes).toEqual([]);
});

test('création, version suivante, conflit, sortie interdite et saisie illisible', async () => {
  const save = more => request(app).post(`/d/${ID}`).send(body(more));
  expect((await save({ revision: 3 })).body).toEqual({ id: ID, revision: 4 });
  expect((await save({ revision: 2 })).status).toBe(409);
  expect((await save({ destination: 'XX' })).status).toBe(403);
  expect((await request(app).post(`/d/${ID}`).send({ fields: { name: 12 }, variants: {} })).status).toBe(422);
  await expect(drafts.save(user, ID, body({ variants: { x: 'y'.repeat(210000) } }))).rejects.toMatchObject({ status: 413 });
  await expect(drafts.save(user, 'pas-un-id', body())).rejects.toMatchObject({ status: 422 });
  state.draft = null;
  expect((await save({ destination: 'CG' })).body).toEqual({ id: ID, revision: 1 });
  expect(state.writes.at(-1)[1][1]).toBe('m-cg');
  expect((await request(app).get(`/d/${ID}`)).status).toBe(404);
});

test('fichiers : photo reçue et rendue en privé, limite tenue, vidéo effacée du stockage si l’enregistrement échoue', async () => {
  expect((await request(app).post(`/d/${ID}/files/n1`).attach('image', PNG, 'a.png')).body).toEqual({ ok: true });
  state.files = [{ file_name: 'a.png', mime_type: 'image/png', content: PNG }];
  const back = await request(app).get(`/d/${ID}/files/n1`);
  expect([back.headers['content-type'], back.headers['cache-control'], back.body.equals(PNG)]).toEqual(['image/png', 'private, no-store', true]);
  expect((await request(app).post(`/d/${ID}/files/video`).attach('image', PNG, 'a.png')).status).toBe(422);
  state.files = Array.from({ length: 36 }, (_, i) => ({ file_key: `n${i}` }));
  const mp4 = Buffer.concat([Buffer.alloc(4), Buffer.from('ftypisom'), Buffer.alloc(8)]);
  expect((await request(app).post(`/d/${ID}/video`).attach('video', mp4, 'v.mp4')).status).toBe(422);
  expect(mockStorage.deleteProductImage).toHaveBeenCalledWith('v1');
  state.files = [{ file_name: 'v.mp4', mime_type: 'video/mp4', content: null, storage_url: 'https://ik/v.mp4' }];
  await expect(drafts.readFile(user, ID, 'video', async () => ({ ok: false }))).rejects.toMatchObject({ status: 502 });
  state.files = [];
  expect((await request(app).get(`/d/${ID}/files/n9`)).status).toBe(404);
});

test('supprimer un fichier ou toute la fiche ; une panne imprévue reste une erreur serveur', async () => {
  state.files = [{ storage_file_id: 'v1' }];
  expect((await request(app).delete(`/d/${ID}/files/n1`)).body).toEqual({ ok: true });
  expect(state.writes.map(w => w[0])).toEqual(['DELETE FROM product_sheet_draft_files']);
  await request(app).delete(`/d/${ID}`);
  expect(state.writes.at(-1)[0]).toBe('DELETE FROM product_sheet_drafts');
  expect((await request(app).get('/d')).body.drafts).toHaveLength(1);
  mockDb.query.mockRejectedValue(new Error('base coupée'));
  for (const url of [`/d/${ID}`, `/d/${ID}/files/n1`]) expect((await request(app).get(url)).status).toBe(500);
  expect((await request(app).post(`/d/${ID}/video`)).status).toBe(500);
});

test('créateur : fermé sans drapeau ni profil ; ouvert, son seul marché et ses seules fiches, sans pouvoir finir', async () => {
  Object.assign(mockRights, { grant: false });
  const base = mockDb.query.getMockImplementation();
  let profile = [{ market_id: 'm-km' }], seen = null;
  mockDb.query.mockImplementation(async (sql, params) => {
    if (/FROM creator_profiles/.test(sql)) return { rows: profile };
    if (/FROM product_sheet_drafts d/.test(sql)) seen = params;
    return base(sql, params);
  });
  expect((await request(app).get('/d/destinations')).status).toBe(403);
  process.env.CREATOR_PROFILE_ENABLED = 'true';
  try {
    expect((await request(app).get('/d/destinations')).body.destinations.map(d => [d.key, d.can_finish, d.base])).toEqual([['KM', false, null]]);
    await request(app).get('/d');
    expect(seen).toEqual(['u1', false, []]);
    expect((await request(app).post(`/d/${ID}`).send(body({ destination: 'CG' }))).status).toBe(403);
    expect((await request(app).post(`/d/${ID}`).send(body())).status).toBe(403);
    profile = [];
    expect((await request(app).get('/d')).status).toBe(403);
  } finally { delete process.env.CREATOR_PROFILE_ENABLED; }
});

test('créateur : ses fournisseurs seulement, dans le registre partagé et son marché', async () => {
  const base = mockDb.query.getMockImplementation(), seen = [];
  mockDb.query.mockImplementation(async (sql, params) => {
    if (/FROM creator_profiles/.test(sql)) return { rows: [{ market_id: 'm-km' }] };
    if (/FROM suppliers/.test(sql) && /created_by/.test(sql)) { seen.push(params); return { rows: [{ id: 's1' }] }; }
    if (/INSERT INTO suppliers/.test(sql)) { seen.push(params); return { rows: [{ id: 's2', name: params[0] }] }; }
    if (/FROM suppliers/.test(sql)) return { rows: [] };
    return base(sql, params);
  });
  mockRights.grant = false;
  expect((await request(app).get('/d/suppliers')).status).toBe(403);
  process.env.CREATOR_PROFILE_ENABLED = 'true';
  try {
    expect((await request(app).get('/d/suppliers')).body.suppliers).toEqual([{ id: 's1' }]);
    expect(seen.pop()).toEqual(['u1', 'm-km']);
    expect((await request(app).post('/d/suppliers').send({ name: 'Atelier A' })).body.code).toBe('creator_supplier_phone_required');
    expect((await request(app).post('/d/suppliers').send({ name: 'Atelier A', contact_phone: '+269 1', owner_market_id: 'm-cg' })).status).toBe(200);
    expect(seen.pop().slice(-1)).toEqual(['m-km']);
    mockRights.sourcing = true;
    expect((await request(app).get('/d/suppliers')).body.code).toBe('creator_only');
  } finally { delete process.env.CREATOR_PROFILE_ENABLED; mockRights.sourcing = false; }
});

test('créateur : une fiche ne cite que son propre fournisseur actif', async () => {
  const base = mockDb.query.getMockImplementation(), mine = '22222222-2222-4333-8444-555555555555';
  mockDb.query.mockImplementation(async (sql, params) => {
    if (/FROM creator_profiles/.test(sql)) return { rows: [{ market_id: 'm-km' }] };
    if (/FROM suppliers/.test(sql)) return { rows: params[0] === mine ? [{}] : [] };
    return base(sql, params);
  });
  mockRights.grant = false; process.env.CREATOR_PROFILE_ENABLED = 'true';
  const save = supplier_id => request(app).post(`/d/${ID}`).send(body({ destination: 'KM', revision: 3, fields: { name: 'Kasaka', supplier_id } }));
  try {
    expect((await save(mine)).status).toBe(200);
    for (const other of [ID, 'nimporte']) expect((await save(other)).body.code).toBe('supplier_not_found');
  } finally { delete process.env.CREATOR_PROFILE_ENABLED; }
});
