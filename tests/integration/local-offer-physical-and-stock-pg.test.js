'use strict';

/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 *
 * LOC: creation native d'offre physique (fournisseur qualifie, produit/SKU exacts, idempotence,
 * doublon, audit, aucun stock implicite, aucune publication) et preuve de decrement unique du
 * stock local (reservation / disponibilite / decrement physique / restitution distincts),
 * sur de vraies tables PostgreSQL (schema du dump + migrations).
 */
jest.mock('../../services/market-delegation-team-service', () => ({
  resolveAuthorization: jest.fn(),
  resolveActiveAssignmentByMarketCode: jest.fn(),
}));

const crypto = require('crypto');
const db = require('../../db');
const team = require('../../services/market-delegation-team-service');
const offers = require('../../services/market-delegation-local-offer-service');
const stock = require('../../services/local-stock-service');

const tag = crypto.randomBytes(4).toString('hex').toUpperCase();
const ids = {};
const q = (sql, p) => db.query(sql, p);
const one = async (sql, p) => (await q(sql, p)).rows[0];

async function tx(work) {
  const c = await db.getClient();
  try { await c.query('BEGIN'); const r = await work(c); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}
async function newOrder(status = 'pending') {
  const o = await one(
    `INSERT INTO orders (reference, relais_id, total_kmf, payment_mode, market_id, status)
     VALUES ($1,$2,1000,'cash_relais',$3,$4) RETURNING id`,
    ['T' + tag + crypto.randomBytes(3).toString('hex'), ids.relais, ids.market, status]);
  return o.id;
}
const qty = async () => Number((await one('SELECT qty_physical FROM local_stock WHERE id=$1', [ids.ls])).qty_physical);
const alloc = (orderId) => q('SELECT * FROM local_stock_allocations WHERE order_id=$1', [orderId]).then(r => r.rows);
async function resetStock(n) {
  await q('DELETE FROM local_stock_allocations WHERE local_stock_id=$1', [ids.ls]);
  await q('UPDATE local_stock SET qty_physical=$2, commercial_exposure=\'ENABLED\' WHERE id=$1', [ids.ls, n]);
}

beforeAll(async () => {
  const m = await one(`INSERT INTO markets (code,name,currency,lifecycle_status) VALUES ($1,$2,'XAF','ACTIVE') RETURNING id`, ['Z' + tag.slice(0, 1), 'LOC test ' + tag]).catch(async () =>
    one(`INSERT INTO markets (code,name,currency,lifecycle_status) VALUES ($1,$2,'XAF','ACTIVE') RETURNING id`, ['Y' + tag.slice(0, 1), 'LOC test ' + tag]));
  ids.market = m.id;
  const other = await one(`INSERT INTO markets (code,name,currency,lifecycle_status) VALUES ($1,$2,'XAF','ACTIVE') RETURNING id`, ['X' + tag.slice(1, 2), 'LOC other ' + tag]);
  ids.other = other.id;
  ids.user = (await one(`INSERT INTO users (full_name) VALUES ($1) RETURNING id`, ['LOC actor ' + tag])).id;
  ids.relais = (await one(`INSERT INTO relais (name,phone,address,market_id) VALUES ($1,'+2690000000','x',$2) RETURNING id`, ['R' + tag, ids.market])).id;
  ids.product = (await one(`INSERT INTO products (name) VALUES ($1) RETURNING id`, ['P' + tag])).id;
  ids.product2 = (await one(`INSERT INTO products (name) VALUES ($1) RETURNING id`, ['P2' + tag])).id;
  ids.sku = (await one(`INSERT INTO product_skus (product_id, sku) VALUES ($1,$2) RETURNING id`, [ids.product, 'S' + tag])).id;
  ids.sku2 = (await one(`INSERT INTO product_skus (product_id, sku) VALUES ($1,$2) RETURNING id`, [ids.product2, 'S2' + tag])).id;
  ids.provider = (await one(`INSERT INTO providers (name,phone,market_id,status) VALUES ($1,'+2690000001',$2,'active') RETURNING id`, ['F' + tag, ids.market])).id;
  ids.providerPending = (await one(`INSERT INTO providers (name,phone,market_id) VALUES ($1,'+2690000002',$2) RETURNING id`, ['FP' + tag, ids.market])).id;
  ids.providerOther = (await one(`INSERT INTO providers (name,phone,market_id,status) VALUES ($1,'+2690000003',$2,'active') RETURNING id`, ['FO' + tag, ids.other])).id;
  ids.ls = (await one(`INSERT INTO local_stock (product_id,market_id,qty_physical,commercial_exposure) VALUES ($1,$2,5,'ENABLED') RETURNING id`, [ids.product, ids.market])).id;
  await q(`INSERT INTO capability_registry (capability,class,domain,authority_scope,delegation_mode,status) VALUES ('local_offer.manage','EXECUTION','market','MARKET','DELEGABLE','LIVE') ON CONFLICT DO NOTHING`).catch(() => {});
  team.resolveAuthorization.mockImplementation(async (_db, { marketCode }) => {
    if (marketCode !== 'OK') { const e = new Error('capability'); e.code = 'CAPABILITY_REQUIRED'; e.status = 403; throw e; }
    return { market_id: ids.market, market_code: 'OK', assignment_id: null, membership_id: null };
  });
});

afterAll(async () => {
  await q('DELETE FROM market_delegation_audit WHERE market_id = ANY($1)', [[ids.market, ids.other]]).catch(() => {});
  await q('DELETE FROM local_stock_allocations WHERE local_stock_id=$1', [ids.ls]).catch(() => {});
  await q('DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE market_id=$1)', [ids.market]).catch(() => {});
  await q('DELETE FROM orders WHERE market_id=$1', [ids.market]).catch(() => {});
  await q('DELETE FROM physical_offers WHERE market_id = ANY($1)', [[ids.market, ids.other]]).catch(() => {});
  await q('DELETE FROM local_stock WHERE market_id=$1', [ids.market]).catch(() => {});
  await q('DELETE FROM providers WHERE id = ANY($1)', [[ids.provider, ids.providerPending, ids.providerOther]]).catch(() => {});
  await q('DELETE FROM product_skus WHERE id = ANY($1)', [[ids.sku, ids.sku2]]).catch(() => {});
  await q('DELETE FROM products WHERE id = ANY($1)', [[ids.product, ids.product2]]).catch(() => {});
  await q('DELETE FROM relais WHERE id=$1', [ids.relais]).catch(() => {});
  await q('DELETE FROM markets WHERE id = ANY($1)', [[ids.market, ids.other]]).catch(() => {});
  await q('DELETE FROM users WHERE id=$1', [ids.user]).catch(() => {});
  await db.pool.end();
});

describe('creation native d\'offre physique (PG reel)', () => {
  const base = () => ({ marketCode: 'OK', actorUserId: ids.user, idempotencyKey: 'k-' + tag + '-1', providerId: ids.provider, title: 'Offre ' + tag, productId: ids.product, skuId: ids.sku, zone: 'Moroni' });
  const create = (o) => tx((c) => offers.createPhysicalOffer(c, o));
  const snapshot = async () => ({
    po: (await one('SELECT count(*)::int n FROM physical_offers WHERE market_id=$1', [ids.market])).n,
    ls: (await one('SELECT count(*)::int n, coalesce(sum(qty_physical),0)::int s FROM local_stock WHERE market_id=$1', [ids.market])),
    au: (await one('SELECT count(*)::int n FROM market_delegation_audit WHERE market_id=$1', [ids.market])).n,
  });

  it('cree un brouillon DISABLED lie au produit/SKU exacts, audite, sans stock ni publication', async () => {
    const before = await snapshot();
    const r = await create(base());
    expect(r.replayed).toBe(false);
    expect(r.physical_offer).toMatchObject({ status: 'draft', commercial_exposure: 'DISABLED', product_id: ids.product, sku_id: ids.sku, market_id: ids.market });
    const after = await snapshot();
    expect(after.po).toBe(before.po + 1);
    expect(after.ls).toEqual(before.ls); // aucun stock implicite
    expect(after.au).toBe(before.au + 1);
    const a = await one(`SELECT action, correlation_id FROM market_delegation_audit WHERE market_id=$1 AND action='LOCAL_PHYSICAL_OFFER_CREATED'`, [ids.market]);
    expect(a.correlation_id).toBe('k-' + tag + '-1');
  });

  it('rejeu de la meme cle = meme offre, aucun doublon ; cle reutilisee pour une autre offre = 409', async () => {
    const before = await snapshot();
    const r = await create(base());
    expect(r.replayed).toBe(true);
    expect(await snapshot()).toEqual(before);
    await expect(create({ ...base(), title: 'Autre ' + tag })).rejects.toMatchObject({ code: 'LOCAL_OFFER_CREATE_REPLAY_MISMATCH', status: 409 });
  });

  it('refuse le doublon (meme prestataire + titre, ou meme produit/SKU) sous une autre cle', async () => {
    const before = await snapshot();
    await expect(create({ ...base(), idempotencyKey: 'k-' + tag + '-2' })).rejects.toMatchObject({ code: 'LOCAL_OFFER_DUPLICATE', status: 409 });
    await expect(create({ ...base(), idempotencyKey: 'k-' + tag + '-3', title: 'Titre different' })).rejects.toMatchObject({ code: 'LOCAL_OFFER_DUPLICATE' });
    expect(await snapshot()).toEqual(before);
  });

  it('refus a base inchangee : prestataire non qualifie / hors marche, SKU etranger, produit inconnu, cle absente, capacite, champs invalides', async () => {
    const before = await snapshot();
    const k = (n) => 'k-' + tag + '-n' + n;
    await expect(create({ ...base(), idempotencyKey: k(1), title: 'N1 ' + tag, providerId: ids.providerPending })).rejects.toMatchObject({ code: 'LOCAL_OFFER_PROVIDER_NOT_QUALIFIED', status: 422 });
    await expect(create({ ...base(), idempotencyKey: k(2), title: 'N2 ' + tag, providerId: ids.providerOther })).rejects.toMatchObject({ code: 'LOCAL_OFFER_PROVIDER_NOT_FOUND', status: 404 });
    await expect(create({ ...base(), idempotencyKey: k(3), title: 'N3 ' + tag, skuId: ids.sku2 })).rejects.toMatchObject({ code: 'LOCAL_OFFER_SKU_MISMATCH', status: 422 });
    await expect(create({ ...base(), idempotencyKey: k(4), title: 'N4 ' + tag, productId: crypto.randomUUID(), skuId: null })).rejects.toMatchObject({ code: 'LOCAL_OFFER_PRODUCT_NOT_FOUND' });
    await expect(create({ ...base(), idempotencyKey: null, title: 'N5 ' + tag })).rejects.toMatchObject({ code: 'LOCAL_OFFER_IDEMPOTENCY_KEY_REQUIRED', status: 400 });
    await expect(create({ ...base(), marketCode: 'ZZ', idempotencyKey: k(6), title: 'N6 ' + tag })).rejects.toMatchObject({ status: 403 });
    await expect(create({ ...base(), idempotencyKey: k(7), title: 'x' })).rejects.toMatchObject({ code: 'LOCAL_OFFER_TITLE_INVALID' });
    await expect(create({ ...base(), idempotencyKey: k(8), title: 'N8 ' + tag, productId: null })).rejects.toMatchObject({ code: 'LOCAL_OFFER_PRODUCT_REQUIRED' });
    await q('UPDATE products SET is_active=false WHERE id=$1', [ids.product2]);
    await expect(create({ ...base(), idempotencyKey: k(9), title: 'N9 ' + tag, productId: ids.product2, skuId: null })).rejects.toMatchObject({ code: 'LOCAL_OFFER_PRODUCT_INACTIVE' });
    await q('UPDATE products SET is_active=true WHERE id=$1', [ids.product2]);
    expect(await snapshot()).toEqual(before);
  });

  it('migration 508 idempotente et SKU sans produit refuse par contrainte', async () => {
    const fs = require('fs');
    await q(fs.readFileSync(require('path').join(__dirname, '../../migrations/508_physical_offers_product_link.sql'), 'utf8'));
    await expect(q(`INSERT INTO physical_offers (provider_id,title,market_id,sku_id) VALUES ($1,'x',$2,$3)`, [ids.provider, ids.market, ids.sku])).rejects.toMatchObject({ code: '23514' });
  });
});

describe('stock local : decrement physique unique (PG reel)', () => {
  const alloc1 = (orderId, quantity) => tx((c) => stock.allocateForOrderItem(c, { productId: ids.product, marketId: ids.market, orderId, quantity }));
  const consume = (orderId) => tx((c) => stock.consumeAllocationsForOrder(c, orderId));
  const release = (orderId, o) => tx((c) => stock.releaseAllocationsForOrder(c, orderId, o));

  it('nominal : reservation sans decrement, disponibilite reduite, decrement a la confirmation de paiement, rejeu sans effet', async () => {
    await resetStock(5);
    const o = await newOrder();
    await alloc1(o, 2);
    expect(await qty()).toBe(5); // reservation : pas de decrement physique
    expect(await stock.getAvailability(ids.product, ids.market)).toBe('AVAILABLE_NOW');
    const o2 = await newOrder();
    await alloc1(o2, 3); // tout le physique est desormais reserve : indisponible, mais toujours 5 en physique
    expect(await stock.getAvailability(ids.product, ids.market)).toBe('UNAVAILABLE');
    expect(await qty()).toBe(5);
    await release(o2);
    expect(await stock.getAvailability(ids.product, ids.market)).toBe('AVAILABLE_NOW');
    expect(await consume(o)).toBe(1);
    expect(await qty()).toBe(3); // decrement physique unique
    expect(await consume(o)).toBe(0); // requete/webhook repete
    expect(await consume(o)).toBe(0);
    expect(await qty()).toBe(3);
    const a = await alloc(o);
    expect(a).toHaveLength(1);
    expect(a[0].consumed_at).not.toBeNull();
    expect(a[0].released_at).toBeNull();
  });

  it('reprise apres interruption : transaction annulee = aucune allocation ; allocation active survivante consommee une seule fois', async () => {
    await resetStock(5);
    const o = await newOrder();
    await expect(tx(async (c) => { await stock.allocateForOrderItem(c, { productId: ids.product, marketId: ids.market, orderId: o, quantity: 2 }); throw new Error('crash'); })).rejects.toThrow('crash');
    expect(await alloc(o)).toHaveLength(0);
    expect(await qty()).toBe(5);
    await alloc1(o, 2);
    expect(await consume(o)).toBe(1); // reprise : une seule consommation
    expect(await consume(o)).toBe(0);
    expect(await qty()).toBe(3);
  });

  it('concurrence : deux transactions paralleles sur le meme stock, jamais de survente ni de stock negatif', async () => {
    await resetStock(5);
    const [o1, o2] = [await newOrder(), await newOrder()];
    const res = await Promise.allSettled([alloc1(o1, 3), alloc1(o2, 3)]);
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rej = res.find((r) => r.status === 'rejected');
    expect(rej.reason.code).toBe('local_stock_insufficient');
    const act = Number((await one(`SELECT coalesce(sum(quantity),0) s FROM local_stock_allocations WHERE local_stock_id=$1 AND consumed_at IS NULL AND released_at IS NULL`, [ids.ls])).s);
    expect(act).toBe(3);
    expect(await qty()).toBe(5);
  });

  it('concurrence de confirmation : deux consommations paralleles de la meme commande = un seul decrement', async () => {
    await resetStock(5);
    const o = await newOrder();
    await alloc1(o, 2);
    const r = await Promise.all([consume(o), consume(o)]);
    expect(r.reduce((a, b) => a + b, 0)).toBe(1);
    expect(await qty()).toBe(3);
  });

  it('stock insuffisant : refus explicite, aucune allocation, stock inchange', async () => {
    await resetStock(1);
    const o = await newOrder();
    await expect(alloc1(o, 2)).rejects.toMatchObject({ code: 'local_stock_insufficient' });
    expect(await alloc(o)).toHaveLength(0);
    expect(await qty()).toBe(1);
  });

  it('annulation avant paiement : allocation liberee, stock physique inchange, rejeu sans effet', async () => {
    await resetStock(5);
    const o = await newOrder();
    await alloc1(o, 2);
    expect(await release(o)).toBe(1);
    expect(await release(o)).toBe(0);
    expect(await qty()).toBe(5);
    expect(await consume(o)).toBe(0); // plus rien a consommer apres liberation
    expect(await qty()).toBe(5);
  });

  it('annulation commerciale precoce apres paiement : restitution distincte, une seule fois, jamais de restitution multiple', async () => {
    await resetStock(5);
    const o = await newOrder();
    await alloc1(o, 2);
    await consume(o);
    expect(await qty()).toBe(3);
    await q(`INSERT INTO order_items (order_id,product_id,price_kmf,quantity,fulfillment_source) VALUES ($1,$2,500,2,'LOCAL_STOCK')`, [o, ids.product]);
    await q(`UPDATE orders SET status='cancelled' WHERE id=$1`, [o]);
    expect(await release(o, { restoreConsumed: true })).toBe(1);
    expect(await qty()).toBe(5);
    expect(await release(o, { restoreConsumed: true })).toBe(0);
    expect(await release(o, { restoreConsumed: true })).toBe(0);
    expect(await qty()).toBe(5);
    const a = (await alloc(o))[0];
    expect(a.consumed_at).not.toBeNull(); // la consommation reste une preuve immuable
    expect(a.restored_at).not.toBeNull();
  });

  it('retour SAV apres sortie physique : jamais de remise automatique en stock local (doctrine : SAV/quarantaine != retour en stock)', async () => {
    await resetStock(5);
    const o = await newOrder();
    await alloc1(o, 2);
    await consume(o);
    await q(`INSERT INTO order_items (order_id,product_id,price_kmf,quantity,qty_collected,fulfillment_source) VALUES ($1,$2,500,2,2,'LOCAL_STOCK')`, [o, ids.product]);
    await q(`UPDATE orders SET status='cancelled' WHERE id=$1`, [o]);
    expect(await release(o, { restoreConsumed: true })).toBe(0);
    expect(await qty()).toBe(3);
    const a = (await alloc(o))[0];
    expect(a.restored_at).toBeNull();
  });

  it('jamais de stock negatif : la contrainte base refuse un decrement excessif', async () => {
    await resetStock(1);
    await expect(q('UPDATE local_stock SET qty_physical = qty_physical - 2 WHERE id=$1', [ids.ls])).rejects.toMatchObject({ code: '23514' });
    expect(await qty()).toBe(1);
  });
});

describe('stock local par variante (PG reel)', () => {
  const V = {};
  const allocate = (skuId, quantity) => tx(async (c) => stock.allocateForOrderItem(c, { productId: V.product, skuId, marketId: ids.market, orderId: await newOrder(), quantity }));
  const left = async (sku) => Number((await one('SELECT qty_physical FROM local_stock_variants WHERE local_stock_id=$1 AND sku_id=$2', [V.stock, sku]))?.qty_physical ?? 0);
  const total = async () => Number((await one('SELECT qty_physical FROM local_stock WHERE id=$1', [V.stock])).qty_physical);
  beforeAll(async () => {
    V.product = (await one('INSERT INTO products (name) VALUES ($1) RETURNING id', ['Robe ' + tag])).id;
    for (const size of ['M', 'L']) V[size] = (await one('INSERT INTO product_skus (product_id, sku, variant_combo) VALUES ($1,$2,$3) RETURNING id', [V.product, size + tag, { taille: size }])).id;
    V.stock = (await one("INSERT INTO local_stock (product_id, market_id, location, qty_physical, commercial_exposure) VALUES ($1,$2,'KM_MAIN',14,'ENABLED') RETURNING id", [V.product, ids.market])).id;
    await tx((c) => stock.addVariantStock(c, { localStockId: V.stock, skuId: V.M, quantity: 14 }));
  });

  test('14 M recues : une L est refusee, une variante inconnue aussi, une M passe', async () => {
    await expect(allocate(V.L, 1)).rejects.toMatchObject({ code: 'local_stock_insufficient', available: 0 });
    await expect(allocate(null, 1)).rejects.toMatchObject({ code: 'local_stock_insufficient' });
    await expect(allocate(V.M, 1)).resolves.toMatchObject({ sku_id: V.M, quantity: 1 });
    await expect(allocate(V.M, 14)).rejects.toMatchObject({ code: 'local_stock_insufficient' });
  });

  test('payer decremente la variante et le total ; rejouer ne change rien ; annuler tot restitue les deux', async () => {
    const order = await newOrder('confirmed');
    await tx((c) => stock.allocateForOrderItem(c, { productId: V.product, skuId: V.M, marketId: ids.market, orderId: order, quantity: 2 }));
    const before = [await total(), await left(V.M)];
    await tx((c) => stock.consumeAllocationsForOrder(c, order));
    await tx((c) => stock.consumeAllocationsForOrder(c, order));
    expect([await total(), await left(V.M)]).toEqual([before[0] - 2, before[1] - 2]);
    await q("UPDATE orders SET status='cancelled' WHERE id=$1", [order]);
    await tx((c) => stock.releaseAllocationsForOrder(c, order, { restoreConsumed: true }));
    expect([await total(), await left(V.M)]).toEqual(before);
  });

  test('deux acheteurs simultanes sur la derniere L : un seul l’obtient', async () => {
    await tx(async (c) => { await stock.addVariantStock(c, { localStockId: V.stock, skuId: V.L, quantity: 1 }); await c.query('UPDATE local_stock SET qty_physical = qty_physical + 1 WHERE id=$1', [V.stock]); });
    const results = await Promise.allSettled([allocate(V.L, 1), allocate(V.L, 1)]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  });
});
