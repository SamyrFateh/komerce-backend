'use strict';

/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @brief Fiches commencées : incomplètes, partagées selon la sortie, jamais un produit.
 */
jest.mock('../../services/product-media-storage', () => ({ uploadProductImage: jest.fn(), uploadProductVideo: jest.fn(async () => ({ url: 'https://ik.imagekit.io/t/v.mp4', fileId: 'vid-1' })), deleteProductImage: jest.fn(async () => {}) }));
const mockAccess = {};
jest.mock('../../middleware/require-sourcing-global-authority', () => ({ hasSourcingGlobalAuthority: async id => mockAccess[id] === 'HUB' }));
jest.mock('../../services/hub-authorization-service', () => ({ hasGrant: async () => false }));
jest.mock('../../services/market-supplier-service', () => ({ authorize: async (_c, a) => { if (mockAccess[a.actorUserId] !== a.marketCode) throw Object.assign(new Error('non'), { status: 403 }); } }));
const { randomUUID } = require('crypto');
const db = require('../../db');
const storage = require('../../services/product-media-storage');
const drafts = require('../../services/product-sheet-draft-service');

const body = (more = {}) => ({ fields: { name: 'Kasaka' }, variants: { rows: [] }, photos: [], proofs: [], ...more });
const users = {};
beforeAll(async () => {
  for (const [who, access] of [['hub', 'HUB'], ['hub2', 'HUB'], ['cg', 'CG'], ['cm', 'CM'], ['client', null]]) {
    const { rows: [u] } = await db.query("INSERT INTO users (full_name, phone, role) VALUES ($1, $2, 'client') RETURNING id, role", [`Brouillon ${who}`, `+2699${String(Math.random()).slice(2, 9)}`]);
    users[who] = u; mockAccess[u.id] = access;
  }
});
afterAll(async () => {
  const ids = Object.values(users).map(u => u.id);
  await db.query('DELETE FROM product_sheet_drafts WHERE created_by = ANY($1::uuid[])', [ids]);
  await db.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [ids]);
  await db.pool?.end?.();
});
const sees = async who => (await drafts.list(users[who])).drafts.map(d => d.id);

test('les sorties suivent les droits existants ; un compte sans droit de création est refusé', async () => {
  const keys = async who => (await drafts.destinations(users[who])).destinations.map(d => [d.key, d.can_finish]);
  expect(await keys('hub')).toEqual(expect.arrayContaining([['HUB', true], ['CG', false], ['CM', false]]));
  expect(await keys('cg')).toEqual([['HUB', false], ['CG', true]]);
  await expect(drafts.list(users.client)).rejects.toMatchObject({ status: 403 });
});

test('une fiche incomplète est gardée, visible de son auteur et de l’équipe de sa sortie seulement, sans créer de produit', async () => {
  const count = async () => Number((await db.query('SELECT COUNT(*) AS n FROM products')).rows[0].n), before = await count(), id = randomUUID();
  expect(await drafts.save(users.cg, id, body({ destination: 'CG' }))).toEqual({ id, revision: 1 });
  expect([await sees('cg'), await sees('hub'), await sees('cm')].map(x => x.includes(id))).toEqual([true, false, false]);
  await drafts.save(users.cg, id, body({ destination: 'HUB', revision: 1 }));
  expect([await sees('cg'), await sees('hub'), await sees('cm')].map(x => x.includes(id))).toEqual([true, true, false]);
  await expect(drafts.read(users.cm, id)).rejects.toMatchObject({ status: 404 });
  await expect(drafts.save(users.cg, id, body({ destination: 'CM', revision: 2 }))).rejects.toMatchObject({ status: 403 });
  expect(await count()).toBe(before);
});

test('deux personnes ne s’écrasent pas ; les fichiers reviennent à l’identique ; supprimer efface tout, vidéo stockée comprise', async () => {
  const id = randomUUID(), photo = Buffer.from('photo'); await drafts.save(users.hub, id, body());
  await drafts.putFile(users.hub, id, 'n1', { buffer: photo, originalname: 'a.webp', mimetype: 'image/webp' });
  await drafts.putFile(users.hub, id, 'video', { buffer: Buffer.from('v'), originalname: 'v.mp4', mimetype: 'video/mp4' });
  expect((await drafts.readFile(users.hub2, id, 'n1')).content.equals(photo)).toBe(true);
  expect((await drafts.readFile(users.hub2, id, 'video', async () => new Response('film'))).content.toString()).toBe('film');
  await expect(drafts.putFile(users.cm, id, 'n2', { buffer: photo, mimetype: 'image/webp' })).rejects.toMatchObject({ status: 404 });
  await expect(drafts.putFile(users.hub, id, '../x', { buffer: photo, mimetype: 'image/webp' })).rejects.toMatchObject({ status: 422 });
  expect(await drafts.save(users.hub2, id, body({ revision: 1 }))).toEqual({ id, revision: 2 });
  await expect(drafts.save(users.hub, id, body({ revision: 1 }))).rejects.toMatchObject({ status: 409 });
  await drafts.remove(users.hub, id);
  expect(storage.deleteProductImage).toHaveBeenCalledWith('vid-1');
  expect((await db.query('SELECT 1 FROM product_sheet_draft_files WHERE draft_id = $1', [id])).rows).toEqual([]);
});
