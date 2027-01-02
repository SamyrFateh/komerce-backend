'use strict';

/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @brief Kits : composés par marché, visibles autour d'un article seulement s'ils sont vendables, puis relais par les vrais achats.
 */
const { randomUUID } = require('crypto');
const mockOwn = {};
jest.mock('../../services/market-supplier-service', () => ({ authorize: async (_c, a) => { if (!(mockOwn[a.actorUserId] || []).includes(a.marketCode)) throw Object.assign(new Error('non'), { status: 403 }); } }));
const db = require('../../db');
const kits = require('../../services/product-kit-service');

const users = {}, products = {}, tag = 'KITT' + randomUUID().slice(0, 6).toUpperCase(), orders = [];
let market, relais;
const price = (product, code, amount) => db.query(`WITH m AS (SELECT id, currency FROM markets WHERE code = $2),
  e AS (INSERT INTO product_market_exposure (id, product_id, market_id, commercial_exposure) SELECT gen_random_uuid(), $1, id, 'ENABLED' FROM m ON CONFLICT (product_id, market_id) DO UPDATE SET commercial_exposure = 'ENABLED')
  INSERT INTO product_market_price_drafts (market_id, product_id, amount, currency, status, reason, authorized_at, authorization_snapshot, active_at)
  SELECT id, $1, $3, currency, 'LOCAL_ACTIVE', 'test kit', NOW(), '{}'::jsonb, NOW() FROM m`, [product, code, amount]);
beforeAll(async () => {
  for (const [who, role, own] of [['direction', 'admin', ['CG', 'CM', 'KM']], ['cg', 'client', ['CG']], ['cm', 'client', ['CM']], ['client', 'client', []]]) {
    const { rows: [u] } = await db.query('INSERT INTO users (full_name, phone, role) VALUES ($1, $2, $3) RETURNING id, role', [`Kit ${who}`, `+2699${String(Math.random()).slice(2, 9)}`, role]);
    users[who] = u; mockOwn[u.id] = own;
  }
  for (const name of ['robe', 'voile', 'bijou', 'tente']) {
    const { rows: [p] } = await db.query(`INSERT INTO products (id, product_ref, name, category, price_kmf, stock, is_active, is_available, image_url) VALUES ($1, $2, $3, 'autre', 20000, 50, TRUE, TRUE, 'https://ik.imagekit.io/t/x.webp') RETURNING id`, [randomUUID(), `${tag}-${name}`, `${tag} ${name}`]);
    // Une vente importée exige un vrai fournisseur (#5427).
    await require('../helpers/e2eDbKit').attachTestSupplier(db, p.id);
    products[name] = p.id;
  }
  await price(products.robe, 'CG', 30000); await price(products.voile, 'CG', 10000); await price(products.bijou, 'CG', 5000);
  await price(products.robe, 'CM', 31000);
  market = (await db.query("SELECT id FROM markets WHERE code = 'CG'")).rows[0].id;
  relais = (await db.query("INSERT INTO relais (id, name, agent_name, phone, address, market_id) VALUES ($1, $2, 'Agent', '+2693000009', 'Test', $3) RETURNING id", [randomUUID(), tag, market])).rows[0].id;
});
afterAll(async () => {
  const ids = Object.values(products), people = Object.values(users).map(u => u.id);
  if (orders.length) { await db.query('DELETE FROM order_items WHERE order_id = ANY($1::uuid[])', [orders]).catch(() => {}); await db.query('DELETE FROM orders WHERE id = ANY($1::uuid[])', [orders]).catch(() => {}); }
  await db.query('DELETE FROM product_kits WHERE created_by = ANY($1::uuid[])', [people]);
  for (const table of ['product_market_price_drafts', 'product_market_exposure']) await db.query(`DELETE FROM ${table} WHERE product_id = ANY($1::uuid[])`, [ids]);
  await db.query('DELETE FROM products WHERE id = ANY($1::uuid[])', [ids]).catch(() => {});
  await db.query('DELETE FROM relais WHERE id = $1', [relais]).catch(() => {});
  await db.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [people]).catch(() => {});
  await db.pool?.end?.();
});
const item = (name, more = {}) => ({ product_id: products[name], quantity: 1, included: true, ...more });
const around = (code, name) => kits.aroundProduct(code, products[name]).then(x => x.kits);

test('brouillon, mise en vente, article retiré de la vente : la boutique ne montre que du vendable', async () => {
  const id = randomUUID();
  const first = await kits.save(users.direction, id, { name: 'Mariage', items: [item('robe'), item('voile', { quantity: 2 }), item('bijou', { included: false }), item('tente')] });
  expect(first).toMatchObject({ id, revision: 1, published: [] });
  expect(await around('CG', 'robe')).toEqual([]);
  // Le Cameroun ne vend que la robe : un kit d'un seul article n'a pas de sens.
  await expect(kits.save(users.direction, id, { ...(await kits.read(users.direction, id)), published: ['CM'] })).rejects.toMatchObject({ status: 422, code: 'kit_market_not_ready' });
  const draft = await kits.read(users.direction, id);
  expect(draft.items.map(i => [i.name.split(' ')[1], i.quantity, i.included, i.prices.CG?.amount ?? null])).toEqual([['robe', 1, true, 30000], ['voile', 2, true, 10000], ['bijou', 1, false, 5000], ['tente', 1, true, null]]);
  expect(await kits.save(users.direction, id, { ...draft, published: ['CG'] })).toMatchObject({ revision: 2, published: ['CG'] });
  const [kit] = await around('CG', 'robe');
  expect([kit.name, kit.source, kit.items.map(i => [i.product.id, i.quantity, i.included])]).toEqual(['Mariage', 'KIT', [[products.robe, 1, true], [products.voile, 2, true], [products.bijou, 1, false]]]);
  expect(kit.items[0].product).toMatchObject({ market_price_source: 'LOCAL_ACTIVE', market_price_currency: 'XAF' });
  expect((await around('CG', 'bijou'))[0].items.find(i => i.product.id === products.bijou).included).toBe(true);
  expect(await around('CM', 'robe')).toEqual([]);
  await expect(kits.save(users.direction, id, { ...draft, published: ['CG'] })).rejects.toMatchObject({ status: 409 });
  await db.query("UPDATE product_market_exposure SET commercial_exposure = 'DISABLED' WHERE product_id = $1", [products.voile]);
  expect(await around('CG', 'robe')).toEqual([]);
  await db.query("UPDATE product_market_exposure SET commercial_exposure = 'ENABLED' WHERE product_id = $1", [products.voile]);
  await kits.remove(users.direction, id);
  expect(await around('CG', 'robe')).toEqual([]);
});

test('chaque responsable reste dans son marché ; un client ne compose rien', async () => {
  const id = randomUUID();
  await kits.save(users.cg, id, { name: 'Dot', items: [item('robe'), item('voile')], published: ['CG'] });
  await expect(kits.save(users.cg, randomUUID(), { name: 'Dot', items: [item('robe'), item('voile')], published: ['CM'] })).rejects.toMatchObject({ status: 403 });
  await expect(kits.read(users.cm, id)).rejects.toMatchObject({ status: 404 });
  await expect(kits.list(users.client)).rejects.toMatchObject({ status: 403 });
  expect((await kits.list(users.direction)).kits.find(k => k.id === id)).toMatchObject({ name: 'Dot', items: 2, markets: ['CG'] });
  expect((await kits.list(users.cm)).kits.some(k => k.id === id)).toBe(false);
  expect((await kits.search(users.cg, `${tag} rob`)).products.map(p => p.product_id)).toEqual([products.robe]);
  await kits.remove(users.cg, id);
});

test('sans kit, les vrais achats prennent le relais à partir de trois commandes ; l’Atelier les voit dès deux', async () => {
  for (let n = 1; n <= 3; n++) {
    const order = randomUUID(); orders.push(order);
    await db.query(`INSERT INTO orders (id, user_id, relais_id, market_id, reference, status, payment_status, payment_mode, total_kmf, total_eur) VALUES ($1, $2, $3, $4, $5, 'ordered', 'paid', 'stripe_eur', 25000, 50)`, [order, users.client.id, relais, market, `${tag}-${n}`]);
    for (const name of ['robe', 'bijou', 'tente']) await db.query('INSERT INTO order_items (order_id, product_id, quantity, price_kmf) VALUES ($1, $2, 1, 25000)', [order, products[name]]);
    expect((await around('CG', 'robe')).length).toBe(n < 3 ? 0 : 1);
    expect((await kits.together(users.cg, products.robe)).products.map(p => p.orders)).toEqual(n < 2 ? [] : [n]);
  }
  const [kit] = await around('CG', 'robe');
  expect([kit.source, kit.kit_ref, kit.items.map(i => i.product.id)]).toEqual(['ORDERS', null, [products.robe, products.bijou]]);
  expect(JSON.stringify(kit)).not.toContain('"orders"');
  expect((await kits.together(users.cm, products.robe)).products).toEqual([]);
});
